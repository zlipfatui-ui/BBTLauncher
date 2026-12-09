import { createHash } from 'node:crypto';
import { createReadStream, existsSync, type Dirent } from 'node:fs';
import { mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  modrinthCategories,
  modrinthPageSize,
  type InstanceLoader,
  type ModrinthHit,
  type ModrinthInstallResult,
  type ModrinthSearchResult,
  type ProjectContentKind
} from '../../shared/types.js';
import { gameFolderFor, readInstance, writeInstance } from './instances.js';
import { assertInsideDirectory } from './path-safety.js';

const apiBase = 'https://api.modrinth.com/v2';
const downloadOrigin = 'https://cdn.modrinth.com';
const maxQueryLength = 100;
const maxFilesPerInstall = 30;
const extensions: Record<ProjectContentKind, string> = { mods: '.jar', resourcepacks: '.zip', shaderpacks: '.zip' };
const versionTypes = ['release', 'beta', 'alpha'];

type Request = (url: string, body?: unknown) => Promise<unknown>;

interface CheckedFile {
  url: string;
  filename: string;
  size: number;
  sha512: string;
}

export function isModrinthId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9]{8}$/.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertKind(kind: ProjectContentKind): void {
  if (!Object.hasOwn(extensions, kind)) throw new Error(`Unsupported content kind: ${String(kind)}`);
}

function requester(fetchImpl: typeof fetch, userAgent: string): Request {
  return async (url, body) => {
    const response = await fetchImpl(url, body === undefined
      ? { headers: { 'User-Agent': userAgent } }
      : { method: 'POST', headers: { 'User-Agent': userAgent, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!response.ok) throw new Error(`Modrinth ตอบกลับผิดพลาด (${response.status})`);
    return response.json();
  };
}

export function modrinthSearchUrl(input: {
  kind: ProjectContentKind;
  query: string;
  offset: number;
  loader: InstanceLoader;
  minecraftVersion: string;
  category?: string;
}): string {
  assertKind(input.kind);
  const facets = input.kind === 'mods'
    ? [['project_type:mod'], [`categories:${input.loader}`], [`versions:${input.minecraftVersion}`]]
    : input.kind === 'resourcepacks'
      ? [['project_type:resourcepack'], [`versions:${input.minecraftVersion}`]]
      : [['project_type:shader'], ['categories:iris']];
  if (input.category) {
    // Facets are a query language: only the kind's own tags may reach them.
    if (!modrinthCategories[input.kind].includes(input.category)) throw new Error(`Unsupported category: ${String(input.category)}`);
    facets.push([`categories:${input.category}`]);
  }
  const url = new URL(`${apiBase}/search`);
  url.searchParams.set('query', [...String(input.query ?? '').trim()].slice(0, maxQueryLength).join(''));
  url.searchParams.set('facets', JSON.stringify(facets));
  url.searchParams.set('limit', String(modrinthPageSize));
  url.searchParams.set('offset', String(Number.isSafeInteger(input.offset) && input.offset > 0 ? input.offset : 0));
  url.searchParams.set('index', 'relevance');
  return url.toString();
}

async function sha1File(path: string): Promise<string> {
  const hash = createHash('sha1');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

async function sha512File(path: string): Promise<string> {
  const hash = createHash('sha512');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/** path|size|mtime → the file's sha1, and its Modrinth project once looked up (null: not on Modrinth). */
const recognition = new Map<string, { sha1: string; projectId?: string | null }>();

/** Files the player added by hand still count as installed when Modrinth knows their hash. */
async function recognizedProjects(directory: string, extension: string, request: Request): Promise<string[]> {
  const entries: Dirent[] = await readdir(directory, { withFileTypes: true }).catch(() => []);
  const files: Array<{ sha1: string; projectId?: string | null }> = [];
  for (const entry of entries) {
    const lowerName = entry.name.toLowerCase();
    if (!entry.isFile() || !(lowerName.endsWith(extension) || lowerName.endsWith(`${extension}.disabled`))) continue;
    const path = join(directory, entry.name);
    const info = await stat(path);
    const key = `${path}|${info.size}|${info.mtimeMs}`;
    let file = recognition.get(key);
    if (!file) {
      file = { sha1: await sha1File(path) };
      recognition.set(key, file);
    }
    files.push(file);
  }
  const unknown = files.filter((file) => file.projectId === undefined);
  if (unknown.length > 0) {
    try {
      const found = await request(`${apiBase}/version_files`, { hashes: [...new Set(unknown.map((file) => file.sha1))], algorithm: 'sha1' });
      for (const file of unknown) {
        const version = isRecord(found) ? found[file.sha1] : undefined;
        file.projectId = isRecord(version) && isModrinthId(version.project_id) ? version.project_id : null;
      }
    } catch { /* recognition is best effort: search still works without it */ }
  }
  return files.map((file) => file.projectId).filter(isModrinthId);
}

export async function searchModrinth(options: {
  rootDir: string;
  instanceId: string;
  kind: ProjectContentKind;
  query: string;
  offset: number;
  category?: string;
  fetchImpl?: typeof fetch;
  userAgent: string;
}): Promise<ModrinthSearchResult> {
  assertKind(options.kind);
  const record = await readInstance(options.rootDir, options.instanceId);
  const folder = gameFolderFor(options.rootDir, options.instanceId);
  const request = requester(options.fetchImpl ?? fetch, options.userAgent);
  const [body, recognized] = await Promise.all([
    request(modrinthSearchUrl({ ...options, loader: record.minecraft.loader, minecraftVersion: record.minecraft.version })),
    recognizedProjects(assertInsideDirectory(folder, join(folder, options.kind)), extensions[options.kind], request)
  ]);
  const installed = new Set([...Object.keys(record.modrinth), ...recognized]);
  const hits = (isRecord(body) && Array.isArray(body.hits) ? body.hits : [])
    .filter((hit): hit is Record<string, unknown> => isRecord(hit) && isModrinthId(hit.project_id))
    .map((hit): ModrinthHit => ({
      projectId: hit.project_id as string,
      title: String(hit.title ?? ''),
      author: String(hit.author ?? ''),
      description: String(hit.description ?? ''),
      ...(typeof hit.icon_url === 'string' && hit.icon_url.startsWith('https://') ? { iconUrl: hit.icon_url } : {}),
      downloads: typeof hit.downloads === 'number' ? hit.downloads : 0,
      installed: installed.has(hit.project_id as string)
    }));
  return { hits, total: isRecord(body) && typeof body.total_hits === 'number' ? body.total_hits : hits.length };
}

function primaryFile(files: unknown): Record<string, unknown> | undefined {
  const list = Array.isArray(files) ? files.filter(isRecord) : [];
  // Modrinth treats the first file as primary when none is flagged.
  return list.find((file) => file.primary === true) ?? list[0];
}

function checkedFile(kind: ProjectContentKind, file: Record<string, unknown>): CheckedFile {
  const { url, filename, size } = file;
  const sha512 = isRecord(file.hashes) ? file.hashes.sha512 : undefined;
  const extension = extensions[kind];
  if (
    typeof filename !== 'string' ||
    /[<>:"/\\|?*\u0000-\u001f]/.test(filename) ||
    filename.length <= extension.length ||
    !filename.toLowerCase().endsWith(extension)
  ) {
    throw new Error(`ชื่อไฟล์ ${String(filename)} ใช้ไม่ได้`);
  }
  let origin = '';
  try { origin = new URL(String(url)).origin; } catch { /* not a URL */ }
  if (origin !== downloadOrigin) throw new Error(`ไฟล์ ${filename} ไม่ได้มาจาก Modrinth`);
  if (!Number.isSafeInteger(size) || (size as number) <= 0 || typeof sha512 !== 'string' || !/^[0-9a-f]{128}$/.test(sha512)) {
    throw new Error(`ข้อมูลไฟล์ ${filename} จาก Modrinth ไม่ครบ`);
  }
  return { url: String(url), filename, size: size as number, sha512 };
}

async function pickVersion(request: Request, kind: ProjectContentKind, projectId: string, loader: InstanceLoader, minecraftVersion: string) {
  const url = new URL(`${apiBase}/project/${projectId}/version`);
  url.searchParams.set('loaders', JSON.stringify(kind === 'mods' ? [loader] : kind === 'resourcepacks' ? ['minecraft'] : ['iris']));
  if (kind !== 'shaderpacks') url.searchParams.set('game_versions', JSON.stringify([minecraftVersion]));
  const versions = await request(url.toString());
  // Modrinth lists versions newest first.
  const usable = (Array.isArray(versions) ? versions : []).filter(
    (version): version is Record<string, unknown> => isRecord(version) && typeof version.id === 'string' && primaryFile(version.files) !== undefined
  );
  for (const type of versionTypes) {
    const version = usable.find((entry) => entry.version_type === type);
    if (version) return { id: version.id as string, file: checkedFile(kind, primaryFile(version.files)!), dependencies: version.dependencies };
  }
  throw new Error(`ไม่มีเวอร์ชันของ ${projectId} ที่ใช้กับ Instance นี้ได้`);
}

async function download(fetchImpl: typeof fetch, userAgent: string, file: CheckedFile, target: string): Promise<void> {
  const part = `${target}.part`;
  try {
    const response = await fetchImpl(file.url, { headers: { 'User-Agent': userAgent } });
    if (!response.ok) throw new Error(`ดาวน์โหลด ${file.filename} ไม่สำเร็จ (${response.status})`);
    const bytes = Buffer.from(await response.arrayBuffer());
    await writeFile(part, bytes);
    if (bytes.byteLength !== file.size || createHash('sha512').update(bytes).digest('hex') !== file.sha512) {
      throw new Error(`ไฟล์ ${file.filename} ที่ดาวน์โหลดมาไม่ตรง checksum`);
    }
    await rename(part, target);
  } catch (error) {
    await rm(part, { force: true });
    throw error;
  }
}

async function install(options: {
  rootDir: string;
  instanceId: string;
  kind: ProjectContentKind;
  projectId: string;
  fetchImpl?: typeof fetch;
  userAgent: string;
}): Promise<ModrinthInstallResult> {
  assertKind(options.kind);
  if (!isModrinthId(options.projectId)) throw new Error('ไม่รู้จักโปรเจกต์นี้บน Modrinth');
  const fetchImpl = options.fetchImpl ?? fetch;
  const request = requester(fetchImpl, options.userAgent);
  const record = await readInstance(options.rootDir, options.instanceId);
  const folder = gameFolderFor(options.rootDir, options.instanceId);
  const directory = assertInsideDirectory(folder, join(folder, options.kind));
  const installed: string[] = [];
  const queue = [options.projectId];
  const seen = new Set<string>();
  try {
    while (queue.length > 0) {
      const projectId = queue.shift()!;
      if (seen.has(projectId)) continue;
      seen.add(projectId);
      // readInstance already dropped entries whose file and .disabled copy are both gone.
      if (record.modrinth[projectId]) continue;

      const version = await pickVersion(request, options.kind, projectId, record.minecraft.loader, record.minecraft.version);
      const target = assertInsideDirectory(directory, join(directory, version.file.filename));
      const existing = [target, `${target}.disabled`].find((path) => existsSync(path));
      if (existing) {
        if (await sha512File(existing) !== version.file.sha512) throw new Error(`มีไฟล์ชื่อ ${version.file.filename} อยู่แล้ว`);
      } else {
        if (installed.length >= maxFilesPerInstall) throw new Error(`ติดตั้งได้ครั้งละไม่เกิน ${maxFilesPerInstall} ไฟล์`);
        await mkdir(directory, { recursive: true });
        await download(fetchImpl, options.userAgent, version.file, target);
        installed.push(version.file.filename);
      }
      record.modrinth[projectId] = { versionId: version.id, path: `${options.kind}/${version.file.filename}` };

      // shortcut: dependencies that name only a version_id are skipped; resolve them via /v2/version/<id> if players hit it.
      for (const dependency of Array.isArray(version.dependencies) ? version.dependencies : []) {
        if (isRecord(dependency) && dependency.dependency_type === 'required' && isModrinthId(dependency.project_id)) queue.push(dependency.project_id);
      }
    }
  } finally {
    // Keep what did install even when a later file fails.
    await writeInstance(options.rootDir, record);
  }
  return { installed };
}

let installChain: Promise<unknown> = Promise.resolve();

/** One install at a time, so two clicks never race on instance.json or the same .part file. */
export function installFromModrinth(options: Parameters<typeof install>[0]): Promise<ModrinthInstallResult> {
  const run = installChain.catch(() => undefined).then(() => install(options));
  installChain = run;
  return run;
}

import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  isInstanceId,
  isProjectId,
  type ClosedProjectSummary,
  type CreateInstanceInput,
  type InstanceListResult,
  type InstanceLoader,
  type InstanceMinecraft,
  type InstanceSummary,
  type LauncherManifest,
  type LauncherProject
} from '../../shared/types.js';
import { assertInsideDirectory, normalizeProjectFilePath } from './path-safety.js';

const idAlphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
const loaders: readonly InstanceLoader[] = ['forge', 'neoforge', 'fabric'];
/** Values that end up in folder names and download URLs. */
export const MINECRAFT_VERSION_PATTERN = /^\d{1,2}\.\d{1,2}(\.\d{1,2})?$/;
export const LOADER_VERSION_PATTERN = /^\d{1,4}(\.\d{1,4}){2,3}$/;
const maxNameLength = 40;
const maxBackgroundBytes = 4 * 1024 * 1024;
const backgroundFile = 'background.jpg';

/** nativeImage.createFromBuffer in the app; a stand-in in tests. */
export type ImageDecoder = (bytes: Buffer) => { isEmpty(): boolean; toJPEG(quality: number): Buffer };

export interface InstanceRecord extends InstanceSummary {
  /** Modrinth project id → the file the launcher installed for it. */
  modrinth: Record<string, { versionId: string; path: string }>;
}

export function newInstanceId(): string {
  // shortcut: byte % 36 is slightly biased; ids only need to be unique, not uniform.
  return `i_${[...randomBytes(10)].map((byte) => idAlphabet[byte % idAlphabet.length]).join('')}`;
}

/** The Minecraft game folder of a dashboard project or a player instance. */
export function gameFolderFor(rootDir: string, id: string): string {
  if (isInstanceId(id)) return assertInsideDirectory(rootDir, join(rootDir, 'instances', id));
  if (isProjectId(id)) return assertInsideDirectory(rootDir, join(rootDir, 'projects', id));
  throw new Error(`Unknown project or instance: ${id}`);
}

export function validateInstanceName(name: unknown): string {
  const trimmed = typeof name === 'string' ? name.trim() : '';
  const length = [...trimmed].length;
  if (length < 1 || length > maxNameLength) throw new Error('ชื่อ Instance ต้องยาว 1–40 ตัวอักษร');
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) throw new Error('ชื่อ Instance มีอักขระที่ใช้ไม่ได้');
  return trimmed;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseMinecraft(value: unknown): InstanceMinecraft | null {
  if (!isRecord(value)) return null;
  const { version, loader, loaderVersion } = value;
  if (typeof version !== 'string' || !MINECRAFT_VERSION_PATTERN.test(version)) return null;
  if (!loaders.includes(loader as InstanceLoader)) return null;
  if (typeof loaderVersion !== 'string' || !LOADER_VERSION_PATTERN.test(loaderVersion)) return null;
  return { version, loader: loader as InstanceLoader, loaderVersion };
}

function parseArtwork(value: unknown): LauncherProject['artwork'] | undefined {
  if (!isRecord(value) || typeof value.cover !== 'string') return undefined;
  const gallery = Array.isArray(value.gallery) ? value.gallery.filter((entry): entry is string => typeof entry === 'string') : [];
  return { cover: value.cover, gallery };
}

function parseRecord(value: unknown, id: string): InstanceRecord {
  if (!isRecord(value) || value.id !== id) throw new Error(`Invalid instance.json for ${id}`);
  const minecraft = parseMinecraft(value.minecraft);
  if (!minecraft || typeof value.createdAt !== 'string') throw new Error(`Invalid instance.json for ${id}`);
  const record: InstanceRecord = {
    id,
    name: validateInstanceName(value.name),
    minecraft,
    createdAt: value.createdAt,
    modrinth: {}
  };
  if (isRecord(value.origin) && isProjectId(value.origin.projectId) && typeof value.origin.title === 'string') {
    const artwork = parseArtwork(value.origin.artwork);
    record.origin = { projectId: value.origin.projectId, title: value.origin.title, ...(artwork ? { artwork } : {}) };
  }
  if (typeof value.background === 'string') record.background = value.background;
  if (isRecord(value.modrinth)) {
    for (const [projectId, entry] of Object.entries(value.modrinth)) {
      if (!isRecord(entry) || typeof entry.versionId !== 'string' || typeof entry.path !== 'string') continue;
      try { record.modrinth[projectId] = { versionId: entry.versionId, path: normalizeProjectFilePath(entry.path) }; }
      catch { /* unsafe path: drop the entry */ }
    }
  }
  return record;
}

function toSummary({ modrinth: _modrinth, ...summary }: InstanceRecord): InstanceSummary {
  return summary;
}

function instanceFile(rootDir: string, id: string): string {
  if (!isInstanceId(id)) throw new Error(`Unknown instance: ${id}`);
  return join(gameFolderFor(rootDir, id), 'instance.json');
}

async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  const temp = `${path}.tmp`;
  await writeFile(temp, `${JSON.stringify(value, null, 2)}\n`);
  await rename(temp, path);
}

export async function readInstance(rootDir: string, id: string): Promise<InstanceRecord> {
  const record = parseRecord(JSON.parse(await readFile(instanceFile(rootDir, id), 'utf8')), id);
  const folder = gameFolderFor(rootDir, id);
  for (const [projectId, entry] of Object.entries(record.modrinth)) {
    // The drawer disables a file by renaming it, so a .disabled copy still counts as installed.
    const file = join(folder, entry.path);
    if (!existsSync(file) && !existsSync(`${file}.disabled`)) delete record.modrinth[projectId];
  }
  return record;
}

export async function writeInstance(rootDir: string, record: InstanceRecord): Promise<void> {
  await mkdir(gameFolderFor(rootDir, record.id), { recursive: true });
  await writeJsonAtomic(instanceFile(rootDir, record.id), record);
}

function backgroundPath(rootDir: string, id: string): string {
  return join(dirname(instanceFile(rootDir, id)), backgroundFile);
}

/** Renderer bytes are untrusted: only a picture that decodes reaches the disk, re-encoded as JPEG. */
function checkedBackground(bytes: unknown, decode: ImageDecoder): Buffer {
  if (!(bytes instanceof Uint8Array)) throw new Error('รูปพื้นหลังไม่ถูกต้อง');
  if (bytes.byteLength > maxBackgroundBytes) throw new Error('รูปพื้นหลังใหญ่เกินไป (สูงสุด 4 MB)');
  const image = decode(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  if (image.isEmpty()) throw new Error('ไฟล์นี้ไม่ใช่รูปภาพ');
  return image.toJPEG(85);
}

/** The caller checks the versions against the loader lists first. */
export async function createInstance(
  rootDir: string,
  input: CreateInstanceInput,
  now = new Date(),
  background?: { bytes: unknown; decode: ImageDecoder }
): Promise<InstanceSummary> {
  const minecraft = parseMinecraft({ version: input.minecraftVersion, loader: input.loader, loaderVersion: input.loaderVersion });
  if (!minecraft) throw new Error('Invalid Minecraft or loader version.');
  const record: InstanceRecord = { id: '', name: validateInstanceName(input.name), minecraft, createdAt: now.toISOString(), modrinth: {} };
  const picture = background ? checkedBackground(background.bytes, background.decode) : null;
  await mkdir(join(rootDir, 'instances'), { recursive: true });
  for (;;) {
    record.id = newInstanceId();
    try { await mkdir(gameFolderFor(rootDir, record.id)); break; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  }
  if (picture) {
    await writeFile(backgroundPath(rootDir, record.id), picture);
    record.background = now.toISOString();
  }
  await writeInstance(rootDir, record);
  return toSummary(record);
}

/** `null` removes the picture. The stamp changes on every set, so the renderer refetches it. */
export async function setInstanceBackground(rootDir: string, id: string, bytes: unknown, decode: ImageDecoder, now = new Date()): Promise<InstanceSummary> {
  const record = await readInstance(rootDir, id);
  const path = backgroundPath(rootDir, id);
  if (bytes === null) {
    await rm(path, { force: true });
    delete record.background;
  } else {
    await writeFile(`${path}.part`, checkedBackground(bytes, decode));
    await rename(`${path}.part`, path);
    record.background = now.toISOString();
  }
  await writeInstance(rootDir, record);
  return toSummary(record);
}

/** A data URL, or '' when the instance has no picture. */
export async function readInstanceBackground(rootDir: string, id: string): Promise<string> {
  try {
    return `data:image/jpeg;base64,${(await readFile(backgroundPath(rootDir, id))).toString('base64')}`;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '';
    throw error;
  }
}

async function directoryNames(path: string): Promise<string[]> {
  try {
    return (await readdir(path, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return [];
    throw error;
  }
}

/** Closed means the dashboard answered and no longer offers the project. Without an answer nothing is closed. */
export function isProjectClosed(manifest: LauncherManifest | null, projectId: string): boolean {
  if (!manifest) return false;
  const project = manifest.projects.find((entry) => entry.id === projectId);
  return !project || project.visibility === 'locked';
}

function snapshotFile(rootDir: string, projectId: string): string {
  return assertInsideDirectory(rootDir, join(rootDir, 'metadata', projectId, 'project.json'));
}

/** Remembers each project the player has, so it can still be kept after the owner removes it. */
export async function writeProjectSnapshots(rootDir: string, manifest: LauncherManifest): Promise<void> {
  for (const project of manifest.projects) {
    if (!isProjectId(project.id) || !existsSync(gameFolderFor(rootDir, project.id))) continue;
    const path = snapshotFile(rootDir, project.id);
    const content = `${JSON.stringify({ id: project.id, title: project.title, minecraft: project.minecraft, artwork: project.artwork }, null, 2)}\n`;
    const current = await readFile(path, 'utf8').catch(() => null);
    if (current === content) continue;
    await mkdir(join(path, '..'), { recursive: true });
    await writeFile(path, content);
  }
}

async function readSnapshot(rootDir: string, projectId: string): Promise<ClosedProjectSummary | null> {
  try {
    const value: unknown = JSON.parse(await readFile(snapshotFile(rootDir, projectId), 'utf8'));
    if (!isRecord(value) || value.id !== projectId || typeof value.title !== 'string' || !isRecord(value.minecraft)) return null;
    const minecraft = parseMinecraft({ ...value.minecraft, loader: 'forge' });
    if (!minecraft) return null;
    const artwork = parseArtwork(value.artwork);
    return { projectId, title: value.title, minecraft, ...(artwork ? { artwork } : {}) };
  } catch {
    return null;
  }
}

/** Players who never opened this version while the project was listed still have the marker every launch writes. */
async function readNewestRuntimeMarker(rootDir: string, projectId: string): Promise<ClosedProjectSummary | null> {
  const markerDir = join(rootDir, 'minecraft', '.bbt-runtime');
  let names: string[];
  try { names = await readdir(markerDir); } catch { return null; }
  let newest: { writtenAt: string; minecraft: InstanceMinecraft } | null = null;
  for (const name of names) {
    if (!name.startsWith(`${projectId}-`) || !name.endsWith('.json')) continue;
    try {
      const marker: unknown = JSON.parse(await readFile(join(markerDir, name), 'utf8'));
      if (!isRecord(marker) || marker.projectId !== projectId || typeof marker.writtenAt !== 'string') continue;
      const minecraft = parseMinecraft({ version: marker.minecraftVersion, loader: 'forge', loaderVersion: marker.loaderVersion });
      if (minecraft && (!newest || marker.writtenAt > newest.writtenAt)) newest = { writtenAt: marker.writtenAt, minecraft };
    } catch { /* unreadable marker */ }
  }
  return newest ? { projectId, title: projectId, minecraft: newest.minecraft } : null;
}

async function readClosedProject(rootDir: string, projectId: string): Promise<ClosedProjectSummary | null> {
  return (await readSnapshot(rootDir, projectId)) ?? readNewestRuntimeMarker(rootDir, projectId);
}

export async function listInstances(rootDir: string, manifest: LauncherManifest | null): Promise<InstanceListResult> {
  const instances: InstanceSummary[] = [];
  for (const name of await directoryNames(join(rootDir, 'instances'))) {
    if (!isInstanceId(name)) continue;
    try { instances.push(toSummary(await readInstance(rootDir, name))); }
    catch { /* not an instance the launcher made */ }
  }
  instances.sort((left, right) => right.createdAt.localeCompare(left.createdAt));

  const closed: ClosedProjectSummary[] = [];
  for (const name of await directoryNames(join(rootDir, 'projects'))) {
    if (!isProjectId(name) || !isProjectClosed(manifest, name)) continue;
    const project = await readClosedProject(rootDir, name);
    if (project) closed.push(project);
  }
  closed.sort((left, right) => left.title.localeCompare(right.title));
  return { instances, closed };
}

export async function keepClosedProject(rootDir: string, projectId: string, manifest: LauncherManifest | null): Promise<InstanceSummary> {
  if (!isProjectId(projectId) || !isProjectClosed(manifest, projectId)) throw new Error('โปรเจกต์นี้ยังเปิดให้เล่นอยู่');
  const source = gameFolderFor(rootDir, projectId);
  if (!existsSync(source)) throw new Error('ไม่พบโฟลเดอร์ของโปรเจกต์นี้');
  const closed = await readClosedProject(rootDir, projectId);
  if (!closed) throw new Error('ไม่พบข้อมูลเวอร์ชันของโปรเจกต์นี้');
  // Named before the move: a throw after it would leave the world in a folder the launcher cannot see.
  const title = closed.title.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  const name = validateInstanceName([...title].slice(0, maxNameLength).join('') || projectId);

  await mkdir(join(rootDir, 'instances'), { recursive: true });
  let id = newInstanceId();
  while (existsSync(gameFolderFor(rootDir, id))) id = newInstanceId();
  const target = gameFolderFor(rootDir, id);
  await rename(source, target);

  const record: InstanceRecord = {
    id,
    name,
    minecraft: closed.minecraft,
    createdAt: new Date().toISOString(),
    origin: { projectId, title: closed.title, ...(closed.artwork ? { artwork: closed.artwork } : {}) },
    modrinth: {}
  };
  try {
    await writeInstance(rootDir, record);
  } catch (error) {
    // Without instance.json the folder would be invisible, so put the project back.
    await rename(target, source).catch(() => undefined);
    throw error;
  }
  await rm(join(rootDir, 'metadata', projectId), { recursive: true, force: true });
  return toSummary(record);
}

export async function removeGameTarget(
  rootDir: string,
  id: string,
  manifest: LauncherManifest | null,
  trashItem: (path: string) => Promise<void>
): Promise<void> {
  if (isInstanceId(id)) {
    const folder = gameFolderFor(rootDir, id);
    if (!existsSync(folder)) throw new Error('ไม่พบ Instance นี้');
    await trashItem(folder);
    return;
  }
  if (!isProjectId(id) || !isProjectClosed(manifest, id)) throw new Error('ลบได้เฉพาะ Instance หรือโปรเจกต์ที่ปิดแล้ว');
  const folder = gameFolderFor(rootDir, id);
  if (existsSync(folder)) await trashItem(folder);
  const metadata = assertInsideDirectory(rootDir, join(rootDir, 'metadata', id));
  if (existsSync(metadata)) await trashItem(metadata);
}

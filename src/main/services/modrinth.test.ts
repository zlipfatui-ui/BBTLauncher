import { createHash } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInstance, readInstance, writeInstance } from './instances';
import { installFromModrinth, isModrinthId, modrinthSearchUrl, searchModrinth } from './modrinth';

const userAgent = 'BeforeBedtime-Launcher/0.4.8';
const sha1 = (bytes: Buffer) => createHash('sha1').update(bytes).digest('hex');
const sha512 = (bytes: Buffer) => createHash('sha512').update(bytes).digest('hex');

interface FakeVersion {
  id: string;
  project_id: string;
  version_type: 'release' | 'beta' | 'alpha';
  files: Array<{ url: string; filename: string; primary: boolean; size: number; hashes: { sha1: string; sha512: string } }>;
  dependencies: Array<{ project_id: string | null; version_id: string | null; dependency_type: string }>;
}

function version(projectId: string, filename: string, bytes: Buffer, options: Partial<FakeVersion> & { host?: string } = {}): FakeVersion {
  const id = options.id ?? `${projectId}v`;
  return {
    id,
    project_id: projectId,
    version_type: options.version_type ?? 'release',
    files: [{
      url: `${options.host ?? 'https://cdn.modrinth.com'}/data/${projectId}/versions/${id}/${encodeURIComponent(filename)}`,
      filename,
      primary: true,
      size: bytes.byteLength,
      hashes: { sha1: sha1(bytes), sha512: sha512(bytes) }
    }],
    dependencies: options.dependencies ?? []
  };
}

function fakeModrinth(options: {
  versions?: Record<string, FakeVersion[]>;
  files?: Record<string, Buffer>;
  hits?: Array<{ project_id: string }>;
  recognized?: Record<string, string>;
}) {
  const requests: Array<{ url: string; method: string; headers: Record<string, string>; body?: string }> = [];
  const fetchImpl = vi.fn(async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    requests.push({ url: url.toString(), method: init.method ?? 'GET', headers: Object.fromEntries(new Headers(init.headers).entries()), body: init.body as string | undefined });
    if (url.host === 'api.modrinth.com' && url.pathname === '/v2/search') {
      const hits = (options.hits ?? []).map((hit) => ({ title: hit.project_id, author: 'someone', description: 'mod', icon_url: '', downloads: 5, ...hit }));
      return Response.json({ hits, total_hits: hits.length });
    }
    if (url.host === 'api.modrinth.com' && url.pathname === '/v2/version_files') {
      const { hashes } = JSON.parse(String(init.body)) as { hashes: string[] };
      const found = Object.fromEntries(hashes.filter((hash) => options.recognized?.[hash]).map((hash) => [hash, { project_id: options.recognized![hash] }]));
      return Response.json(found);
    }
    const projectVersions = /^\/v2\/project\/([^/]+)\/version$/.exec(url.pathname);
    if (url.host === 'api.modrinth.com' && projectVersions) return Response.json(options.versions?.[projectVersions[1]] ?? []);
    const file = options.files?.[url.toString()];
    if (file) return new Response(new Uint8Array(file));
    return new Response('missing', { status: 404 });
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, requests, raw: fetchImpl };
}

describe('Modrinth search url', () => {
  const facets = (kind: 'mods' | 'resourcepacks' | 'shaderpacks') =>
    JSON.parse(new URL(modrinthSearchUrl({ kind, query: '', offset: 0, loader: 'neoforge', minecraftVersion: '1.21.1' })).searchParams.get('facets')!);

  it('builds facets per kind', () => {
    expect(facets('mods')).toEqual([['project_type:mod'], ['categories:neoforge'], ['versions:1.21.1']]);
    expect(facets('resourcepacks')).toEqual([['project_type:resourcepack'], ['versions:1.21.1']]);
    expect(facets('shaderpacks')).toEqual([['project_type:shader'], ['categories:iris']]);
  });

  it('caps the query at 100 characters and pages by 20', () => {
    const url = new URL(modrinthSearchUrl({ kind: 'mods', query: 'ก'.repeat(150), offset: 40, loader: 'fabric', minecraftVersion: '1.21.1' }));
    expect(url.origin + url.pathname).toBe('https://api.modrinth.com/v2/search');
    expect([...url.searchParams.get('query')!]).toHaveLength(100);
    expect(url.searchParams.get('limit')).toBe('20');
    expect(url.searchParams.get('offset')).toBe('40');
  });

  it('modrinthSearchUrl adds the category facet and refuses categories outside the kind', () => {
    const url = new URL(modrinthSearchUrl({ kind: 'mods', query: '', offset: 20880, loader: 'fabric', minecraftVersion: '1.21.1', category: 'optimization' }));
    expect(JSON.parse(url.searchParams.get('facets')!)).toEqual([['project_type:mod'], ['categories:fabric'], ['versions:1.21.1'], ['categories:optimization']]);
    expect(url.searchParams.get('offset')).toBe('20880');
    const base = { query: '', offset: 0, loader: 'fabric' as const, minecraftVersion: '1.21.1' };
    expect(() => modrinthSearchUrl({ ...base, kind: 'mods', category: 'magic"]' })).toThrow();
    // A mod category is not a shader category.
    expect(() => modrinthSearchUrl({ ...base, kind: 'shaderpacks', category: 'optimization' })).toThrow();
    expect(JSON.parse(new URL(modrinthSearchUrl({ ...base, kind: 'shaderpacks', category: 'fantasy' })).searchParams.get('facets')!)).toContainEqual(['categories:fantasy']);
  });

  it('accepts only 8-character Modrinth ids', () => {
    expect(isModrinthId('AANobbMI')).toBe(true);
    for (const bad of ['sodium', 'AANobbMI/..', 'AANobbM!', 7]) expect(isModrinthId(bad)).toBe(false);
  });
});

describe('Modrinth install', () => {
  let root: string;
  let instanceId: string;
  let mods: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'bbt-modrinth-'));
    instanceId = (await createInstance(root, { name: 'เทส', loader: 'neoforge', minecraftVersion: '1.21.1', loaderVersion: '21.1.77' })).id;
    mods = join(root, 'instances', instanceId, 'mods');
  });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });

  const sodium = Buffer.from('sodium-jar');
  const fabricApi = Buffer.from('fabric-api-jar');

  it('marks hits installed from instance.json and from files recognized by hash', async () => {
    await mkdir(mods, { recursive: true });
    await writeFile(join(mods, 'sodium.jar'), sodium);
    await writeFile(join(mods, 'manual-api.jar'), fabricApi);
    const record = await readInstance(root, instanceId);
    await writeInstance(root, { ...record, modrinth: { AANobbMI: { versionId: 'v1', path: 'mods/sodium.jar' } } });
    const modrinth = fakeModrinth({ hits: [{ project_id: 'AANobbMI' }, { project_id: 'P7dR8mSH' }, { project_id: 'YL57xq9U' }], recognized: { [sha1(fabricApi)]: 'P7dR8mSH' } });

    const result = await searchModrinth({ rootDir: root, instanceId, kind: 'mods', query: 'sod', offset: 0, fetchImpl: modrinth.fetchImpl, userAgent });
    expect(result.hits.map((hit) => [hit.projectId, hit.installed])).toEqual([['AANobbMI', true], ['P7dR8mSH', true], ['YL57xq9U', false]]);
    const lookup = modrinth.requests.find((request) => request.url.endsWith('/v2/version_files'))!;
    expect(lookup.method).toBe('POST');
    expect(Object.keys(JSON.parse(lookup.body!)).sort()).toEqual(['algorithm', 'hashes']);
    expect(JSON.parse(lookup.body!)).toMatchObject({ algorithm: 'sha1', hashes: expect.arrayContaining([sha1(fabricApi)]) });
  });

  it('installs the primary file after checking size and SHA-512, and records it', async () => {
    const release = version('AANobbMI', 'sodium-0.6.jar', sodium);
    release.files.unshift({ ...release.files[0], filename: 'sodium-0.6-sources.jar', primary: false, url: 'https://cdn.modrinth.com/data/AANobbMI/sources.jar' });
    const modrinth = fakeModrinth({ versions: { AANobbMI: [release] }, files: { [release.files[1].url]: sodium } });

    const result = await installFromModrinth({ rootDir: root, instanceId, kind: 'mods', projectId: 'AANobbMI', fetchImpl: modrinth.fetchImpl, userAgent });
    expect(result).toEqual({ installed: ['sodium-0.6.jar'] });
    expect(await readFile(join(mods, 'sodium-0.6.jar'), 'utf8')).toBe('sodium-jar');
    expect((await readInstance(root, instanceId)).modrinth).toEqual({ AANobbMI: { versionId: release.id, path: 'mods/sodium-0.6.jar' } });
    const versionsRequest = new URL(modrinth.requests.find((request) => request.url.includes('/project/AANobbMI/version'))!.url);
    expect(JSON.parse(versionsRequest.searchParams.get('loaders')!)).toEqual(['neoforge']);
    expect(JSON.parse(versionsRequest.searchParams.get('game_versions')!)).toEqual(['1.21.1']);
  });

  it('prefers a release over a newer beta', async () => {
    const beta = version('AANobbMI', 'sodium-0.7-beta.jar', Buffer.from('beta'), { id: 'beta', version_type: 'beta' });
    const release = version('AANobbMI', 'sodium-0.6.jar', sodium, { id: 'release' });
    const modrinth = fakeModrinth({ versions: { AANobbMI: [beta, release] }, files: { [release.files[0].url]: sodium } });
    await installFromModrinth({ rootDir: root, instanceId, kind: 'mods', projectId: 'AANobbMI', fetchImpl: modrinth.fetchImpl, userAgent });
    expect(readdirSync(mods)).toEqual(['sodium-0.6.jar']);
  });

  it('refuses files outside cdn.modrinth.com', async () => {
    const evil = version('AANobbMI', 'sodium.jar', sodium, { host: 'https://evil.test' });
    const modrinth = fakeModrinth({ versions: { AANobbMI: [evil] }, files: { [evil.files[0].url]: sodium } });
    await expect(installFromModrinth({ rootDir: root, instanceId, kind: 'mods', projectId: 'AANobbMI', fetchImpl: modrinth.fetchImpl, userAgent })).rejects.toThrow();
    expect(modrinth.requests.some((request) => request.url.startsWith('https://evil.test'))).toBe(false);
    expect(existsSync(mods) ? readdirSync(mods) : []).toEqual([]);
  });

  it('refuses a SHA-512 mismatch and leaves no file', async () => {
    const release = version('AANobbMI', 'sodium.jar', sodium);
    const modrinth = fakeModrinth({ versions: { AANobbMI: [release] }, files: { [release.files[0].url]: Buffer.from('tampered!!') } });
    await expect(installFromModrinth({ rootDir: root, instanceId, kind: 'mods', projectId: 'AANobbMI', fetchImpl: modrinth.fetchImpl, userAgent })).rejects.toThrow(/checksum|size/i);
    expect(existsSync(mods) ? readdirSync(mods) : []).toEqual([]);
  });

  it('refuses unsafe or wrong-type file names', async () => {
    for (const [kind, filename] of [['mods', '../escape.jar'], ['mods', 'tool.exe'], ['resourcepacks', 'pack.jar'], ['mods', 'a\\b.jar']] as const) {
      const bad = version('AANobbMI', filename, sodium);
      const modrinth = fakeModrinth({ versions: { AANobbMI: [bad] }, files: { [bad.files[0].url]: sodium } });
      await expect(installFromModrinth({ rootDir: root, instanceId, kind, projectId: 'AANobbMI', fetchImpl: modrinth.fetchImpl, userAgent })).rejects.toThrow();
    }
    expect(existsSync(join(root, 'instances', instanceId, 'escape.jar'))).toBe(false);
    expect(existsSync(join(root, 'instances', 'escape.jar'))).toBe(false);
  });

  it('installs required dependencies once, skips optional ones, and survives cycles', async () => {
    const main = version('AANobbMI', 'sodium.jar', sodium, {
      dependencies: [
        { project_id: 'P7dR8mSH', version_id: null, dependency_type: 'required' },
        { project_id: 'YL57xq9U', version_id: null, dependency_type: 'optional' }
      ]
    });
    const dep = version('P7dR8mSH', 'fabric-api.jar', fabricApi, { dependencies: [{ project_id: 'AANobbMI', version_id: null, dependency_type: 'required' }] });
    const modrinth = fakeModrinth({ versions: { AANobbMI: [main], P7dR8mSH: [dep] }, files: { [main.files[0].url]: sodium, [dep.files[0].url]: fabricApi } });
    const result = await installFromModrinth({ rootDir: root, instanceId, kind: 'mods', projectId: 'AANobbMI', fetchImpl: modrinth.fetchImpl, userAgent });
    expect(result.installed).toEqual(['sodium.jar', 'fabric-api.jar']);
    expect(modrinth.requests.some((request) => request.url.includes('/project/YL57xq9U/'))).toBe(false);
  });

  it('stops at 30 files in one click', async () => {
    const ids = Array.from({ length: 32 }, (_, index) => `Dep${String(index).padStart(5, '0')}`);
    const versions: Record<string, FakeVersion[]> = {};
    const files: Record<string, Buffer> = {};
    ids.forEach((id, index) => {
      const bytes = Buffer.from(`jar-${id}`);
      const next = ids[index + 1];
      versions[id] = [version(id, `${id}.jar`, bytes, { dependencies: next ? [{ project_id: next, version_id: null, dependency_type: 'required' }] : [] })];
      files[versions[id][0].files[0].url] = bytes;
    });
    const modrinth = fakeModrinth({ versions, files });
    await expect(installFromModrinth({ rootDir: root, instanceId, kind: 'mods', projectId: ids[0], fetchImpl: modrinth.fetchImpl, userAgent })).rejects.toThrow(/30/);
    expect(readdirSync(mods)).toHaveLength(30);
    expect(Object.keys((await readInstance(root, instanceId)).modrinth)).toHaveLength(30);
  });

  it('treats a .disabled copy as installed', async () => {
    await mkdir(mods, { recursive: true });
    await writeFile(join(mods, 'sodium.jar.disabled'), sodium);
    const record = await readInstance(root, instanceId);
    await writeInstance(root, { ...record, modrinth: { AANobbMI: { versionId: 'v1', path: 'mods/sodium.jar' } } });
    const release = version('AANobbMI', 'sodium.jar', sodium);
    const modrinth = fakeModrinth({ versions: { AANobbMI: [release] }, files: { [release.files[0].url]: sodium }, hits: [{ project_id: 'AANobbMI' }] });
    expect((await installFromModrinth({ rootDir: root, instanceId, kind: 'mods', projectId: 'AANobbMI', fetchImpl: modrinth.fetchImpl, userAgent })).installed).toEqual([]);
    expect(readdirSync(mods)).toEqual(['sodium.jar.disabled']);
    expect((await searchModrinth({ rootDir: root, instanceId, kind: 'mods', query: '', offset: 0, fetchImpl: modrinth.fetchImpl, userAgent })).hits[0].installed).toBe(true);
  });

  it('treats a same-name same-hash file as installed and refuses a different one', async () => {
    await mkdir(mods, { recursive: true });
    await writeFile(join(mods, 'sodium.jar'), sodium);
    const release = version('AANobbMI', 'sodium.jar', sodium);
    const modrinth = fakeModrinth({ versions: { AANobbMI: [release] }, files: { [release.files[0].url]: sodium } });
    expect((await installFromModrinth({ rootDir: root, instanceId, kind: 'mods', projectId: 'AANobbMI', fetchImpl: modrinth.fetchImpl, userAgent })).installed).toEqual([]);
    expect(modrinth.requests.some((request) => request.url.startsWith('https://cdn.modrinth.com'))).toBe(false);
    expect((await readInstance(root, instanceId)).modrinth.AANobbMI?.path).toBe('mods/sodium.jar');

    const other = version('P7dR8mSH', 'sodium.jar', fabricApi);
    const clash = fakeModrinth({ versions: { P7dR8mSH: [other] }, files: { [other.files[0].url]: fabricApi } });
    await expect(installFromModrinth({ rootDir: root, instanceId, kind: 'mods', projectId: 'P7dR8mSH', fetchImpl: clash.fetchImpl, userAgent })).rejects.toThrow();
    expect(await readFile(join(mods, 'sodium.jar'), 'utf8')).toBe('sodium-jar');
  });

  it('sends the launcher User-Agent and no local paths', async () => {
    const release = version('AANobbMI', 'sodium.jar', sodium);
    const modrinth = fakeModrinth({ versions: { AANobbMI: [release] }, files: { [release.files[0].url]: sodium }, hits: [{ project_id: 'AANobbMI' }] });
    await searchModrinth({ rootDir: root, instanceId, kind: 'mods', query: 'sodium', offset: 0, fetchImpl: modrinth.fetchImpl, userAgent });
    await installFromModrinth({ rootDir: root, instanceId, kind: 'mods', projectId: 'AANobbMI', fetchImpl: modrinth.fetchImpl, userAgent });
    expect(modrinth.requests.length).toBeGreaterThan(0);
    for (const request of modrinth.requests) {
      expect(request.headers['user-agent']).toBe(userAgent);
      expect(`${request.url} ${request.body ?? ''}`).not.toContain(root);
      expect(`${request.url} ${request.body ?? ''}`).not.toContain(instanceId);
    }
  });
});

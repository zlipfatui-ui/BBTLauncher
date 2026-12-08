import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LauncherManifest } from '../../shared/types';
import { loadNative, type BbtNative } from './native';
import { syncProject } from './sync';

const nodeSha256Upper = async (path: string) =>
  createHash('sha256').update(await readFile(path)).digest('hex').toUpperCase();
const sha = (text: string) => createHash('sha256').update(text).digest('hex').toUpperCase();

function manifestFor(files: Array<{ path: string; body: string }>): LauncherManifest {
  return {
    schemaVersion: 1,
    generatedAt: '2026-12-08T00:00:00.000Z',
    projects: [{
      id: 'northvale',
      title: 'Northvale',
      statusText: 'UP TO DATE',
      minecraft: { version: '1.20.1', loader: 'forge', loaderVersion: '47.4.20', javaMajor: 17 },
      artwork: { cover: '/assets/images/logos/ss0-cover.jpg', gallery: [] },
      files: files.map(({ path, body }) => ({
        path, url: `/files/${encodeURI(path)}`, sha256: sha(body), size: Buffer.byteLength(body), required: true
      }))
    }]
  };
}

type Reply = (res: ServerResponse, hit: number) => void;
const body = (text: string): Reply => (res) => { res.end(text); };

/** A local file server; routes are manifest paths, anything else is a 404. */
async function serve(routes: Record<string, Reply>) {
  const hits: Record<string, number> = {};
  const server = createServer((req, res) => {
    const path = decodeURI(new URL(req.url ?? '/', 'http://local').pathname.replace(/^\/files\//, ''));
    hits[path] = (hits[path] ?? 0) + 1;
    const reply = routes[path];
    if (reply) reply(res, hits[path]);
    else res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    hits,
    close: () => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); })
  };
}

describe.skipIf(!loadNative())('Rust native module', () => {
  const native = loadNative() as BbtNative;
  let dir = '';
  beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), 'bbt-native-')); });
  afterAll(async () => { await rm(dir, { recursive: true, force: true }); });

  it('hashes like node:crypto', async () => {
    const files: Array<[string, string]> = [
      ['empty.bin', ''],
      ['ไฟล์【mod】.jar', 'abc'],
      ['big.bin', 'x'.repeat(3 * 1024 * 1024 + 7)]
    ];
    const paths = files.map(([name]) => join(dir, name));
    await Promise.all(files.map(([name, content]) => writeFile(join(dir, name), content)));

    const hashes = await native.hashFiles(paths);

    expect(hashes).toEqual(await Promise.all(paths.map(nodeSha256Upper)));
    expect(hashes[1]).toBe('BA7816BF8F01CFEA414140DE5DAE2223B00361A396177A9CB410FF61F20015AD');
  });

  it('rejects naming the missing file', async () => {
    const missing = join(dir, 'missing.jar');
    await expect(native.hashFiles([missing])).rejects.toThrow(missing);
  });

  it('loads on PCs without the Visual C++ Redistributable', async () => {
    // The import table names every DLL the module needs before it can load.
    const module = (await readFile(join(process.cwd(), 'native', 'bbt_native.node'))).toString('latin1');
    expect(module.match(/vcruntime\d+\.dll/gi) ?? []).toEqual([]);
  });

  describe('sync downloads through Rust', () => {
    let root = '';
    let server: Awaited<ReturnType<typeof serve>> | undefined;
    beforeAll(async () => { root = await mkdtemp(join(tmpdir(), 'bbt-native-sync-')); });
    afterAll(async () => { await rm(root, { recursive: true, force: true }); });
    const projectFile = (path: string) => join(root, 'projects', 'northvale', path);
    const sync = (files: Array<{ path: string; body: string }>, extra: Record<string, unknown> = {}) =>
      syncProject({ rootDir: root, projectId: 'northvale', manifest: manifestFor(files), baseUrl: server!.baseUrl, retryDelayMs: 0, ...extra });

    it('downloads every file in parallel and reports progress to the total', async () => {
      await rm(join(root, 'projects'), { recursive: true, force: true });
      const files = [
        { path: 'mods/alpha.jar', body: 'alpha mod bytes' },
        { path: 'mods/ไฟล์【mod】.jar', body: 'thai named mod' },
        { path: 'config/beta.toml', body: 'beta = 1' }
      ];
      server = await serve(Object.fromEntries(files.map((file) => [file.path, body(file.body)])));
      try {
        const progress: Array<{ downloadedBytes: number; totalBytes: number }> = [];
        const result = await sync(files, { onProgress: (p: { downloadedBytes: number; totalBytes: number }) => progress.push(p) });
        expect(result.downloaded).toBe(3);
        for (const file of files) expect(await readFile(projectFile(file.path), 'utf8')).toBe(file.body);
        expect(progress.at(-1)).toMatchObject({ downloadedBytes: result.totalBytes, totalBytes: result.totalBytes });
      } finally { await server.close(); }
    });

    it('keeps finished files when one file is missing on the server', async () => {
      await rm(join(root, 'projects'), { recursive: true, force: true });
      const files = [{ path: 'mods/kept.jar', body: 'kept' }, { path: 'mods/gone.jar', body: 'gone' }];
      server = await serve({ 'mods/kept.jar': body('kept') });
      try {
        await expect(sync(files)).rejects.toThrow('Failed to download mods/gone.jar: HTTP 404');
        expect(server.hits['mods/gone.jar']).toBe(1);
        expect(await readFile(projectFile('mods/kept.jar'), 'utf8')).toBe('kept');
        expect(existsSync(join(root, 'tmp', 'northvale', 'mods', 'gone.jar'))).toBe(false);
      } finally { await server.close(); }
    });

    it('rejects a wrong hash and leaves the old file untouched', async () => {
      await mkdir(join(root, 'projects', 'northvale', 'mods'), { recursive: true });
      await writeFile(projectFile('mods/old.jar'), 'old');
      server = await serve({ 'mods/old.jar': body('evil') });
      try {
        await expect(sync([{ path: 'mods/old.jar', body: 'good' }])).rejects.toThrow('Downloaded file failed SHA256 verification: mods/old.jar');
        expect(await readFile(projectFile('mods/old.jar'), 'utf8')).toBe('old');
        expect(existsSync(join(root, 'tmp', 'northvale', 'mods', 'old.jar'))).toBe(false);
      } finally { await server.close(); }
    });

    it('abandons a stalled download', async () => {
      server = await serve({ 'mods/stuck.jar': (res) => { res.writeHead(200, { 'content-length': '10' }); res.write('abc'); } });
      try {
        await expect(sync([{ path: 'mods/stuck.jar', body: '0123456789' }], { stallTimeoutMs: 200 })).rejects.toThrow('Download stalled: mods/stuck.jar');
      } finally { await server.close(); }
    });

    it('retries a 503 and then succeeds', async () => {
      server = await serve({ 'mods/flaky.jar': (res, hit) => { if (hit < 3) res.writeHead(503).end(); else res.end('flaky'); } });
      try {
        await sync([{ path: 'mods/flaky.jar', body: 'flaky' }]);
        expect(server.hits['mods/flaky.jar']).toBe(3);
        expect(await readFile(projectFile('mods/flaky.jar'), 'utf8')).toBe('flaky');
      } finally { await server.close(); }
    });
  });
});

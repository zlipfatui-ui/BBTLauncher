import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { loadNative } from './native.js';

export function sha256Buffer(buffer: Buffer | Uint8Array): string {
  return createHash('sha256').update(buffer).digest('hex').toUpperCase();
}

interface CachedHash {
  size: number;
  mtimeMs: number;
  sha256: string;
  checkedAt: number;
}

/**
 * Hashes keyed by path, invalidated by size or mtime. Project state is re-checked on startup,
 * project switches and every manifest publish; without this each check re-read ~1 GB of mods.
 * With useHashCacheFile the cache also survives restarts, so opening the launcher no longer re-reads the pack.
 */
const hashCache = new Map<string, CachedHash>();
const MAX_CACHED = 20_000;
/** A saved hash is trusted this long, then the file is read again, so silent damage is still caught. */
const TRUST_MS = 7 * 24 * 60 * 60 * 1000;

let cacheFile: string | undefined;
let cacheLoad: Promise<void> | undefined;
let pendingWrite: Promise<void> = Promise.resolve();

/** Streams in 1 MB chunks so hashing a large mod never blocks the main process event loop. */
function streamSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(filePath, { highWaterMark: 1024 * 1024 })
      .on('data', (chunk) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex').toUpperCase()));
  });
}

function isSavedEntry(value: unknown): value is CachedHash {
  const entry = value as CachedHash;
  return typeof entry?.size === 'number' && typeof entry.mtimeMs === 'number'
    && typeof entry.sha256 === 'string' && typeof entry.checkedAt === 'number';
}

/** Keeps verified hashes in this file across launcher restarts. */
export function useHashCacheFile(file: string): void {
  cacheFile = file;
  cacheLoad = undefined;
}

function loadCacheFile(): Promise<void> {
  if (!cacheFile) return Promise.resolve();
  cacheLoad ??= readFile(cacheFile, 'utf8')
    .then((text) => {
      for (const [path, entry] of Object.entries(JSON.parse(text)?.files ?? {})) {
        if (isSavedEntry(entry) && !hashCache.has(path)) hashCache.set(path, entry);
      }
    })
    .catch(() => undefined); // Missing or corrupt: start empty, files are simply hashed again.
  return cacheLoad;
}

function saveCacheFile(): void {
  const file = cacheFile;
  if (!file) return;
  pendingWrite = pendingWrite
    .then(async () => {
      const temporary = `${file}.${process.pid}.tmp`;
      await mkdir(dirname(file), { recursive: true });
      await writeFile(temporary, JSON.stringify({ version: 1, files: Object.fromEntries(hashCache) }));
      await rename(temporary, file);
    })
    .catch(() => undefined); // A failed write only costs a re-hash on the next start.
}

/** Resolves once every scheduled cache write has reached the disk. */
export function flushHashCache(): Promise<void> {
  return pendingWrite;
}

function remember(filePath: string, size: number, mtimeMs: number, sha256: string): void {
  if (hashCache.size >= MAX_CACHED) hashCache.clear();
  hashCache.set(filePath, { size, mtimeMs, sha256, checkedAt: Date.now() });
}

/** Uppercase SHA-256 of each file, in order. Misses are hashed together, in Rust when the module is built. */
export async function sha256Files(paths: string[]): Promise<string[]> {
  await loadCacheFile();
  const infos = await Promise.all(paths.map((filePath) => stat(filePath)));
  const hashes: string[] = [];
  const misses: number[] = [];
  paths.forEach((filePath, index) => {
    const cached = hashCache.get(filePath);
    const { size, mtimeMs } = infos[index];
    if (cached && cached.size === size && cached.mtimeMs === mtimeMs && Date.now() - cached.checkedAt < TRUST_MS) {
      hashes[index] = cached.sha256;
    } else misses.push(index);
  });
  if (!misses.length) return hashes;

  const missPaths = misses.map((index) => paths[index]);
  const native = loadNative();
  const computed = native ? await native.hashFiles(missPaths) : [];
  if (!native) for (const filePath of missPaths) computed.push(await streamSha256(filePath));
  misses.forEach((index, position) => {
    hashes[index] = computed[position];
    remember(paths[index], infos[index].size, infos[index].mtimeMs, computed[position]);
  });
  saveCacheFile();
  return hashes;
}

export async function sha256File(filePath: string): Promise<string> {
  return (await sha256Files([filePath]))[0];
}

/** Records a file whose bytes were just verified while downloading, so the next check does not read it. */
export async function rememberFileHash(filePath: string, sha256: string): Promise<void> {
  await loadCacheFile();
  const { size, mtimeMs } = await stat(filePath);
  remember(filePath, size, mtimeMs, sha256.toUpperCase());
  saveCacheFile();
}

/** Test hook: empties the cache and stops using any cache file. */
export function clearHashCache(): void {
  hashCache.clear();
  cacheFile = undefined;
  cacheLoad = undefined;
}

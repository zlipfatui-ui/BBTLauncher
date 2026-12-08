import { mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearHashCache, flushHashCache, rememberFileHash, sha256File, useHashCacheFile } from './hash';

const expected = (text: string) => createHash('sha256').update(text).digest('hex').toUpperCase();

describe('sha256File', () => {
  afterEach(() => clearHashCache());

  it('hashes files and re-hashes only when size or mtime changes', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'bbt-hash-'));
    const file = join(dir, 'mod.jar');
    try {
      await writeFile(file, 'aaaa');
      await utimes(file, 1000, 1000);
      expect(await sha256File(file)).toBe(expected('aaaa'));

      // Same size and mtime: served from cache (proves no re-read).
      await writeFile(file, 'bbbb');
      await utimes(file, 1000, 1000);
      expect(await sha256File(file)).toBe(expected('aaaa'));

      // Any real edit moves mtime and is picked up.
      await utimes(file, 2000, 2000);
      expect(await sha256File(file)).toBe(expected('bbbb'));

      await writeFile(file, 'longer content');
      expect(await sha256File(file)).toBe(expected('longer content'));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('reuses hashes saved by an earlier launcher run', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'bbt-hash-'));
    const file = join(dir, 'mod.jar');
    const cache = join(dir, 'metadata', 'file-hashes.json');
    try {
      await writeFile(file, 'aaaa');
      useHashCacheFile(cache);
      expect(await sha256File(file)).toBe(expected('aaaa'));
      await flushHashCache();

      // Only a value read back from disk can produce this hash.
      const saved = JSON.parse(await readFile(cache, 'utf8'));
      saved.files[file].sha256 = 'FROMDISK';
      await writeFile(cache, JSON.stringify(saved));
      clearHashCache();
      useHashCacheFile(cache);
      expect(await sha256File(file)).toBe('FROMDISK');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('ignores a corrupt cache file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'bbt-hash-'));
    const file = join(dir, 'mod.jar');
    const cache = join(dir, 'file-hashes.json');
    try {
      await writeFile(file, 'aaaa');
      await writeFile(cache, '{not json');
      useHashCacheFile(cache);
      expect(await sha256File(file)).toBe(expected('aaaa'));
    } finally {
      await flushHashCache(); // the cache write lands in dir; removing dir under it fails with ENOTEMPTY
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('trusts a remembered download without reading it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'bbt-hash-'));
    const file = join(dir, 'mod.jar');
    try {
      await writeFile(file, 'aaaa');
      await rememberFileHash(file, 'abc');
      expect(await sha256File(file)).toBe('ABC');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('re-hashes an entry older than 7 days', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'bbt-hash-'));
    const file = join(dir, 'mod.jar');
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      await writeFile(file, 'aaaa');
      await utimes(file, 1000, 1000);
      expect(await sha256File(file)).toBe(expected('aaaa'));

      await writeFile(file, 'bbbb');
      await utimes(file, 1000, 1000);
      vi.setSystemTime(Date.now() + 7 * 24 * 3600 * 1000 + 1);
      expect(await sha256File(file)).toBe(expected('bbbb'));
    } finally {
      vi.useRealTimers();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('streams large files to the same digest', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'bbt-hash-'));
    const file = join(dir, 'big.bin');
    const content = 'x'.repeat(3 * 1024 * 1024 + 7);
    try {
      await writeFile(file, content);
      expect(await sha256File(file)).toBe(expected(content));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

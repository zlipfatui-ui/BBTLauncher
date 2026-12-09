import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isInstanceId, type LauncherManifest, type LauncherProject } from '../../shared/types';
import {
  createInstance,
  gameFolderFor,
  isProjectClosed,
  keepClosedProject,
  listInstances,
  newInstanceId,
  readInstance,
  readInstanceBackground,
  removeGameTarget,
  setInstanceBackground,
  validateInstanceName,
  writeInstance,
  writeProjectSnapshots
} from './instances';

const root = join(tmpdir(), 'bbt-instances-root');

function project(id: string, extra: Partial<LauncherProject> = {}): LauncherProject {
  return {
    id,
    title: id === 'season0' ? 'Season 0' : id,
    statusText: '',
    minecraft: { version: '1.20.1', loader: 'forge', loaderVersion: '47.4.20', javaMajor: 17 },
    artwork: { cover: `https://example.test/${id}.png`, gallery: [] },
    files: [],
    ...extra
  };
}

function manifest(...projects: LauncherProject[]): LauncherManifest {
  return { schemaVersion: 1, generatedAt: '2026-12-08T00:00:00.000Z', projects };
}

async function writeJson(path: string, value: unknown) {
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, JSON.stringify(value));
}

describe('instance ids and folders', () => {
  it('accepts only i_ plus 10 lowercase letters or digits', () => {
    expect(isInstanceId('i_k3v9q2m7xa')).toBe(true);
    for (const bad of ['sainam', 'i_ABCDEFGHIJ', 'i_short', 'i_k3v9q2m7xa/..', 'i_k3v9q2m7xab', 42]) {
      expect(isInstanceId(bad)).toBe(false);
    }
  });

  it('newInstanceId returns a valid id', () => {
    expect(isInstanceId(newInstanceId())).toBe(true);
    expect(newInstanceId()).not.toBe(newInstanceId());
  });

  it('gameFolderFor maps ids to their folder', () => {
    expect(gameFolderFor(root, 'i_k3v9q2m7xa')).toBe(join(root, 'instances', 'i_k3v9q2m7xa'));
    expect(gameFolderFor(root, 'sainam')).toBe(join(root, 'projects', 'sainam'));
    expect(() => gameFolderFor(root, '../x')).toThrow();
    expect(() => gameFolderFor(root, 'i_k3v9q2m7xa\\..')).toThrow();
  });
});

describe('instance background', () => {
  let dir: string;
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'bbt-background-')); });
  afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

  const input = { name: 'ภาพ', loader: 'fabric' as const, minecraftVersion: '1.21.1', loaderVersion: '0.16.9' };
  // Stands in for nativeImage: bytes that start like a JPEG decode, and re-encode to a fixed JPEG.
  const decode = (bytes: Buffer) => ({ isEmpty: () => bytes[0] !== 0xff || bytes[1] !== 0xd8, toJPEG: () => Buffer.from([0xff, 0xd8, 0xff, 0xd9]) });
  const jpeg = new Uint8Array([0xff, 0xd8, 1, 2, 3]);

  it('createInstance stores the background and the list carries its stamp', async () => {
    const created = await createInstance(dir, input, new Date('2026-12-09T01:00:00.000Z'), { bytes: jpeg, decode });
    expect(created.background).toBe('2026-12-09T01:00:00.000Z');
    expect([...(await readFile(join(dir, 'instances', created.id, 'background.jpg')))]).toEqual([0xff, 0xd8, 0xff, 0xd9]);
    expect((await listInstances(dir, null)).instances[0].background).toBe('2026-12-09T01:00:00.000Z');
    expect(await readInstanceBackground(dir, created.id)).toBe('data:image/jpeg;base64,/9j/2Q==');
  });

  it('createInstance with bytes that are not an image creates nothing', async () => {
    await expect(createInstance(dir, input, new Date(), { bytes: new Uint8Array([1, 2, 3]), decode })).rejects.toThrow('ไฟล์นี้ไม่ใช่รูปภาพ');
    await expect(createInstance(dir, input, new Date(), { bytes: 'not bytes', decode })).rejects.toThrow();
    expect(existsSync(join(dir, 'instances')) ? await readdir(join(dir, 'instances')) : []).toEqual([]);
  });

  it('setInstanceBackground replaces or removes the picture and refuses oversized or broken bytes', async () => {
    const created = await createInstance(dir, input);
    expect((await setInstanceBackground(dir, created.id, jpeg, decode, new Date('2026-12-09T02:00:00.000Z'))).background).toBe('2026-12-09T02:00:00.000Z');
    await expect(setInstanceBackground(dir, created.id, new Uint8Array(4 * 1024 * 1024 + 1).fill(0xff), decode)).rejects.toThrow('ใหญ่เกินไป');
    await expect(setInstanceBackground(dir, created.id, new Uint8Array([9]), decode)).rejects.toThrow('ไม่ใช่รูปภาพ');
    expect((await readInstance(dir, created.id)).background).toBe('2026-12-09T02:00:00.000Z');
    const removed = await setInstanceBackground(dir, created.id, null, decode);
    expect(removed.background).toBeUndefined();
    expect(existsSync(join(dir, 'instances', created.id, 'background.jpg'))).toBe(false);
    expect(await readInstanceBackground(dir, created.id)).toBe('');
  });
});

describe('instance store', () => {
  let dir: string;
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'bbt-instances-')); });
  afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

  const input = { name: '  Create กับเพื่อน 🌙 ', loader: 'neoforge' as const, minecraftVersion: '1.21.1', loaderVersion: '21.1.77' };

  it('validateInstanceName trims and counts characters, not bytes', () => {
    expect(validateInstanceName('  Create กับเพื่อน 🌙 ')).toBe('Create กับเพื่อน 🌙');
    expect(validateInstanceName('ก'.repeat(40))).toHaveLength(40);
    expect(validateInstanceName('🌙'.repeat(40))).toBe('🌙'.repeat(40));
    for (const bad of ['', '   ', 'ก'.repeat(41), 'a\u0007b', 'a\nb', 42, undefined]) {
      expect(() => validateInstanceName(bad)).toThrow();
    }
  });

  it('createInstance writes instance.json and returns the summary', async () => {
    const summary = await createInstance(dir, input, new Date('2026-12-08T10:00:00.000Z'));
    expect(isInstanceId(summary.id)).toBe(true);
    expect(summary).toEqual({
      id: summary.id,
      name: 'Create กับเพื่อน 🌙',
      minecraft: { version: '1.21.1', loader: 'neoforge', loaderVersion: '21.1.77' },
      createdAt: '2026-12-08T10:00:00.000Z'
    });
    const file = JSON.parse(await readFile(join(dir, 'instances', summary.id, 'instance.json'), 'utf8'));
    expect(file).toEqual({ ...summary, modrinth: {} });
  });

  it('listInstances returns instances newest first and skips folders without a valid instance.json', async () => {
    const older = await createInstance(dir, { ...input, name: 'older' }, new Date('2026-12-01T00:00:00.000Z'));
    const newer = await createInstance(dir, { ...input, name: 'newer' }, new Date('2026-12-08T00:00:00.000Z'));
    await mkdir(join(dir, 'instances', 'i_aaaaaaaaaa'), { recursive: true });
    await writeJson(join(dir, 'instances', 'i_bbbbbbbbbb', 'instance.json'), { id: 'i_bbbbbbbbbb', name: 'broken' });
    await writeJson(join(dir, 'instances', 'notanid', 'instance.json'), { id: 'notanid' });
    const list = await listInstances(dir, manifest(project('sainam')));
    expect(list.instances.map((entry) => entry.id)).toEqual([newer.id, older.id]);
  });

  it('lists a closed project when the manifest drops or locks it and the player has its folder and snapshot', async () => {
    const season0 = project('season0');
    await mkdir(join(dir, 'projects', 'season0', 'saves'), { recursive: true });
    await mkdir(join(dir, 'projects', 'sainam'), { recursive: true });
    await writeProjectSnapshots(dir, manifest(season0, project('sainam')));

    expect((await listInstances(dir, manifest(season0, project('sainam')))).closed).toEqual([]);
    const dropped = await listInstances(dir, manifest(project('sainam')));
    expect(dropped.closed).toEqual([{
      projectId: 'season0',
      title: 'Season 0',
      minecraft: { version: '1.20.1', loader: 'forge', loaderVersion: '47.4.20' },
      artwork: season0.artwork
    }]);
    const locked = await listInstances(dir, manifest({ ...season0, visibility: 'locked' }, project('sainam')));
    expect(locked.closed.map((entry) => entry.projectId)).toEqual(['season0']);
  });

  it('nothing is closed without a manifest', async () => {
    await mkdir(join(dir, 'projects', 'season0'), { recursive: true });
    await writeProjectSnapshots(dir, manifest(project('season0')));
    expect((await listInstances(dir, null)).closed).toEqual([]);
    expect(isProjectClosed(null, 'season0')).toBe(false);
  });

  it('falls back to the runtime marker when a closed project has no snapshot', async () => {
    await mkdir(join(dir, 'projects', 'season0'), { recursive: true });
    const markers = join(dir, 'minecraft', '.bbt-runtime');
    await writeJson(join(markers, 'season0-1.20.1-forge-47.3.0.json'), { projectId: 'season0', minecraftVersion: '1.20.1', loaderVersion: '47.3.0', writtenAt: '2026-01-01T00:00:00.000Z' });
    await writeJson(join(markers, 'season0-1.20.1-forge-47.4.20.json'), { projectId: 'season0', minecraftVersion: '1.20.1', loaderVersion: '47.4.20', writtenAt: '2026-06-01T00:00:00.000Z' });
    await writeJson(join(markers, 'season0-x-1.20.1-forge-1.0.0.json'), { projectId: 'season0-x', minecraftVersion: '1.20.1', loaderVersion: '1.0.0', writtenAt: '2026-12-01T00:00:00.000Z' });
    const list = await listInstances(dir, manifest(project('sainam')));
    expect(list.closed).toEqual([{
      projectId: 'season0',
      title: 'season0',
      minecraft: { version: '1.20.1', loader: 'forge', loaderVersion: '47.4.20' }
    }]);
  });

  it('writeProjectSnapshots writes project.json only for projects whose folder exists', async () => {
    await mkdir(join(dir, 'projects', 'sainam'), { recursive: true });
    await writeProjectSnapshots(dir, manifest(project('sainam'), project('northvale')));
    const snapshot = JSON.parse(await readFile(join(dir, 'metadata', 'sainam', 'project.json'), 'utf8'));
    expect(snapshot).toEqual({ id: 'sainam', title: 'sainam', minecraft: project('sainam').minecraft, artwork: project('sainam').artwork });
    expect(existsSync(join(dir, 'metadata', 'northvale', 'project.json'))).toBe(false);
  });

  it('keepClosedProject moves the folder, writes instance.json with origin and removes metadata', async () => {
    const season0 = project('season0');
    await writeJson(join(dir, 'projects', 'season0', 'saves', 'world', 'level.dat'), 'world');
    await writeJson(join(dir, 'metadata', 'season0', 'managed-files.json'), { files: [] });
    await writeProjectSnapshots(dir, manifest(season0));

    const kept = await keepClosedProject(dir, 'season0', manifest(project('sainam')));
    expect(kept.name).toBe('Season 0');
    expect(kept.origin).toEqual({ projectId: 'season0', title: 'Season 0', artwork: season0.artwork });
    expect(kept.minecraft).toEqual({ version: '1.20.1', loader: 'forge', loaderVersion: '47.4.20' });
    expect(existsSync(join(dir, 'projects', 'season0'))).toBe(false);
    expect(existsSync(join(dir, 'metadata', 'season0'))).toBe(false);
    expect(await readFile(join(dir, 'instances', kept.id, 'saves', 'world', 'level.dat'), 'utf8')).toBe('"world"');
    expect((await readInstance(dir, kept.id)).origin?.projectId).toBe('season0');
  });

  it('keepClosedProject refuses a project that is still playable or when there is no manifest', async () => {
    await mkdir(join(dir, 'projects', 'sainam'), { recursive: true });
    await writeProjectSnapshots(dir, manifest(project('sainam')));
    await expect(keepClosedProject(dir, 'sainam', manifest(project('sainam')))).rejects.toThrow();
    await expect(keepClosedProject(dir, 'sainam', null)).rejects.toThrow();
    expect(existsSync(join(dir, 'projects', 'sainam'))).toBe(true);
  });

  it('keepClosedProject leaves the folder in place when the move fails', async () => {
    await writeJson(join(dir, 'projects', 'season0', 'saves', 'level.dat'), 'world');
    await writeProjectSnapshots(dir, manifest(project('season0')));
    await writeFile(join(dir, 'instances'), 'not a folder');
    await expect(keepClosedProject(dir, 'season0', manifest(project('sainam')))).rejects.toThrow();
    expect(existsSync(join(dir, 'projects', 'season0', 'saves', 'level.dat'))).toBe(true);
    expect(existsSync(join(dir, 'metadata', 'season0', 'project.json'))).toBe(true);
  });

  it('keepClosedProject keeps a project whose title has a line break, named on one line', async () => {
    await writeJson(join(dir, 'projects', 'season0', 'saves', 'level.dat'), 'world');
    await writeProjectSnapshots(dir, manifest(project('season0', { title: 'Season\n0' })));
    const kept = await keepClosedProject(dir, 'season0', manifest(project('sainam')));
    expect(kept.name).toBe('Season 0');
    expect(existsSync(join(dir, 'instances', kept.id, 'saves', 'level.dat'))).toBe(true);
    expect((await listInstances(dir, manifest(project('sainam')))).instances.map((entry) => entry.id)).toEqual([kept.id]);
  });

  it('removeGameTarget trashes an instance, or a closed project with its metadata, and refuses a playable project', async () => {
    const trashItem = vi.fn(async (path: string) => { await rm(path, { recursive: true, force: true }); });
    const created = await createInstance(dir, input);
    await removeGameTarget(dir, created.id, null, trashItem);
    expect(trashItem).toHaveBeenCalledWith(join(dir, 'instances', created.id));

    await mkdir(join(dir, 'projects', 'season0'), { recursive: true });
    await writeProjectSnapshots(dir, manifest(project('season0')));
    await removeGameTarget(dir, 'season0', manifest(project('sainam')), trashItem);
    expect(trashItem).toHaveBeenCalledWith(join(dir, 'projects', 'season0'));
    expect(trashItem).toHaveBeenCalledWith(join(dir, 'metadata', 'season0'));

    await mkdir(join(dir, 'projects', 'sainam'), { recursive: true });
    await expect(removeGameTarget(dir, 'sainam', manifest(project('sainam')), trashItem)).rejects.toThrow();
    await expect(removeGameTarget(dir, 'sainam', null, trashItem)).rejects.toThrow();
    expect(existsSync(join(dir, 'projects', 'sainam'))).toBe(true);
  });

  it('readInstance drops Modrinth entries whose file is gone but keeps disabled ones', async () => {
    const created = await createInstance(dir, input);
    const folder = join(dir, 'instances', created.id);
    await writeJson(join(folder, 'mods', 'sodium.jar.disabled'), 'jar');
    await writeInstance(dir, {
      ...created,
      modrinth: {
        AANobbMI: { versionId: 'v1', path: 'mods/sodium.jar' },
        P7dR8mSH: { versionId: 'v2', path: 'mods/fabric-api.jar' }
      }
    });
    expect((await readInstance(dir, created.id)).modrinth).toEqual({ AANobbMI: { versionId: 'v1', path: 'mods/sodium.jar' } });
  });
});

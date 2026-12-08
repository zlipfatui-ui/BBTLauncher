import { describe, expect, it, vi } from 'vitest';
import {
  createLoaderVersionService,
  isSupportedMinecraftVersion,
  neoForgeMinecraftVersion,
  parseFabricVersions,
  parseForgeVersions,
  parseNeoForgeVersions
} from './loader-versions';

const mojangUrl = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
const fabricGameUrl = 'https://meta.fabricmc.net/v2/versions/game';
const fabricLoaderUrl = 'https://meta.fabricmc.net/v2/versions/loader';

function stubFetch(routes: Record<string, unknown>) {
  const fetchImpl = vi.fn(async (url: string | URL) => {
    const body = routes[String(url)];
    if (body === undefined) return new Response('missing', { status: 404 });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200 });
  });
  return fetchImpl;
}

const fabricRoutes = {
  [mojangUrl]: { versions: [{ id: '26.4-rc-2', type: 'snapshot' }, { id: '26.3', type: 'release' }, { id: '1.21.1', type: 'release' }, { id: '1.16.5', type: 'release' }] },
  [fabricGameUrl]: [{ version: '26.3', stable: true }, { version: '1.21.1', stable: true }],
  [fabricLoaderUrl]: [{ version: '0.20.1', stable: true }, { version: '0.20.0', stable: false }, { version: '0.19.5', stable: true }]
};

describe('loader version lists', () => {
  it('supports releases from 1.17 up', () => {
    for (const id of ['1.17', '1.20.1', '1.21.11', '26.1', '26.3']) expect(isSupportedMinecraftVersion(id)).toBe(true);
    for (const id of ['1.16.5', '1.12.2', '25w14craftmine', '26.4-rc-2', '']) expect(isSupportedMinecraftVersion(id)).toBe(false);
  });

  it('maps NeoForge versions to Minecraft', () => {
    expect(neoForgeMinecraftVersion('21.1.77')).toBe('1.21.1');
    expect(neoForgeMinecraftVersion('21.0.167')).toBe('1.21');
    expect(neoForgeMinecraftVersion('20.2.88')).toBe('1.20.2');
    expect(neoForgeMinecraftVersion('26.3.0.119')).toBe('26.3');
    expect(neoForgeMinecraftVersion('26.1.2.30')).toBe('26.1.2');
    for (const version of ['21.1.0-beta', '26.3.0.1-beta', '26.4.0.0-alpha.1+pre-1', '0.25w14craftmine.3-beta']) {
      expect(neoForgeMinecraftVersion(version)).toBeNull();
    }
  });

  it('groups Forge versions by Minecraft newest first and marks recommended', () => {
    const xml = `<metadata><versioning><versions>
      <version>1.21-51.0.33</version><version>1.20.1-47.3.0</version><version>1.20.1-47.4.20</version>
      <version>1.20.1-47.4.5</version><version>1.16.5-36.2.39</version><version>1.7.10-10.13.4.1614-1.7.10</version>
      <version>26.3-66.1.11</version></versions></versioning></metadata>`;
    const promos = { '1.20.1-recommended': '47.4.5', '1.20.1-latest': '47.4.20', '26.3-latest': '66.1.11' };
    const list = parseForgeVersions(xml, promos, ['26.3', '1.21.1', '1.21', '1.20.1', '1.16.5', '1.7.10']);
    expect(list.minecraft).toEqual(['26.3', '1.21', '1.20.1']);
    expect(list.loaderVersions['1.20.1']).toEqual({ versions: ['47.4.20', '47.4.5', '47.3.0'], recommended: '47.4.5' });
    expect(list.loaderVersions['26.3']).toEqual({ versions: ['66.1.11'], recommended: '66.1.11' });
    expect(list.loaderVersions['1.21'].versions).toEqual(['51.0.33']);
    expect(list.loaderVersions['1.16.5']).toBeUndefined();
  });

  it('groups NeoForge releases by Minecraft with the newest recommended', () => {
    const list = parseNeoForgeVersions(
      ['20.2.88', '21.1.76', '21.1.77', '21.1.0-beta', '26.3.0.118', '26.3.0.119', '26.3.0.1-beta'],
      ['26.3', '1.21.1', '1.20.2']
    );
    expect(list.minecraft).toEqual(['26.3', '1.21.1', '1.20.2']);
    expect(list.loaderVersions['1.21.1']).toEqual({ versions: ['21.1.77', '21.1.76'], recommended: '21.1.77' });
    expect(list.loaderVersions['26.3'].versions).toEqual(['26.3.0.119', '26.3.0.118']);
  });

  it('drops Minecraft versions that are not Mojang releases or are older than 1.17', () => {
    const list = parseNeoForgeVersions(['21.12.0', '21.1.77'], ['1.21.1']);
    expect(list.minecraft).toEqual(['1.21.1']);
    const fabric = parseFabricVersions([{ version: '1.16.5', stable: true }, { version: '26.4-rc-2', stable: false }], [{ version: '0.20.1', stable: true }], ['1.16.5']);
    expect(fabric.minecraft).toEqual([]);
  });

  it('lists stable Fabric games and recent release loaders, recommending the stable one', () => {
    const list = parseFabricVersions(
      [{ version: '26.3', stable: true }, { version: '26.4-rc-2', stable: false }, { version: '1.21.1', stable: true }],
      [{ version: '0.20.2-beta.1', stable: false }, { version: '0.20.1', stable: true }, { version: '0.20.0', stable: false }, { version: '0.14.0+build.1', stable: false }],
      ['26.3', '1.21.1']
    );
    expect(list.minecraft).toEqual(['26.3', '1.21.1']);
    expect(list.loaderVersions['1.21.1']).toEqual({ versions: ['0.20.1', '0.20.0'], recommended: '0.20.1' });
  });

  it('validate accepts listed versions and rejects unknown loaders, versions and bad names', async () => {
    const service = createLoaderVersionService({ fetchImpl: stubFetch(fabricRoutes) as unknown as typeof fetch });
    await expect(service.validate({ name: ' เทส ', loader: 'fabric', minecraftVersion: '1.21.1', loaderVersion: '0.20.1' }))
      .resolves.toEqual({ name: 'เทส', loader: 'fabric', minecraftVersion: '1.21.1', loaderVersion: '0.20.1' });
    for (const bad of [
      { name: 'x', loader: 'quilt', minecraftVersion: '1.21.1', loaderVersion: '0.20.1' },
      { name: 'x', loader: 'fabric', minecraftVersion: '1.16.5', loaderVersion: '0.20.1' },
      { name: 'x', loader: 'fabric', minecraftVersion: '1.21.1', loaderVersion: '0.18.0' },
      { name: '', loader: 'fabric', minecraftVersion: '1.21.1', loaderVersion: '0.20.1' },
      null
    ]) {
      await expect(service.validate(bad)).rejects.toThrow();
    }
  });

  it('caches each list for an hour', async () => {
    let now = 0;
    const fetchImpl = stubFetch(fabricRoutes);
    const service = createLoaderVersionService({ fetchImpl: fetchImpl as unknown as typeof fetch, now: () => now });
    await service.get('fabric');
    await service.get('fabric');
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    now = 60 * 60 * 1000 + 1;
    await service.get('fabric');
    expect(fetchImpl).toHaveBeenCalledTimes(6);
  });

  it('refuses an unknown loader without fetching', async () => {
    const fetchImpl = stubFetch(fabricRoutes);
    const service = createLoaderVersionService({ fetchImpl: fetchImpl as unknown as typeof fetch });
    await expect(service.get('quilt' as never)).rejects.toThrow('ไม่รู้จักตัวโหลดม็อดนี้');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('reports an offline error and retries on the next call', async () => {
    const fetchImpl = vi.fn(async () => { throw new TypeError('fetch failed'); });
    const service = createLoaderVersionService({ fetchImpl: fetchImpl as unknown as typeof fetch });
    await expect(service.get('neoforge')).rejects.toThrow(/fetch failed/);
    await expect(service.get('neoforge')).rejects.toThrow(/fetch failed/);
    expect(fetchImpl.mock.calls.length).toBeGreaterThanOrEqual(2);
  });
});

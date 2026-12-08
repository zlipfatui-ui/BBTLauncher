import type { CreateInstanceInput, InstanceLoader, LoaderVersionList } from '../../shared/types.js';
import { LOADER_VERSION_PATTERN, validateInstanceName } from './instances.js';

const urls = {
  mojang: 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json',
  forgeMaven: 'https://maven.minecraftforge.net/net/minecraftforge/forge/maven-metadata.xml',
  forgePromotions: 'https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json',
  neoForge: 'https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge',
  fabricGame: 'https://meta.fabricmc.net/v2/versions/game',
  fabricLoader: 'https://meta.fabricmc.net/v2/versions/loader'
};
const maxFabricLoaders = 20;
const loaders: readonly InstanceLoader[] = ['forge', 'neoforge', 'fabric'];

/** 1.17 and newer; older versions need Java 8, which the launcher does not install. */
export function isSupportedMinecraftVersion(id: string): boolean {
  const match = /^(\d+)\.(\d+)(?:\.(\d+))?$/.exec(id);
  if (!match) return false;
  return Number(match[1]) > 1 || Number(match[2]) >= 17;
}

/** NeoForge 21.1.77 is Minecraft 1.21.1; from 26.x NeoForge carries the Minecraft version itself (26.1.2.30). */
export function neoForgeMinecraftVersion(version: string): string | null {
  if (!/^\d+(\.\d+){2,3}$/.test(version)) return null;
  const [a, b, c] = version.split('.').map(Number);
  if (version.split('.').length === 3) return b === 0 ? `1.${a}` : `1.${a}.${b}`;
  return c === 0 ? `${a}.${b}` : `${a}.${b}.${c}`;
}

function compareVersionsDescending(left: string, right: string): number {
  const a = left.split('.').map(Number);
  const b = right.split('.').map(Number);
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const difference = (b[index] ?? 0) - (a[index] ?? 0);
    if (difference) return difference;
  }
  return 0;
}

function buildList(
  pairs: Array<[minecraft: string, loaderVersion: string]>,
  releases: string[],
  recommendedFor: (minecraft: string, versions: string[]) => string | undefined
): LoaderVersionList {
  const allowed = new Set(releases.filter(isSupportedMinecraftVersion));
  const grouped = new Map<string, Set<string>>();
  for (const [minecraft, loaderVersion] of pairs) {
    if (!allowed.has(minecraft) || !LOADER_VERSION_PATTERN.test(loaderVersion)) continue;
    grouped.set(minecraft, (grouped.get(minecraft) ?? new Set()).add(loaderVersion));
  }
  const minecraft = releases.filter((id) => grouped.has(id));
  const loaderVersions: LoaderVersionList['loaderVersions'] = {};
  for (const id of minecraft) {
    const versions = [...grouped.get(id)!].sort(compareVersionsDescending);
    const recommended = recommendedFor(id, versions);
    loaderVersions[id] = { versions, ...(recommended && versions.includes(recommended) ? { recommended } : {}) };
  }
  return { minecraft, loaderVersions };
}

export function parseForgeVersions(xml: string, promos: Record<string, string>, releases: string[]): LoaderVersionList {
  const pairs = [...xml.matchAll(/<version>([^<]+)<\/version>/g)]
    .map((match) => match[1].trim())
    .filter((entry) => entry.includes('-'))
    .map((entry): [string, string] => [entry.slice(0, entry.indexOf('-')), entry.slice(entry.indexOf('-') + 1)]);
  return buildList(pairs, releases, (minecraft) => promos[`${minecraft}-recommended`] ?? promos[`${minecraft}-latest`]);
}

export function parseNeoForgeVersions(versions: string[], releases: string[]): LoaderVersionList {
  const pairs = versions
    .map((version): [string | null, string] => [neoForgeMinecraftVersion(version), version])
    .filter((pair): pair is [string, string] => pair[0] !== null);
  return buildList(pairs, releases, (_minecraft, sorted) => sorted[0]);
}

export function parseFabricVersions(
  game: Array<{ version: string; stable: boolean }>,
  loaderList: Array<{ version: string; stable: boolean }>,
  releases: string[]
): LoaderVersionList {
  // Fabric flags only its current loader as stable; older plain x.y.z loaders are releases too (betas and +build are not).
  const releaseLoaders = loaderList.map((entry) => entry.version).filter((version) => LOADER_VERSION_PATTERN.test(version)).slice(0, maxFabricLoaders);
  const recommended = loaderList.find((entry) => entry.stable)?.version;
  const pairs = game
    .filter((entry) => entry.stable)
    .flatMap((entry) => releaseLoaders.map((loaderVersion): [string, string] => [entry.version, loaderVersion]));
  return buildList(pairs, releases, () => recommended);
}

export interface LoaderVersionService {
  get(loader: InstanceLoader): Promise<LoaderVersionList>;
  /** Returns the input with a trimmed name, or throws when anything is not in the lists. */
  validate(input: unknown): Promise<CreateInstanceInput>;
}

export function createLoaderVersionService(options: { fetchImpl?: typeof fetch; now?: () => number; ttlMs?: number } = {}): LoaderVersionService {
  const { fetchImpl = fetch, now = Date.now, ttlMs = 60 * 60 * 1000 } = options;
  const cache = new Map<string, { at: number; value: Promise<unknown> }>();

  function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
    const entry = cache.get(key);
    if (entry && now() - entry.at < ttlMs) return entry.value as Promise<T>;
    const value = load();
    cache.set(key, { at: now(), value });
    // A failed load (offline) must not stick for an hour.
    value.catch(() => { if (cache.get(key)?.value === value) cache.delete(key); });
    return value;
  }

  async function fetchText(url: string): Promise<string> {
    const response = await fetchImpl(url);
    if (!response.ok) throw new Error(`HTTP ${response.status} from ${new URL(url).host}`);
    return response.text();
  }

  const fetchJson = async <T>(url: string): Promise<T> => JSON.parse(await fetchText(url)) as T;

  const releases = () => cached('mojang', async () => {
    const manifest = await fetchJson<{ versions: Array<{ id: string; type: string }> }>(urls.mojang);
    return manifest.versions.filter((version) => version.type === 'release').map((version) => version.id);
  });

  function get(loader: InstanceLoader): Promise<LoaderVersionList> {
    if (!loaders.includes(loader)) return Promise.reject(new Error('ไม่รู้จักตัวโหลดม็อดนี้'));
    return cached(loader, async () => {
      if (loader === 'forge') {
        const [xml, promotions, ids] = await Promise.all([
          fetchText(urls.forgeMaven),
          fetchJson<{ promos: Record<string, string> }>(urls.forgePromotions),
          releases()
        ]);
        return parseForgeVersions(xml, promotions.promos ?? {}, ids);
      }
      if (loader === 'neoforge') {
        const [listing, ids] = await Promise.all([fetchJson<{ versions: string[] }>(urls.neoForge), releases()]);
        return parseNeoForgeVersions(listing.versions ?? [], ids);
      }
      const [game, loaderList, ids] = await Promise.all([
        fetchJson<Array<{ version: string; stable: boolean }>>(urls.fabricGame),
        fetchJson<Array<{ version: string; stable: boolean }>>(urls.fabricLoader),
        releases()
      ]);
      return parseFabricVersions(game, loaderList, ids);
    });
  }

  async function validate(input: unknown): Promise<CreateInstanceInput> {
    if (typeof input !== 'object' || input === null) throw new Error('Invalid instance.');
    const { name, loader, minecraftVersion, loaderVersion } = input as Record<string, unknown>;
    if (!loaders.includes(loader as InstanceLoader)) throw new Error('ไม่รู้จักตัวโหลดม็อดนี้');
    const cleanName = validateInstanceName(name);
    const list = await get(loader as InstanceLoader);
    const versions = typeof minecraftVersion === 'string' ? list.loaderVersions[minecraftVersion]?.versions : undefined;
    if (typeof loaderVersion !== 'string' || !versions?.includes(loaderVersion)) throw new Error('เวอร์ชันนี้ไม่มีในรายการ');
    return { name: cleanName, loader: loader as InstanceLoader, minecraftVersion: minecraftVersion as string, loaderVersion };
  }

  return { get, validate };
}

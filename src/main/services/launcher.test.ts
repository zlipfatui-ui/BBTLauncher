import { afterEach, describe, expect, it, vi } from 'vitest';
import { readSystemMemoryInfo } from './system-memory.js';
vi.mock('./system-memory.js', () => ({ readSystemMemoryInfo: vi.fn(() => ({ totalMb: 32768, maxMb: 32768 })) }));
afterEach(() => vi.mocked(readSystemMemoryInfo).mockReset().mockReturnValue({ totalMb: 32768, maxMb: 32768 }));
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { createXmclLauncherFromModules, launchInstance, launchProject, loaderVersionId } from './launcher';
import { createInstance } from './instances';
import type { LauncherManifest, LauncherSettings, SafeMinecraftProfile } from '../../shared/types';

const manifest: LauncherManifest = {
  schemaVersion: 1,
  generatedAt: '2026-07-05T00:00:00.000Z',
  projects: [
    {
      id: 'northvale',
      title: 'Northvale',
      statusText: 'UP TO DATE',
      minecraft: {
        version: '1.20.1',
        loader: 'forge',
        loaderVersion: '47.4.20',
        javaMajor: 17
      },
      artwork: {
        cover: '/assets/images/logos/ss0-cover.jpg',
        gallery: []
      },
      files: []
    }
  ]
};

const sainamManifest: LauncherManifest = {
  ...manifest,
  projects: [
    {
      ...manifest.projects[0],
      id: 'sainam',
      title: 'SaiNam',
      minecraft: {
        ...manifest.projects[0].minecraft,
        loaderVersion: '47.4.20'
      }
    }
  ]
};

const settings: LauncherSettings = {
  appDirectory: 'C:/Users/zLip/AppData/Roaming/.beforebedtime-launcher',
  width: 1280,
  height: 720,
  fullscreen: false,
  memoryMb: 8192,
  selectedProject: 'sainam',
  starMotion: true
};

const profile: SafeMinecraftProfile = {
  id: '898da750881840f09da4ea6822260b30',
  name: 'Zlevyn',
  avatarInitial: 'Z',
  provider: 'microsoft'
};

describe('launch service', () => {
  it('launches SaiNam with Minecraft 1.20.1, Forge 47.4.20, Java 17, and memory setting', async () => {
    const ensureInstalled = vi.fn(async (options) => {
      options.onProgress?.({ phase: 'INSTALLING_MINECRAFT', message: 'Installing Minecraft 1.20.1' });
      return { javaPath: 'managed-java/bin/java.exe' };
    });
    const launchMinecraft = vi.fn(async () => ({ pid: 1234 }));
    const resolveManagedJava = vi.fn(async () => 'managed-java/bin/java.exe');
    const progress = vi.fn();

    await launchProject({
      rootDir: 'C:/Users/zLip/AppData/Roaming/.beforebedtime-launcher',
      projectId: 'sainam',
      manifest: sainamManifest,
      settings,
      profile,
      minecraftAccessToken: 'minecraft-token',
      launcher: { ensureInstalled, launchMinecraft },
      resolveManagedJava,
      onProgress: progress
    });

    expect(ensureInstalled).toHaveBeenCalledWith({
      rootDir: settings.appDirectory,
      projectId: 'sainam',
      minecraftVersion: '1.20.1',
      loader: 'forge',
      loaderVersion: '47.4.20',
      javaMajor: 17,
      javaPath: 'managed-java/bin/java.exe',
      onProgress: progress
    });
    expect(launchMinecraft).toHaveBeenCalledWith(
      expect.objectContaining({
        rootDir: settings.appDirectory,
        projectId: 'sainam',
        minecraftVersion: '1.20.1',
        loaderVersion: '47.4.20',
        javaMajor: 17,
        memoryMb: 8192,
        width: 1280,
        height: 720,
        fullscreen: false,
        profile
      })
    );
    expect(resolveManagedJava).toHaveBeenCalledOnce();
    expect(progress.mock.calls.map(([event]) => event.phase)).toEqual([
      'CHECKING_RUNTIME',
      'INSTALLING_MINECRAFT',
      'LAUNCHING'
    ]);
  });

  it('caps Java memory at the latest installed RAM value and preserves a valid legacy allocation', async () => {
    vi.mocked(readSystemMemoryInfo).mockReturnValue({ totalMb: 8091, maxMb: 8064 });
    const values: number[] = [];
    const launcher = { ensureInstalled: async () => ({}), launchMinecraft: async (options: { memoryMb: number }) => { values.push(options.memoryMb); return {}; } };
    for (const memoryMb of [65536, 1537]) {
      await launchProject({ rootDir: settings.appDirectory, projectId: 'sainam', manifest: sainamManifest,
        settings: { ...settings, memoryMb }, profile, minecraftAccessToken: 'token', launcher,
        resolveManagedJava: async () => 'java.exe' });
    }
    expect(values).toEqual([8064, 1537]);
  });

  it('blocks launch when RAM cannot be read, before installing Java or Minecraft', async () => {
    vi.mocked(readSystemMemoryInfo).mockImplementation(() => { throw Object.assign(new Error('memory unavailable'), { code: 'SYSTEM_MEMORY_UNAVAILABLE' }); });
    const installed: string[] = [];
    await expect(launchProject({ rootDir: settings.appDirectory, projectId: 'sainam', manifest: sainamManifest, settings, profile,
      launcher: { ensureInstalled: async () => { installed.push('minecraft'); return {}; }, launchMinecraft: async () => ({}) },
      resolveManagedJava: async () => { installed.push('java'); return 'java.exe'; }
    })).rejects.toMatchObject({ code: 'SYSTEM_MEMORY_UNAVAILABLE' });
    expect(installed).toEqual([]);
  });

  it('rejects Northvale at the launcher boundary', async () => {
    await expect(launchProject({ rootDir: settings.appDirectory, projectId: 'northvale', manifest, settings, profile,
      launcher: { ensureInstalled: async () => { throw new Error('must not install'); }, launchMinecraft: async () => ({}) },
      resolveManagedJava: async () => { throw new Error('must not install'); }
    })).rejects.toMatchObject({ code: 'PROJECT_LOCKED' });
  });

  it('launches SaiNam with Minecraft 1.20.1, Forge 47.4.20, and Java 17', async () => {
    const ensureInstalled = vi.fn(async () => ({ javaPath: 'managed-java/bin/java.exe' }));
    const launchMinecraft = vi.fn(async () => ({ pid: 4321 }));

    await launchProject({
      rootDir: settings.appDirectory,
      projectId: 'sainam',
      manifest: sainamManifest,
      settings,
      profile,
      launcher: { ensureInstalled, launchMinecraft },
      resolveManagedJava: async () => 'managed-java/bin/java.exe'
    });

    const runtime = {
      projectId: 'sainam',
      minecraftVersion: '1.20.1',
      loaderVersion: '47.4.20',
      javaMajor: 17
    };
    expect(ensureInstalled).toHaveBeenCalledWith(expect.objectContaining(runtime));
    expect(launchMinecraft).toHaveBeenCalledWith(expect.objectContaining(runtime));
  });

  it('skips Minecraft and Forge installers when the cached runtime is complete', async () => {
    const rootDir = mkdtempSync(join(tmpdir(), 'bbt-launch-cache-'));
    const minecraft = join(rootDir, 'minecraft');
    await mkdir(join(minecraft, 'versions', '1.20.1'), { recursive: true });
    await writeFile(join(minecraft, 'versions', '1.20.1', '1.20.1.json'), '{}');
    await writeFile(join(minecraft, 'versions', '1.20.1', '1.20.1.jar'), 'jar');
    await mkdir(join(minecraft, 'versions', '1.20.1-forge-47.4.20'), { recursive: true });
    await writeFile(join(minecraft, 'versions', '1.20.1-forge-47.4.20', '1.20.1-forge-47.4.20.json'), JSON.stringify({ libraries: [] }));
    await mkdir(join(minecraft, 'libraries', 'net/minecraftforge/forge/1.20.1-47.4.20'), { recursive: true });
    await writeFile(join(minecraft, 'libraries', 'net/minecraftforge/forge/1.20.1-47.4.20/forge-1.20.1-47.4.20-client.jar'), 'forge');

    const progress = vi.fn();
    const install = vi.fn();
    const installForge = vi.fn();
    const installDependencies = vi.fn();
    const launcher = createXmclLauncherFromModules({
      installer: {
        Installer: {
          getVersionList: vi.fn(),
          install,
          installDependencies
        },
        ForgeInstaller: {
          install: installForge
        }
      },
      core: {
        Version: { parse: vi.fn() },
        launch: vi.fn()
      },
      resolveJavaExecutable: async () => 'C:/Java/17/bin/java.exe'
    });

    await expect(
      launcher.ensureInstalled({
        rootDir,
        projectId: 'northvale',
        minecraftVersion: '1.20.1',
        loader: 'forge',
        loaderVersion: '47.4.20',
        javaMajor: 17,
        javaPath: 'C:/Java/17/bin/java.exe',
        onProgress: progress
      })
    ).resolves.toEqual({ javaPath: 'C:/Java/17/bin/java.exe' });

    expect(install).not.toHaveBeenCalled();
    expect(installForge).not.toHaveBeenCalled();
    expect(installDependencies).not.toHaveBeenCalled();
    expect(progress.mock.calls.map(([event]) => event.phase)).not.toContain('INSTALLING_FORGE');
  });

  it('installs vanilla, Forge, dependencies, and launches through XMCL modules', async () => {
    const rootDir = mkdtempSync(join(tmpdir(), 'bbt-install-'));
    const resolvedVersion = { id: '1.20.1-forge-47.4.20', minecraftDirectory: 'mc', libraries: [] };
    const install = vi.fn(async () => resolvedVersion);
    const installForge = vi.fn(async () => '1.20.1-forge-47.4.20');
    const installDependencies = vi.fn(async () => resolvedVersion);
    const parse = vi.fn(async () => resolvedVersion);
    const launch = vi.fn(async () => ({ pid: 2233 }));

    const launcher = createXmclLauncherFromModules({
      installer: {
        Installer: {
          getVersionList: vi.fn(async () => ({
            versions: [{ id: '1.20.1', url: 'https://example.test/1.20.1.json' }]
          })),
          install,
          installDependencies
        },
        ForgeInstaller: {
          install: installForge
        }
      },
      core: {
        Version: { parse },
        launch
      },
      resolveJavaExecutable: async () => 'C:/Java/17/bin/java.exe'
    });

    const installResult = await launcher.ensureInstalled({
      rootDir,
      projectId: 'northvale',
      minecraftVersion: '1.20.1',
      loader: 'forge',
      loaderVersion: '47.4.20',
      javaMajor: 17,
      javaPath: 'C:/Java/17/bin/java.exe'
    });
    expect(installResult.javaPath).toBe('C:/Java/17/bin/java.exe');
    const launchResult = await launcher.launchMinecraft({
      rootDir,
      projectId: 'northvale',
      projectDir: `${rootDir}/projects/northvale`,
      minecraftVersion: '1.20.1',
      loader: 'forge',
      loaderVersion: '47.4.20',
      javaMajor: 17,
      memoryMb: 8192,
      width: 1280,
      height: 720,
      fullscreen: false,
      profile,
      minecraftAccessToken: 'minecraft-token',
      javaPath: installResult.javaPath!
    });

    expect(install).toHaveBeenCalledWith('client', { id: '1.20.1', url: 'https://example.test/1.20.1.json' }, expect.stringContaining('minecraft'));
    expect(installForge).toHaveBeenCalledWith(
      { version: '47.4.20', mcversion: '1.20.1' },
      expect.stringContaining('minecraft'),
      { java: 'C:/Java/17/bin/java.exe' }
    );
    expect(parse).toHaveBeenCalledWith(expect.stringContaining('minecraft'), '1.20.1-forge-47.4.20');
    expect(installDependencies).toHaveBeenCalledWith(resolvedVersion);
    expect(launch).toHaveBeenCalledWith(
      expect.objectContaining({
        gamePath: `${rootDir}/projects/northvale`,
        resourcePath: expect.stringContaining('minecraft'),
        javaPath: 'C:/Java/17/bin/java.exe',
        version: '1.20.1-forge-47.4.20',
        gameProfile: {
          name: 'Zlevyn',
          id: profile.id
        },
        userType: 'msa',
        minMemory: 8192,
        maxMemory: 8192
      })
    );
    expect(launchResult).toEqual({ pid: 2233 });
  });

  it('redirects Minecraft stdio to a file handle so console output cannot block startup', async () => {
    const release = vi.fn();
    const launch = vi.fn(async () => ({ pid: 2233 }));
    const launcher = createXmclLauncherFromModules({
      installer: {
        Installer: {
          getVersionList: vi.fn(),
          install: vi.fn(),
          installDependencies: vi.fn()
        },
        ForgeInstaller: {
          install: vi.fn()
        }
      },
      core: {
        Version: { parse: vi.fn() },
        launch
      },
      resolveJavaExecutable: async () => 'C:/Java/17/bin/java.exe',
      openJvmOutput: () => ({ stdio: ['ignore', 7, 7], release })
    });

    await launcher.launchMinecraft({
      rootDir: settings.appDirectory,
      projectId: 'northvale',
      projectDir: `${settings.appDirectory}/projects/northvale`,
      minecraftVersion: '1.20.1',
      loader: 'forge',
      loaderVersion: '47.4.20',
      javaMajor: 17,
      memoryMb: 8192,
      width: 1280,
      height: 720,
      fullscreen: false,
      profile,
      minecraftAccessToken: 'minecraft-token',
      javaPath: 'C:/Java/17/bin/java.exe'
    });

    expect(launch).toHaveBeenCalledWith(
      expect.objectContaining({
        extraExecOption: expect.objectContaining({
          detached: true,
          stdio: ['ignore', 7, 7]
        })
      })
    );
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('reports granular Minecraft, Forge, and dependency install phases', async () => {
    const rootDir = mkdtempSync(join(tmpdir(), 'bbt-install-phases-'));
    const resolvedVersion = { id: '1.20.1-forge-47.4.20', minecraftDirectory: 'mc', libraries: [] };
    const progress = vi.fn();
    const launcher = createXmclLauncherFromModules({
      installer: {
        Installer: {
          getVersionList: vi.fn(async () => ({
            versions: [{ id: '1.20.1', url: 'https://example.test/1.20.1.json' }]
          })),
          install: vi.fn(async () => resolvedVersion),
          installDependencies: vi.fn(async () => resolvedVersion)
        },
        ForgeInstaller: {
          install: vi.fn(async () => '1.20.1-forge-47.4.20')
        }
      },
      core: {
        Version: { parse: vi.fn(async () => resolvedVersion) },
        launch: vi.fn()
      },
      resolveJavaExecutable: async () => 'C:/Java/17/bin/java.exe'
    });

    await launcher.ensureInstalled({
      rootDir,
      projectId: 'northvale',
      minecraftVersion: '1.20.1',
      loader: 'forge',
      loaderVersion: '47.4.20',
      javaMajor: 17,
      javaPath: 'C:/Java/17/bin/java.exe',
      onProgress: progress
    });

    expect(progress.mock.calls.map(([event]) => event.phase)).toEqual([
      'INSTALLING_MINECRAFT',
      'INSTALLING_FORGE',
      'DOWNLOADING_LIBRARIES'
    ]);
  });

  it('falls back to the official Forge installer jar when XMCL cannot read the Forge jar entry', async () => {
    const rootDir = mkdtempSync(join(tmpdir(), 'bbt-forge-fallback-'));
    const resolvedVersion = { id: '1.20.1-forge-47.4.20', minecraftDirectory: 'mc', libraries: [] };
    const runForgeInstallerJar = vi.fn(async () => '1.20.1-forge-47.4.20');
    const launcher = createXmclLauncherFromModules({
      installer: {
        Installer: {
          getVersionList: vi.fn(async () => ({
            versions: [{ id: '1.20.1', url: 'https://example.test/1.20.1.json' }]
          })),
          install: vi.fn(async () => resolvedVersion),
          installDependencies: vi.fn(async () => resolvedVersion)
        },
        ForgeInstaller: {
          install: vi.fn(async () => {
            throw new Error('Missing forge jar entry');
          })
        }
      },
      core: {
        Version: { parse: vi.fn(async () => resolvedVersion) },
        launch: vi.fn()
      },
      resolveJavaExecutable: async () => 'C:/Java/17/bin/java.exe',
      runForgeInstallerJar
    });

    await expect(
      launcher.ensureInstalled({
        rootDir,
        projectId: 'northvale',
        minecraftVersion: '1.20.1',
        loader: 'forge',
        loaderVersion: '47.4.20',
        javaMajor: 17,
        javaPath: 'C:/Java/17/bin/java.exe'
      })
    ).resolves.toEqual({ javaPath: 'C:/Java/17/bin/java.exe' });

    expect(runForgeInstallerJar).toHaveBeenCalledWith({
      minecraftLocation: expect.stringContaining('minecraft'),
      minecraftVersion: '1.20.1',
      loaderVersion: '47.4.20',
      javaPath: 'C:/Java/17/bin/java.exe'
    });
  });

  it('times out stalled install steps instead of leaving the launcher busy forever', async () => {
    const rootDir = mkdtempSync(join(tmpdir(), 'bbt-install-timeout-'));
    const resolvedVersion = { id: '1.20.1', minecraftDirectory: 'mc', libraries: [] };
    const launcher = createXmclLauncherFromModules({
      installer: {
        Installer: {
          getVersionList: vi.fn(async () => ({
            versions: [{ id: '1.20.1', url: 'https://example.test/1.20.1.json' }]
          })),
          install: vi.fn(async () => resolvedVersion),
          installDependencies: vi.fn()
        },
        ForgeInstaller: {
          install: vi.fn(() => new Promise<string>(() => undefined))
        }
      },
      core: {
        Version: { parse: vi.fn() },
        launch: vi.fn()
      },
      resolveJavaExecutable: async () => 'C:/Java/17/bin/java.exe'
    });

    await expect(
      Promise.race([
        launcher.ensureInstalled({
          rootDir,
          projectId: 'northvale',
          minecraftVersion: '1.20.1',
          loader: 'forge',
          loaderVersion: '47.4.20',
          javaMajor: 17,
          javaPath: 'C:/Java/17/bin/java.exe',
          installStepTimeoutMs: 1
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('install did not time out')), 30))
      ])
    ).rejects.toThrow('Forge install timed out');
  });

  it('refuses to launch XMCL without a Minecraft access token', async () => {
    const launch = vi.fn(async () => ({ pid: 2233 }));
    const launcher = createXmclLauncherFromModules({
      installer: {
        Installer: {
          getVersionList: vi.fn(),
          install: vi.fn(),
          installDependencies: vi.fn()
        },
        ForgeInstaller: { install: vi.fn() }
      },
      core: {
        Version: { parse: vi.fn() },
        launch
      }
    });

    await expect(
      launcher.launchMinecraft({
        rootDir: settings.appDirectory,
        projectId: 'northvale',
        projectDir: `${settings.appDirectory}/projects/northvale`,
        minecraftVersion: '1.20.1',
        loader: 'forge',
        loaderVersion: '47.4.20',
        javaMajor: 17,
        memoryMb: 8192,
        width: 1280,
        height: 720,
        fullscreen: false,
        profile,
        javaPath: 'C:/Java/17/bin/java.exe'
      })
    ).rejects.toMatchObject({ code: 'AUTH_REQUIRED' });
    expect(launch).not.toHaveBeenCalled();
  });
});

describe('instance loaders', () => {
  function xmclModules(overrides: Record<string, unknown> = {}) {
    const resolved = { id: 'resolved', libraries: [] };
    const spies = {
      getVersionList: vi.fn(async () => ({ versions: [{ id: '1.21.1', url: 'https://example.test/1.21.1.json' }] })),
      install: vi.fn(async () => resolved),
      installDependencies: vi.fn(async () => resolved),
      installForge: vi.fn(async () => 'forge'),
      parse: vi.fn(async () => resolved),
      launch: vi.fn(async () => ({ pid: 4321 }))
    };
    const launcher = createXmclLauncherFromModules({
      installer: {
        Installer: { getVersionList: spies.getVersionList, install: spies.install, installDependencies: spies.installDependencies },
        ForgeInstaller: { install: spies.installForge }
      },
      core: { Version: { parse: spies.parse }, launch: spies.launch },
      resolveJavaExecutable: async () => 'C:/Java/21/bin/java.exe',
      ...overrides
    });
    return { launcher, spies };
  }

  const base = { projectId: 'i_k3v9q2m7xa', minecraftVersion: '1.21.1', javaMajor: 21, javaPath: 'C:/Java/21/bin/java.exe' };
  const neoForgeJar = 'https://maven.neoforged.net/releases/net/neoforged/neoforge/21.1.77/neoforge-21.1.77-installer.jar';

  it('names loader versions', () => {
    expect(loaderVersionId('forge', '1.20.1', '47.4.20')).toBe('1.20.1-forge-47.4.20');
    expect(loaderVersionId('neoforge', '1.21.1', '21.1.77')).toBe('neoforge-21.1.77');
    expect(loaderVersionId('fabric', '1.21.1', '0.16.9')).toBe('fabric-loader-0.16.9-1.21.1');
  });

  it('installs Fabric by writing its profile json, then libraries', async () => {
    const rootDir = mkdtempSync(join(tmpdir(), 'bbt-fabric-'));
    const fetchImpl = vi.fn(async (url: string | URL) => String(url) === 'https://meta.fabricmc.net/v2/versions/loader/1.21.1/0.16.9/profile/json'
      ? new Response(JSON.stringify({ id: 'other', inheritsFrom: '1.21.1', mainClass: 'net.fabricmc.loader.impl.launch.knot.KnotClient', libraries: [] }))
      : new Response('missing', { status: 404 }));
    const { launcher, spies } = xmclModules({ fetchImpl });
    await launcher.ensureInstalled({ ...base, rootDir, loader: 'fabric', loaderVersion: '0.16.9' });
    const versionId = 'fabric-loader-0.16.9-1.21.1';
    const written = JSON.parse(readFileSync(join(rootDir, 'minecraft', 'versions', versionId, `${versionId}.json`), 'utf8'));
    expect(written.id).toBe(versionId);
    expect(spies.install).toHaveBeenCalledOnce();
    expect(spies.parse).toHaveBeenCalledWith(join(rootDir, 'minecraft'), versionId);
    expect(spies.installDependencies).toHaveBeenCalledOnce();
    expect(spies.installForge).not.toHaveBeenCalled();
    expect(existsSync(join(rootDir, 'minecraft', '.bbt-runtime', `i_k3v9q2m7xa-${versionId}.json`))).toBe(true);
  });

  it('installs NeoForge from a checksum-verified installer jar', async () => {
    const rootDir = mkdtempSync(join(tmpdir(), 'bbt-neoforge-'));
    const jar = Buffer.from('neoforge-installer');
    const fetchImpl = vi.fn(async (url: string | URL) => {
      if (String(url) === `${neoForgeJar}.sha1`) return new Response(createHash('sha1').update(jar).digest('hex'));
      if (String(url) === neoForgeJar) return new Response(jar);
      return new Response('missing', { status: 404 });
    });
    const runNeoForgeInstaller = vi.fn(async ({ installerJar, minecraftLocation }: { installerJar: string; minecraftLocation: string }) => {
      expect(readFileSync(installerJar, 'utf8')).toBe('neoforge-installer');
      expect(existsSync(join(minecraftLocation, 'launcher_profiles.json'))).toBe(true);
    });
    const progress = vi.fn();
    const { launcher, spies } = xmclModules({ fetchImpl, runNeoForgeInstaller });
    await launcher.ensureInstalled({ ...base, rootDir, loader: 'neoforge', loaderVersion: '21.1.77', onProgress: progress });
    expect(runNeoForgeInstaller).toHaveBeenCalledWith(expect.objectContaining({ minecraftLocation: join(rootDir, 'minecraft'), javaPath: base.javaPath }));
    expect(spies.parse).toHaveBeenCalledWith(join(rootDir, 'minecraft'), 'neoforge-21.1.77');
    expect(spies.installDependencies).toHaveBeenCalledOnce();
    expect(progress).toHaveBeenCalledWith(expect.objectContaining({ message: 'Installing NeoForge 21.1.77' }));
  });

  it('refuses a NeoForge installer whose sha1 does not match', async () => {
    const rootDir = mkdtempSync(join(tmpdir(), 'bbt-neoforge-bad-'));
    const fetchImpl = vi.fn(async (url: string | URL) => String(url).endsWith('.sha1')
      ? new Response('0'.repeat(40))
      : new Response(Buffer.from('tampered')));
    const runNeoForgeInstaller = vi.fn();
    const { launcher } = xmclModules({ fetchImpl, runNeoForgeInstaller });
    await expect(launcher.ensureInstalled({ ...base, rootDir, loader: 'neoforge', loaderVersion: '21.1.77' })).rejects.toThrow(/checksum/i);
    expect(runNeoForgeInstaller).not.toHaveBeenCalled();
    const installers = join(rootDir, 'minecraft', '.bbt-installers');
    expect(existsSync(installers) ? readdirSync(installers) : []).toEqual([]);
  });

  async function writeInstalledRuntime(rootDir: string, versionId: string) {
    const minecraft = join(rootDir, 'minecraft');
    await mkdir(join(minecraft, 'versions', '1.21.1'), { recursive: true });
    await writeFile(join(minecraft, 'versions', '1.21.1', '1.21.1.json'), JSON.stringify({ javaVersion: { majorVersion: 21 } }));
    await writeFile(join(minecraft, 'versions', '1.21.1', '1.21.1.jar'), 'jar');
    await mkdir(join(minecraft, 'versions', versionId), { recursive: true });
    await writeFile(join(minecraft, 'versions', versionId, `${versionId}.json`), JSON.stringify({ libraries: [] }));
    await mkdir(join(minecraft, '.bbt-runtime'), { recursive: true });
    await writeFile(join(minecraft, '.bbt-runtime', `${base.projectId}-${versionId}.json`), '{}');
  }

  it('skips installs when the instance marker and files are present', async () => {
    const rootDir = mkdtempSync(join(tmpdir(), 'bbt-loader-cached-'));
    await writeInstalledRuntime(rootDir, 'neoforge-21.1.77');
    const fetchImpl = vi.fn();
    const { launcher, spies } = xmclModules({ fetchImpl });
    await launcher.ensureInstalled({ ...base, rootDir, loader: 'neoforge', loaderVersion: '21.1.77' });
    expect(spies.getVersionList).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('launches with the loader version id and the instance folder as game path', async () => {
    const { launcher, spies } = xmclModules();
    await launcher.launchMinecraft({
      ...base,
      rootDir: 'C:/games',
      loader: 'neoforge',
      loaderVersion: '21.1.77',
      projectDir: 'C:/games/instances/i_k3v9q2m7xa',
      memoryMb: 4096,
      width: 1280,
      height: 720,
      fullscreen: false,
      profile,
      minecraftAccessToken: 'minecraft-token'
    });
    expect(spies.launch).toHaveBeenCalledWith(expect.objectContaining({ version: 'neoforge-21.1.77', gamePath: 'C:/games/instances/i_k3v9q2m7xa' }));
  });

  it('launchInstance picks Java from the Minecraft version json', async () => {
    const rootDir = mkdtempSync(join(tmpdir(), 'bbt-instance-launch-'));
    const instance = await createInstance(rootDir, { name: 'เทส', loader: 'fabric', minecraftVersion: '1.21.1', loaderVersion: '0.16.9' });
    const ensureInstalled = vi.fn(async () => ({ javaPath: 'C:/Java/21/bin/java.exe' }));
    const launchMinecraft = vi.fn(async () => ({ pid: 99 }));
    const resolveManagedJava = vi.fn(async () => 'C:/Java/21/bin/java.exe');
    const result = await launchInstance({
      rootDir,
      instanceId: instance.id,
      settings,
      profile,
      minecraftAccessToken: 'minecraft-token',
      launcher: { ensureInstalled, launchMinecraft },
      resolveManagedJava,
      readJavaMajor: async () => 21
    });
    expect(result).toEqual({ pid: 99 });
    expect(resolveManagedJava).toHaveBeenCalledWith(expect.objectContaining({ rootDir, major: 21 }));
    expect(ensureInstalled).toHaveBeenCalledWith(expect.objectContaining({ projectId: instance.id, loader: 'fabric', loaderVersion: '0.16.9', javaPath: 'C:/Java/21/bin/java.exe' }));
    expect(launchMinecraft).toHaveBeenCalledWith(expect.objectContaining({ projectDir: join(rootDir, 'instances', instance.id), javaMajor: 21 }));
  });

  it('launchInstance makes no network call when the runtime is complete', async () => {
    const rootDir = mkdtempSync(join(tmpdir(), 'bbt-instance-offline-'));
    const instance = await createInstance(rootDir, { name: 'offline', loader: 'neoforge', minecraftVersion: '1.21.1', loaderVersion: '21.1.77' });
    await writeInstalledRuntime(rootDir, 'neoforge-21.1.77');
    await writeFile(join(rootDir, 'minecraft', '.bbt-runtime', `${instance.id}-neoforge-21.1.77.json`), '{}');
    const fetchImpl = vi.fn();
    const { launcher, spies } = xmclModules({ fetchImpl });
    const resolveManagedJava = vi.fn(async () => 'C:/Java/21/bin/java.exe');
    await launchInstance({ rootDir, instanceId: instance.id, settings, profile, minecraftAccessToken: 'minecraft-token', launcher, resolveManagedJava });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(spies.getVersionList).not.toHaveBeenCalled();
    expect(resolveManagedJava).toHaveBeenCalledWith(expect.objectContaining({ major: 21 }));
    expect(spies.launch).toHaveBeenCalledWith(expect.objectContaining({ version: 'neoforge-21.1.77' }));
  });
});

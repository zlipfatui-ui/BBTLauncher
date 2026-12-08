import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import type {
  InstanceLoader,
  LaunchProgress,
  LaunchResult,
  LauncherManifest,
  LauncherSettings,
  SafeMinecraftProfile
} from '../../shared/types.js';
import { AuthServiceError } from './auth.js';
import { ensureManagedJava, javaMajorForMinecraft, type ManagedJavaMajor } from './managed-java.js';
import { inspectLoaderRuntime, inspectMinecraftRuntime, writeRuntimeMarker } from './runtime-cache.js';
import { gameFolderFor, readInstance } from './instances.js';
import { clampMemoryMb } from '../../shared/memory.js';
import { readSystemMemoryInfo } from './system-memory.js';
import { assertProjectAvailable } from './project-availability.js';

const execFileAsync = promisify(execFile);

export interface LauncherDependency {
  ensureInstalled(options: EnsureInstallOptions): Promise<{ javaPath?: string }>;
  launchMinecraft(options: LaunchMinecraftOptions): Promise<LaunchResult>;
}

export interface EnsureInstallOptions {
  rootDir: string;
  projectId: string;
  minecraftVersion: string;
  loader: InstanceLoader;
  loaderVersion: string;
  javaMajor: number;
  javaPath: string;
  onProgress?: (progress: LaunchProgress) => void;
  installStepTimeoutMs?: number;
}

export const loaderNames: Record<InstanceLoader, string> = { forge: 'Forge', neoforge: 'NeoForge', fabric: 'Fabric' };
const mojangVersionManifestUrl = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';

/** The version json each loader installs under minecraft/versions/. */
export function loaderVersionId(loader: InstanceLoader, minecraftVersion: string, loaderVersion: string): string {
  if (loader === 'neoforge') return `neoforge-${loaderVersion}`;
  if (loader === 'fabric') return `fabric-loader-${loaderVersion}-${minecraftVersion}`;
  return `${minecraftVersion}-forge-${loaderVersion}`;
}

export interface LaunchMinecraftOptions extends EnsureInstallOptions {
  projectDir: string;
  width: number;
  height: number;
  fullscreen: boolean;
  memoryMb: number;
  profile: SafeMinecraftProfile;
  minecraftAccessToken?: string;
  javaPath: string;
}

export interface LaunchProjectOptions {
  rootDir: string;
  projectId: string;
  manifest: LauncherManifest;
  settings: LauncherSettings;
  profile: SafeMinecraftProfile;
  minecraftAccessToken?: string;
  launcher?: LauncherDependency;
  resolveManagedJava?: (options: {
    rootDir: string;
    onProgress?: (progress: LaunchProgress) => void;
  }) => Promise<string>;
  onProgress?: (progress: LaunchProgress) => void;
}

export async function launchProject({
  rootDir,
  projectId,
  manifest,
  settings,
  profile,
  minecraftAccessToken,
  launcher = createXmclLauncher(),
  resolveManagedJava = ({ rootDir: managedRoot, onProgress: managedProgress }) =>
    ensureManagedJava({ rootDir: managedRoot, onProgress: managedProgress }),
  onProgress
}: LaunchProjectOptions): Promise<LaunchResult> {
  assertProjectAvailable(projectId);
  readSystemMemoryInfo();
  const project = manifest.projects.find((entry) => entry.id === projectId);
  if (!project) throw new Error(`Project not found in launcher manifest: ${projectId}`);

  onProgress?.({
    phase: 'CHECKING_RUNTIME',
    message: 'Checking cached runtime'
  });
  const javaPath = await resolveManagedJava({ rootDir, onProgress });

  const install = await launcher.ensureInstalled({
    rootDir,
    projectId,
    minecraftVersion: project.minecraft.version,
    loader: project.minecraft.loader,
    loaderVersion: project.minecraft.loaderVersion,
    javaMajor: project.minecraft.javaMajor,
    javaPath,
    onProgress
  });

  onProgress?.({
    phase: 'LAUNCHING',
    message: 'Launching Minecraft'
  });
  return launcher.launchMinecraft({
    rootDir,
    projectId,
    projectDir: join(rootDir, 'projects', projectId),
    minecraftVersion: project.minecraft.version,
    loader: project.minecraft.loader,
    loaderVersion: project.minecraft.loaderVersion,
    javaMajor: project.minecraft.javaMajor,
    memoryMb: clampMemoryMb(settings.memoryMb, readSystemMemoryInfo(), settings.memoryMb),
    width: settings.width,
    height: settings.height,
    fullscreen: settings.fullscreen,
    profile,
    minecraftAccessToken,
    javaPath: install.javaPath || javaPath
  });
}

export interface LaunchInstanceOptions {
  rootDir: string;
  instanceId: string;
  settings: LauncherSettings;
  profile: SafeMinecraftProfile;
  minecraftAccessToken?: string;
  launcher?: LauncherDependency;
  resolveManagedJava?: (options: { rootDir: string; major: ManagedJavaMajor; onProgress?: (progress: LaunchProgress) => void }) => Promise<string>;
  /** Mojang's `javaVersion.majorVersion` for a Minecraft version. */
  readJavaMajor?: (rootDir: string, minecraftVersion: string) => Promise<unknown>;
  onProgress?: (progress: LaunchProgress) => void;
}

/** Reads the installed version json first, so an installed instance needs no network. */
export async function readMinecraftJavaMajor(rootDir: string, minecraftVersion: string, fetchImpl: typeof fetch = fetch): Promise<unknown> {
  try {
    const local = JSON.parse(await readFile(join(rootDir, 'minecraft', 'versions', minecraftVersion, `${minecraftVersion}.json`), 'utf8'));
    return local?.javaVersion?.majorVersion;
  } catch {
    // Not installed yet: ask Mojang.
  }
  const manifestResponse = await fetchImpl(mojangVersionManifestUrl);
  if (!manifestResponse.ok) throw new Error(`Minecraft version list failed with HTTP ${manifestResponse.status}.`);
  const manifest = await manifestResponse.json() as { versions?: Array<{ id: string; url: string }> };
  const entry = manifest.versions?.find((version) => version.id === minecraftVersion);
  if (!entry) throw new Error(`Minecraft ${minecraftVersion} was not found in the Mojang version manifest.`);
  const versionResponse = await fetchImpl(entry.url);
  if (!versionResponse.ok) throw new Error(`Minecraft ${minecraftVersion} metadata failed with HTTP ${versionResponse.status}.`);
  return ((await versionResponse.json()) as { javaVersion?: { majorVersion?: unknown } }).javaVersion?.majorVersion;
}

export async function launchInstance({
  rootDir,
  instanceId,
  settings,
  profile,
  minecraftAccessToken,
  launcher = createXmclLauncher(),
  resolveManagedJava = (options) => ensureManagedJava(options),
  readJavaMajor = (root, version) => readMinecraftJavaMajor(root, version),
  onProgress
}: LaunchInstanceOptions): Promise<LaunchResult> {
  readSystemMemoryInfo();
  const { minecraft } = await readInstance(rootDir, instanceId);
  onProgress?.({ phase: 'CHECKING_RUNTIME', message: 'Checking cached runtime' });
  const major = javaMajorForMinecraft(await readJavaMajor(rootDir, minecraft.version));
  const javaPath = await resolveManagedJava({ rootDir, major, onProgress });
  const install = await launcher.ensureInstalled({
    rootDir,
    projectId: instanceId,
    minecraftVersion: minecraft.version,
    loader: minecraft.loader,
    loaderVersion: minecraft.loaderVersion,
    javaMajor: major,
    javaPath,
    onProgress
  });

  onProgress?.({ phase: 'LAUNCHING', message: 'Launching Minecraft' });
  return launcher.launchMinecraft({
    rootDir,
    projectId: instanceId,
    projectDir: gameFolderFor(rootDir, instanceId),
    minecraftVersion: minecraft.version,
    loader: minecraft.loader,
    loaderVersion: minecraft.loaderVersion,
    javaMajor: major,
    memoryMb: clampMemoryMb(settings.memoryMb, readSystemMemoryInfo(), settings.memoryMb),
    width: settings.width,
    height: settings.height,
    fullscreen: settings.fullscreen,
    profile,
    minecraftAccessToken,
    javaPath: install.javaPath || javaPath
  });
}

export function createXmclLauncher(): LauncherDependency {
  return {
    async ensureInstalled(options) {
      const [installer, core] = await Promise.all([import('@xmcl/installer'), import('@xmcl/core')]);
      return createXmclLauncherFromModules({
        installer: installer as unknown as XmclModuleSet['installer'],
        core: core as unknown as XmclModuleSet['core']
      }).ensureInstalled(options);
    },
    async launchMinecraft(options) {
      const [installer, core] = await Promise.all([import('@xmcl/installer'), import('@xmcl/core')]);
      return createXmclLauncherFromModules({
        installer: installer as unknown as XmclModuleSet['installer'],
        core: core as unknown as XmclModuleSet['core'],
        openJvmOutput: openJvmLogFile
      }).launchMinecraft(options);
    }
  };
}

interface JvmOutput {
  stdio: 'ignore' | ['ignore', number, number];
  /** Called once the child has inherited the handle. */
  release(): void;
}

/** Keeps the JVM's console output, so a crash before Minecraft writes latest.log still leaves something to send. */
function openJvmLogFile(projectDir: string): JvmOutput {
  try {
    const logDir = join(projectDir, 'logs');
    mkdirSync(logDir, { recursive: true });
    const fd = openSync(join(logDir, 'launcher-jvm.log'), 'w');
    return { stdio: ['ignore', fd, fd], release: () => closeSync(fd) };
  } catch {
    return { stdio: 'ignore', release: () => undefined };
  }
}

interface XmclModuleSet {
  installer: {
    Installer: {
      getVersionList: () => Promise<{ versions: Array<{ id: string; url: string }> }>;
      install: (type: 'client', versionMeta: { id: string; url: string }, minecraftLocation: string) => Promise<unknown>;
      installDependencies: (resolvedVersion: unknown) => Promise<unknown>;
    };
    ForgeInstaller: {
      install: (
        version: { version: string; mcversion: string },
        minecraftLocation: string,
        options: { java: string }
      ) => Promise<string>;
    };
  };
  core: {
    Version: {
      parse: (minecraftLocation: string, version: string) => Promise<unknown>;
    };
    launch: (options: Record<string, unknown>) => Promise<{ pid?: number }>;
  };
  resolveJavaExecutable?: (javaMajor: number) => Promise<string>;
  /** Where Minecraft's console output goes. Default: discarded, so tests never touch a real folder. */
  openJvmOutput?: (projectDir: string) => JvmOutput;
  runForgeInstallerJar?: (options: {
    minecraftLocation: string;
    minecraftVersion: string;
    loaderVersion: string;
    javaPath: string;
  }) => Promise<string>;
  /** Downloads for NeoForge and Fabric. Default: global fetch. */
  fetchImpl?: typeof fetch;
  runNeoForgeInstaller?: (options: { minecraftLocation: string; installerJar: string; javaPath: string }) => Promise<void>;
}

const defaultInstallStepTimeoutMs = 10 * 60 * 1000;

async function withInstallTimeout<T>(work: Promise<T>, label: string, timeoutMs: number): Promise<T> {
  if (timeoutMs <= 0) return work;

  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<T>((_resolve, reject) => {
        timeout = setTimeout(() => reject(new Error(`${label} timed out after ${Math.round(timeoutMs / 1000)} seconds.`)), timeoutMs);
      })
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

function isMissingForgeJarEntry(error: unknown): boolean {
  return error instanceof Error && /missing forge jar entry/i.test(error.message);
}

async function ensureLauncherProfiles(minecraftLocation: string): Promise<void> {
  const launcherProfilesPath = join(minecraftLocation, 'launcher_profiles.json');
  if (existsSync(launcherProfilesPath)) return;

  await mkdir(minecraftLocation, { recursive: true });
  await writeFile(
    launcherProfilesPath,
    `${JSON.stringify({ profiles: {}, selectedProfile: '', clientToken: 'beforebedtime-launcher' }, null, 2)}\n`
  );
}

function appendLimitedOutput(current: string, next: Buffer): string {
  const combined = current + next.toString('utf8');
  return combined.length > 8000 ? combined.slice(combined.length - 8000) : combined;
}

/** Runs an installer jar; rejects with its last output when it exits non-zero. */
function spawnInstaller(javaPath: string, args: string[], label: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(javaPath, args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => {
      output = appendLimitedOutput(output, chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      output = appendLimitedOutput(output, chunk);
    });
    child.once('error', reject);
    child.once('exit', (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(`${label} exited with code ${code ?? 'unknown'}.${output ? `\n${output}` : ''}`));
    });
  });
}

/** Forge's installer spells the flag --installClient; NeoForge's fork may only know --install-client. */
async function runNeoForgeInstallerJar({ minecraftLocation, installerJar, javaPath }: { minecraftLocation: string; installerJar: string; javaPath: string }): Promise<void> {
  try {
    await spawnInstaller(javaPath, ['-jar', installerJar, '--installClient', minecraftLocation], 'NeoForge installer');
  } catch (error) {
    if (!/not a recognized option|UnrecognizedOption/i.test(error instanceof Error ? error.message : String(error))) throw error;
    await spawnInstaller(javaPath, ['-jar', installerJar, '--install-client', minecraftLocation], 'NeoForge installer');
  }
}

async function installNeoForge(options: {
  minecraftLocation: string;
  loaderVersion: string;
  javaPath: string;
  fetchImpl: typeof fetch;
  run: NonNullable<XmclModuleSet['runNeoForgeInstaller']>;
}): Promise<void> {
  const url = `https://maven.neoforged.net/releases/net/neoforged/neoforge/${options.loaderVersion}/neoforge-${options.loaderVersion}-installer.jar`;
  const checksumResponse = await options.fetchImpl(`${url}.sha1`);
  if (!checksumResponse.ok) throw new Error(`NeoForge checksum download failed with HTTP ${checksumResponse.status}.`);
  const expected = (await checksumResponse.text()).trim().slice(0, 40).toLowerCase();
  if (!/^[a-f0-9]{40}$/.test(expected)) throw new Error('NeoForge checksum response did not contain a SHA-1 hash.');
  const response = await options.fetchImpl(url);
  if (!response.ok) throw new Error(`NeoForge installer download failed with HTTP ${response.status}.`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (createHash('sha1').update(bytes).digest('hex') !== expected) {
    throw new Error('NeoForge installer checksum verification failed.');
  }

  const installerDir = join(options.minecraftLocation, '.bbt-installers');
  await mkdir(installerDir, { recursive: true });
  const installerJar = join(installerDir, `neoforge-${options.loaderVersion}-installer.jar`);
  await writeFile(installerJar, bytes);
  try {
    await ensureLauncherProfiles(options.minecraftLocation);
    await options.run({ minecraftLocation: options.minecraftLocation, installerJar, javaPath: options.javaPath });
  } finally {
    await rm(installerJar, { force: true });
  }
}

/** Fabric's own installer writes this profile json too; libraries then come through installDependencies. */
async function installFabricProfile(options: {
  minecraftLocation: string;
  minecraftVersion: string;
  loaderVersion: string;
  versionId: string;
  fetchImpl: typeof fetch;
}): Promise<void> {
  const url = `https://meta.fabricmc.net/v2/versions/loader/${encodeURIComponent(options.minecraftVersion)}/${encodeURIComponent(options.loaderVersion)}/profile/json`;
  const response = await options.fetchImpl(url);
  if (!response.ok) throw new Error(`Fabric profile download failed with HTTP ${response.status}.`);
  const profile = await response.json() as Record<string, unknown>;
  if (typeof profile !== 'object' || profile === null || profile.inheritsFrom !== options.minecraftVersion) {
    throw new Error('Fabric profile does not match this Minecraft version.');
  }
  const versionDir = join(options.minecraftLocation, 'versions', options.versionId);
  await mkdir(versionDir, { recursive: true });
  await writeFile(join(versionDir, `${options.versionId}.json`), JSON.stringify({ ...profile, id: options.versionId }, null, 2));
}

async function runForgeInstallerJar({
  minecraftLocation,
  minecraftVersion,
  loaderVersion,
  javaPath
}: {
  minecraftLocation: string;
  minecraftVersion: string;
  loaderVersion: string;
  javaPath: string;
}): Promise<string> {
  await ensureLauncherProfiles(minecraftLocation);

  const forgeVersion = `${minecraftVersion}-${loaderVersion}`;
  const installerJar = join(
    minecraftLocation,
    'libraries',
    'net',
    'minecraftforge',
    'forge',
    forgeVersion,
    `forge-${forgeVersion}-installer.jar`
  );

  if (!existsSync(installerJar)) {
    throw new Error(`Forge installer jar was not found at ${installerJar}.`);
  }

  await spawnInstaller(javaPath, ['-jar', installerJar, '--installClient', minecraftLocation], 'Forge installer');

  return `${minecraftVersion}-forge-${loaderVersion}`;
}

export function createXmclLauncherFromModules(modules: XmclModuleSet): LauncherDependency {
  const resolveJava = modules.resolveJavaExecutable || resolveJavaExecutable;
  const installForgeWithJar = modules.runForgeInstallerJar || runForgeInstallerJar;
  const fetchImpl = modules.fetchImpl || fetch;

  async function ensureLoaderInstalled(options: EnsureInstallOptions): Promise<{ javaPath?: string }> {
    const minecraftLocation = join(options.rootDir, 'minecraft');
    const javaPath = options.javaPath || (await resolveJava(options.javaMajor));
    const versionId = loaderVersionId(options.loader, options.minecraftVersion, options.loaderVersion);
    const marker = { rootDir: options.rootDir, projectId: options.projectId, minecraftVersion: options.minecraftVersion, loaderVersion: options.loaderVersion, javaPath, versionId };
    if ((await inspectLoaderRuntime(marker)).complete) return { javaPath };

    const versionList = await modules.installer.Installer.getVersionList();
    const vanillaVersion = versionList.versions.find((version) => version.id === options.minecraftVersion);
    if (!vanillaVersion) {
      throw new Error(`Minecraft ${options.minecraftVersion} was not found in the Mojang version manifest.`);
    }
    const timeoutMs = options.installStepTimeoutMs ?? defaultInstallStepTimeoutMs;
    options.onProgress?.({ phase: 'INSTALLING_MINECRAFT', message: `Installing Minecraft ${options.minecraftVersion}` });
    await withInstallTimeout(modules.installer.Installer.install('client', vanillaVersion, minecraftLocation), 'Minecraft install', timeoutMs);

    const loaderName = loaderNames[options.loader];
    options.onProgress?.({ phase: 'INSTALLING_FORGE', message: `Installing ${loaderName} ${options.loaderVersion}` });
    if (options.loader === 'neoforge') {
      await withInstallTimeout(
        installNeoForge({ minecraftLocation, loaderVersion: options.loaderVersion, javaPath, fetchImpl, run: modules.runNeoForgeInstaller || runNeoForgeInstallerJar }),
        'NeoForge install',
        timeoutMs
      );
    } else {
      await withInstallTimeout(
        installFabricProfile({ minecraftLocation, minecraftVersion: options.minecraftVersion, loaderVersion: options.loaderVersion, versionId, fetchImpl }),
        'Fabric install',
        timeoutMs
      );
    }

    options.onProgress?.({ phase: 'DOWNLOADING_LIBRARIES', message: `Downloading Minecraft and ${loaderName} libraries` });
    const resolvedVersion = await withInstallTimeout(modules.core.Version.parse(minecraftLocation, versionId), 'Minecraft version parse', timeoutMs);
    await withInstallTimeout(modules.installer.Installer.installDependencies(resolvedVersion), 'Minecraft dependency install', timeoutMs);
    await writeRuntimeMarker(marker);
    return { javaPath };
  }

  return {
    async ensureInstalled(options) {
      if (options.loader !== 'forge') return ensureLoaderInstalled(options);
      const minecraftLocation = join(options.rootDir, 'minecraft');
      const javaPath = options.javaPath || (await resolveJava(options.javaMajor));
      const runtime = await inspectMinecraftRuntime({
        rootDir: options.rootDir,
        projectId: options.projectId,
        minecraftVersion: options.minecraftVersion,
        loaderVersion: options.loaderVersion,
        javaPath
      });
      if (runtime.complete) {
        if (!runtime.marker) {
          await writeRuntimeMarker({
            rootDir: options.rootDir,
            projectId: options.projectId,
            minecraftVersion: options.minecraftVersion,
            loaderVersion: options.loaderVersion,
            javaPath
          });
        }
        return { javaPath };
      }

      const versionList = await modules.installer.Installer.getVersionList();
      const vanillaVersion = versionList.versions.find((version) => version.id === options.minecraftVersion);
      if (!vanillaVersion) {
        throw new Error(`Minecraft ${options.minecraftVersion} was not found in the Mojang version manifest.`);
      }

      const timeoutMs = options.installStepTimeoutMs ?? defaultInstallStepTimeoutMs;
      options.onProgress?.({
        phase: 'INSTALLING_MINECRAFT',
        message: `Installing Minecraft ${options.minecraftVersion}`
      });
      await withInstallTimeout(
        modules.installer.Installer.install('client', vanillaVersion, minecraftLocation),
        'Minecraft install',
        timeoutMs
      );
      options.onProgress?.({
        phase: 'INSTALLING_FORGE',
        message: `Installing Forge ${options.loaderVersion}`
      });
      let forgeVersionId: string;
      try {
        forgeVersionId = await withInstallTimeout(
          modules.installer.ForgeInstaller.install(
            { version: options.loaderVersion, mcversion: options.minecraftVersion },
            minecraftLocation,
            { java: javaPath }
          ),
          'Forge install',
          timeoutMs
        );
      } catch (error) {
        if (!isMissingForgeJarEntry(error)) throw error;
        forgeVersionId = await withInstallTimeout(
          installForgeWithJar({
            minecraftLocation,
            minecraftVersion: options.minecraftVersion,
            loaderVersion: options.loaderVersion,
            javaPath
          }),
          'Forge installer jar',
          timeoutMs
        );
      }
      options.onProgress?.({
        phase: 'DOWNLOADING_LIBRARIES',
        message: 'Downloading Minecraft and Forge libraries'
      });
      const resolvedVersion = await withInstallTimeout(
        modules.core.Version.parse(minecraftLocation, forgeVersionId),
        'Minecraft version parse',
        timeoutMs
      );
      await withInstallTimeout(
        modules.installer.Installer.installDependencies(resolvedVersion),
        'Minecraft dependency install',
        timeoutMs
      );
      await writeRuntimeMarker({
        rootDir: options.rootDir,
        projectId: options.projectId,
        minecraftVersion: options.minecraftVersion,
        loaderVersion: options.loaderVersion,
        javaPath
      });

      return { javaPath };
    },
    async launchMinecraft(options) {
      if (!options.minecraftAccessToken) {
        throw new AuthServiceError('AUTH_REQUIRED', 'Login to Microsoft before launching Minecraft.');
      }
      const minecraftLocation = join(options.rootDir, 'minecraft');
      const version = loaderVersionId(options.loader, options.minecraftVersion, options.loaderVersion);
      const javaPath = options.javaPath || (await resolveJava(options.javaMajor));

      const output = modules.openJvmOutput?.(options.projectDir) ?? { stdio: 'ignore' as const, release: () => undefined };
      let child: { pid?: number };
      try {
        child = await modules.core.launch({
          gamePath: options.projectDir,
          resourcePath: minecraftLocation,
          version,
          accessToken: options.minecraftAccessToken,
          gameProfile: {
            name: options.profile.name,
            id: options.profile.id
          },
          userType: 'msa',
          minMemory: options.memoryMb,
          maxMemory: options.memoryMb,
          resolution: options.fullscreen
            ? undefined
            : {
                width: options.width,
                height: options.height
              },
          javaPath,
          extraExecOption: {
            detached: true,
            stdio: output.stdio
          }
        });
      } finally {
        output.release();
      }
      return { pid: typeof child?.pid === 'number' ? child.pid : undefined };
    }
  };
}

export async function resolveJavaExecutable(javaMajor: number): Promise<string> {
  const executable = process.platform === 'win32' ? 'java.exe' : 'java';
  const javaHome = process.env.JAVA_HOME;
  if (javaHome) {
    const candidate = join(javaHome, 'bin', executable);
    if (existsSync(candidate)) {
      await assertJavaMajor(candidate, javaMajor);
      return candidate;
    }
  }

  const command = process.platform === 'win32' ? 'where.exe' : 'which';
  try {
    const { stdout } = await execFileAsync(command, ['java']);
    const javaPath = stdout.split(/\r?\n/).map((line) => line.trim()).find(Boolean);
    if (javaPath) {
      await assertJavaMajor(javaPath, javaMajor);
      return javaPath;
    }
  } catch {
    // Fall through to the clearer error below.
  }

  throw new Error(`Java ${javaMajor} was not found. Install Java ${javaMajor} or set JAVA_HOME before launching Northvale.`);
}

async function assertJavaMajor(javaPath: string, javaMajor: number): Promise<void> {
  const { stderr, stdout } = await execFileAsync(javaPath, ['-version']);
  const output = `${stderr}\n${stdout}`;
  const match = output.match(/version \"(?:(\d+)\.)?(\d+)/);
  if (!match) return;
  const major = match[1] === '1' ? Number(match[2]) : Number(match[1] || match[2]);
  if (major < javaMajor) {
    throw new Error(`Java ${javaMajor} is required, but ${javaPath} reports Java ${major}.`);
  }
}

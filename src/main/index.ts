import { app, autoUpdater as nativeAutoUpdater, BrowserWindow, dialog, ipcMain, nativeImage, safeStorage, shell } from 'electron';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createManifestClient } from './services/manifest-client.js';
import { AuthServiceError, MinecraftAuthService, type MinecraftSession } from './services/auth.js';
import {
  createSafeStorageTokenCache,
  clearSafeTokenCache,
  createSafeTextStore
} from './services/secure-token-cache.js';
import { toIpcResult } from './services/ipc-result.js';
import { getRuntimeRoot, loadSettings, resolveLauncherRoot, saveSettings } from './services/settings.js';
import { syncProject } from './services/sync.js';
import { inspectProjectState } from './services/project-state.js';
import { runInstanceLaunch, runProjectLaunch } from './services/project-launch.js';
import {
  isInstanceId,
  type AuthState,
  type InstanceSummary,
  type LauncherManifest,
  type LogReportResult,
  type LauncherSettings,
  type SafeMinecraftProfile
} from '../shared/types.js';
import { createInstance, keepClosedProject, listInstances, readInstance, readInstanceBackground, removeGameTarget, setInstanceBackground, writeProjectSnapshots } from './services/instances.js';
import { createLoaderVersionService } from './services/loader-versions.js';
import { installFromModrinth, searchModrinth } from './services/modrinth.js';
import { loaderNames } from './services/launcher.js';
import { LegacyLiveAuthService, extractLegacyLiveCode } from './services/legacy-live-auth.js';
import { selectAppDirectory } from './services/directory-dialog.js';
import { applyDisplaySettingsToWindow, createBrowserWindowOptions } from './services/window-settings.js';
import { createProjectLaunchManager } from './services/project-launch-manager.js';
import { createDiscordRpcClient } from './services/discord-rpc.js';
import { createDiscordPresenceService } from './services/discord-presence.js';
import { writeLaunchDiagnostics } from './services/diagnostics.js';
import { LogReportError, sendLogReport } from './services/log-report.js';
import { createLauncherUpdateService } from './services/updater.js';
import { PRODUCT_DISCORD_APPLICATION_ID } from './product-config.js';
import {
  ensureProjectContentDirectory,
  importProjectContent,
  listProjectContent,
  setProjectContentEnabled,
  trashProjectContent
} from './services/project-content.js';
import { createContentDrawerWindowController } from './services/content-drawer-window.js';
import { createProjectProgressEvent } from './services/project-progress.js';
import electronUpdater from 'electron-updater';
import { prepareGameDirectory } from './services/game-directory.js';
import { managedJavaPath } from './services/managed-java.js';
import { createRuntimeOperations } from './services/runtime-operations.js';
import { readSystemMemoryInfo } from './services/system-memory.js';
import { createProjectScreenshotsService } from './services/project-screenshots.js';
import { registerProjectScreenshotsIpc } from './services/project-screenshots-ipc.js';
import { assertProjectAvailable } from './services/project-availability.js';
import { useHashCacheFile } from './services/hash.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const launcherRoot = resolveLauncherRoot();
useHashCacheFile(join(launcherRoot, 'metadata', 'file-hashes.json'));
const runtimeOperations = createRuntimeOperations();
const manifestBaseUrl =
  process.env.BBT_MANIFEST_BASE_URL || 'https://webbbt.zlipfatui.workers.dev';
const manifestClient = createManifestClient({ baseUrl: manifestBaseUrl, launcherVersion: app.getVersion() });
let cachedManifest: LauncherManifest | null = null;
const userAgent = `BeforeBedtime-Launcher/${app.getVersion()}`;
const loaderVersionService = createLoaderVersionService();
/** For Discord: refreshed whenever the renderer lists, creates or keeps an instance, and on every instance launch. */
const instanceSummaries = new Map<string, InstanceSummary>();
const msalCachePath = join(launcherRoot, 'auth', 'msal-cache.bin');
const legacyRefreshTokenPath = join(launcherRoot, 'auth', 'legacy-live-refresh-token.bin');

interface AuthSessionService {
  getState(): Promise<AuthState>;
  loginMicrosoft(): Promise<SafeMinecraftProfile>;
  cancelLogin(): Promise<void>;
  logout(): Promise<void>;
  getProfile(): Promise<SafeMinecraftProfile | null>;
  ensureSession(): Promise<MinecraftSession>;
}

function openLegacyLiveAuthWindow(url: string, redirectUri: string, signal?: AbortSignal): Promise<{ code: string }> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new AuthServiceError('AUTH_CANCELLED', 'Microsoft login was cancelled.')); return; }
    let settled = false;
    const parent = BrowserWindow.getFocusedWindow() ?? undefined;
    const authWindow = new BrowserWindow({
      width: 560,
      height: 720,
      title: 'Microsoft Login',
      parent,
      modal: false,
      autoHideMenuBar: true,
      backgroundColor: '#ffffff',
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    });

    const finish = (callback: () => void) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', cancel);
      callback();
      if (!authWindow.isDestroyed()) authWindow.close();
    };
    const cancel = () => finish(() => reject(new AuthServiceError('AUTH_CANCELLED', 'Microsoft login was cancelled.')));
    signal?.addEventListener('abort', cancel, { once: true });

    const inspectUrl = (targetUrl: string) => {
      try {
        const code = extractLegacyLiveCode(targetUrl, redirectUri);
        if (code) {
          finish(() => resolve({ code }));
        }
      } catch (error) {
        finish(() => reject(error));
      }
    };

    authWindow.webContents.on('will-redirect', (_event, targetUrl) => inspectUrl(targetUrl));
    authWindow.webContents.on('will-navigate', (_event, targetUrl) => inspectUrl(targetUrl));
    authWindow.webContents.on('did-navigate', (_event, targetUrl) => inspectUrl(targetUrl));
    authWindow.once('closed', () => {
      signal?.removeEventListener('abort', cancel);
      if (!settled) {
        settled = true;
        reject(new AuthServiceError('AUTH_CANCELLED', 'Microsoft login was cancelled.'));
      }
    });

    authWindow.loadURL(url).catch((error) => {
      finish(() => reject(error));
    });
  });
}

function createAuthService(): AuthSessionService {
  if (process.env.BBT_AUTH_PROVIDER === 'msal') {
    return new MinecraftAuthService({
      openExternal: (url) => shell.openExternal(url),
      tokenCachePlugin: createSafeStorageTokenCache(msalCachePath, safeStorage),
      clearTokenCache: () => clearSafeTokenCache(msalCachePath)
    });
  }

  const refreshTokenStore = createSafeTextStore(legacyRefreshTokenPath, safeStorage);
  return new LegacyLiveAuthService({
    openAuthWindow: openLegacyLiveAuthWindow,
    loadRefreshToken: refreshTokenStore.load,
    saveRefreshToken: refreshTokenStore.save,
    clearRefreshToken: refreshTokenStore.clear
  });
}

const authService = createAuthService();
const { autoUpdater } = electronUpdater;
const contentDrawerWindowController = createContentDrawerWindowController();
const screenshotsService = createProjectScreenshotsService({
  imageFromBuffer: (bytes) => nativeImage.createFromBuffer(bytes),
  openPath: (path) => shell.openPath(path),
  showItemInFolder: (path) => shell.showItemInFolder(path)
});

function sendToAllWindows(channel: string, payload: unknown) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(channel, payload);
  }
}

const updateService = createLauncherUpdateService({
  updater: autoUpdater,
  prepareToInstall: () => {
    runtimeOperations.assertIdle();
    if (projectLaunchManager.getState().status !== 'idle') throw new Error('Stop Minecraft before updating the launcher.');
  },
  onStateChange: (state) => sendToAllWindows('updater:state', state)
});

const discordRpc = createDiscordRpcClient({ applicationId: PRODUCT_DISCORD_APPLICATION_ID });
const discordPresence = createDiscordPresenceService({
  rpc: discordRpc,
  describeProject: (projectId) => {
    const instance = instanceSummaries.get(projectId);
    // The name a player gives an instance stays private; Discord only shows that it is one.
    if (instance) {
      return {
        title: 'Instance ส่วนตัว',
        minecraftVersion: instance.minecraft.version,
        loaderVersion: instance.minecraft.loaderVersion,
        loaderName: loaderNames[instance.minecraft.loader]
      };
    }
    const project = cachedManifest?.projects.find((entry) => entry.id === projectId);
    return project
      ? { title: project.title, minecraftVersion: project.minecraft.version, loaderVersion: project.minecraft.loaderVersion }
      : undefined;
  }
});

function safelyUpdateDiscordPresence(action: () => void) {
  try {
    action();
  } catch {
    // Discord Rich Presence is optional and must never interrupt launcher behavior.
  }
}

const projectLaunchManager = createProjectLaunchManager({
  onStateChange: (state) => {
    sendToAllWindows('project:launchState', state);
    safelyUpdateDiscordPresence(() => discordPresence.updateLaunchState(state));
  },
  collectDiagnostics: async (state) => {
    if (!state.projectId || isInstanceId(state.projectId)) return;
    const settings = await loadSettings(launcherRoot);
    const runtimeRoot = getRuntimeRoot(settings);
    const manifest = cachedManifest || await manifestClient.refresh();
    const project = manifest.projects.find((entry) => entry.id === state.projectId);
    if (!project) return;
    await writeLaunchDiagnostics({
      rootDir: runtimeRoot,
      projectId: state.projectId,
      pid: state.pid,
      runtime: {
        minecraftVersion: project.minecraft.version,
        loaderVersion: project.minecraft.loaderVersion,
        javaPath: managedJavaPath(runtimeRoot)
      }
    });
  }
});

function isSafeExternalUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

function resolveAppIconPath(): string {
  const builtIcon = join(__dirname, '..', '..', 'dist', 'renderer', 'assets', 'images', 'logos', 'BBT.ico');
  if (existsSync(builtIcon)) return builtIcon;
  return join(__dirname, '..', '..', 'public', 'assets', 'images', 'logos', 'BBT.ico');
}

function createWindow(settings: LauncherSettings): BrowserWindow {
  const display = createBrowserWindowOptions(settings);
  const win = new BrowserWindow({
    width: display.width,
    height: display.height,
    minWidth: 960,
    minHeight: 620,
    title: 'BeforeBedtime Launcher',
    icon: resolveAppIconPath(),
    backgroundColor: '#000000',
    frame: false,
    webPreferences: {
      preload: join(__dirname, '..', 'preload', 'index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  contentDrawerWindowController.attach(win);

  // The launcher UI never navigates or opens windows itself; links go through shell:openExternal.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    const devServerUrl = process.env.VITE_DEV_SERVER_URL;
    if (devServerUrl && url.startsWith(devServerUrl)) return;
    if (url.startsWith('file://')) return;
    event.preventDefault();
  });

  if (display.fullscreen) {
    win.setFullScreen(true);
  }

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    void win.loadURL(devServerUrl);
  } else {
    void win.loadFile(join(__dirname, '..', '..', 'dist', 'renderer', 'index.html'));
  }

  return win;
}

/** Snapshots only help a player keep a project after it closes, so they never fail the caller. */
async function snapshotProjects(rootDir: string, manifest: LauncherManifest) {
  await writeProjectSnapshots(rootDir, manifest).catch(() => undefined);
}

/** Windows locks jars the game has open, so file changes wait until that project's game has exited. */
function assertProjectGameStopped(projectId: string) {
  const launch = projectLaunchManager.getState(projectId);
  if (launch.status !== 'idle') throw new Error('Stop Minecraft before changing game files.');
}

/** The window can close mid-download; progress is best-effort and must never fail a sync. */
function sendProgress(sender: Electron.WebContents, payload: unknown) {
  if (!sender.isDestroyed()) sender.send('project:progress', payload);
}

function syncProgressReporter(sender: Electron.WebContents, projectId: string) {
  return (progress: { file: string; downloadedBytes: number; totalBytes: number }) =>
    sendProgress(sender, createProjectProgressEvent(projectId, {
      phase: 'SYNCING',
      percent: progress.totalBytes
        ? Math.min(100, Math.round((progress.downloadedBytes / progress.totalBytes) * 100))
        : 100,
      message: `Downloading ${progress.file}`
    }));
}

function registerIpc() {
  function runtimeHandle(channel: string, listener: (event: Electron.IpcMainInvokeEvent, ...args: any[]) => Promise<unknown>) {
    ipcMain.handle(channel, (event, ...args) => runtimeOperations.run(() => listener(event, ...args)));
  }
  ipcMain.handle('auth:getState', () => toIpcResult(() => authService.getState()));
  ipcMain.handle('auth:loginMicrosoft', () => toIpcResult(() => authService.loginMicrosoft()));
  ipcMain.handle('auth:cancelLogin', () => toIpcResult(() => authService.cancelLogin()));
  ipcMain.handle('auth:logout', () => toIpcResult(() => authService.logout()));
  ipcMain.handle('auth:getProfile', () => authService.getProfile());
  ipcMain.handle('system:getMemoryInfo', () => toIpcResult(async () => readSystemMemoryInfo()));

  ipcMain.handle('settings:load', () => loadSettings(launcherRoot));
  ipcMain.handle('settings:save', async (_event, settings: Partial<LauncherSettings>) => {
    const current = await loadSettings(launcherRoot);
    if (!settings.appDirectory || settings.appDirectory === current.appDirectory) return saveSettings(launcherRoot, settings);
    if (projectLaunchManager.getState().status !== 'idle') {
      throw new Error('Stop Minecraft before changing the game folder.');
    }
    return runtimeOperations.changeDirectory(() => saveSettings(launcherRoot, settings, (previous, proposed) =>
      prepareGameDirectory(previous.appDirectory, proposed.appDirectory)));
  });
  ipcMain.handle('settings:selectAppDirectory', (_event, defaultPath?: string) => selectAppDirectory(dialog, defaultPath));

  ipcMain.handle('manifest:refresh', async () => {
    const manifest = await manifestClient.refresh();
    cachedManifest = manifest;
    await snapshotProjects(getRuntimeRoot(await loadSettings(launcherRoot)), manifest);
    return manifest;
  });

  ipcMain.handle('project:getState', async (_event, projectId: string) => {
    // An instance installs its loader on launch, so it is always ready to play.
    if (isInstanceId(projectId)) return { state: 'ready', missing: 0, changed: 0, stale: 0 };
    const settings = await loadSettings(launcherRoot);
    const runtimeRoot = getRuntimeRoot(settings);
    const manifest = await manifestClient.refresh();
    cachedManifest = manifest;
    return inspectProjectState(runtimeRoot, projectId, manifest);
  });

  ipcMain.handle('project:getLaunchState', (_event, projectId: string) => projectLaunchManager.getState(projectId));

  runtimeHandle('project:sync', async (event, projectId: string) => {
    if (isInstanceId(projectId)) throw new Error('Instance ไม่ต้องอัปเดตจาก Dashboard');
    assertProjectAvailable(projectId);
    assertProjectGameStopped(projectId);
    const settings = await loadSettings(launcherRoot);
    const runtimeRoot = getRuntimeRoot(settings);
    const manifest = await manifestClient.refresh();
    cachedManifest = manifest;
    const result = await syncProject({
      rootDir: runtimeRoot,
      projectId,
      manifest,
      baseUrl: manifestBaseUrl,
      onProgress: syncProgressReporter(event.sender, projectId)
    });
    await snapshotProjects(runtimeRoot, manifest);
    return result;
  });

  runtimeHandle('project:launch', (event, projectId: string) =>
    toIpcResult(async () => {
      if (isInstanceId(projectId)) {
        // Instances are the player's own: no dashboard lock and no manifest needed.
        const settings = await loadSettings(launcherRoot);
        const runtimeRoot = getRuntimeRoot(settings);
        instanceSummaries.set(projectId, await readInstance(runtimeRoot, projectId));
        return projectLaunchManager.launch(projectId, () =>
          runInstanceLaunch({
            rootDir: runtimeRoot,
            instanceId: projectId,
            settings,
            ensureSession: () => authService.ensureSession(),
            onProgress: (progress) =>
              sendProgress(event.sender, createProjectProgressEvent(projectId, progress))
          })
        );
      }
      assertProjectAvailable(projectId);
      const settings = await loadSettings(launcherRoot);
      const runtimeRoot = getRuntimeRoot(settings);
      const manifest = await manifestClient.refresh();
      cachedManifest = manifest;

      return projectLaunchManager.launch(projectId, () =>
        runProjectLaunch({
          rootDir: runtimeRoot,
          projectId,
          manifest,
          settings,
          ensureSession: () => authService.ensureSession(),
          sync: () =>
            syncProject({
              rootDir: runtimeRoot,
              projectId,
              manifest,
              baseUrl: manifestBaseUrl,
              onProgress: syncProgressReporter(event.sender, projectId)
            }),
          onProgress: (progress) =>
            sendProgress(event.sender, createProjectProgressEvent(projectId, progress))
        })
      );
    })
  );

  ipcMain.handle('project:stop', (_event, projectId: string) => projectLaunchManager.stop(projectId));

  registerProjectScreenshotsIpc(ipcMain, {
    operations: runtimeOperations,
    loadRuntimeRoot: async () => getRuntimeRoot(await loadSettings(launcherRoot)),
    service: screenshotsService
  });

  async function getProjectContentContext(projectId: string) {
    const settings = await loadSettings(launcherRoot);
    const runtimeRoot = getRuntimeRoot(settings);
    // Nothing in an instance is dashboard-managed, so it never waits on the network.
    if (isInstanceId(projectId)) return { runtimeRoot, projectId, manifest: null };
    let manifest = cachedManifest;
    if (!manifest) {
      try {
        manifest = await manifestClient.refresh();
        cachedManifest = manifest;
      } catch {
        manifest = null;
      }
    }
    return { runtimeRoot, projectId, manifest };
  }

  ipcMain.handle('project:content:list', async (_event, projectId, kind) => {
    const context = await getProjectContentContext(projectId);
    return listProjectContent({
      rootDir: context.runtimeRoot,
      projectId: context.projectId,
      kind,
      manifest: context.manifest
    });
  });

  runtimeHandle('project:content:import', async (_event, projectId, kind, sourcePaths, overwrite) => {
    assertProjectGameStopped(projectId);
    const context = await getProjectContentContext(projectId);
    return importProjectContent({
      rootDir: context.runtimeRoot,
      projectId: context.projectId,
      kind,
      manifest: context.manifest,
      sourcePaths,
      overwrite: Boolean(overwrite)
    });
  });

  runtimeHandle('project:content:trash', async (_event, projectId, kind, relativePath) => {
    assertProjectGameStopped(projectId);
    const context = await getProjectContentContext(projectId);
    await trashProjectContent({
      rootDir: context.runtimeRoot,
      projectId: context.projectId,
      kind,
      relativePath,
      manifest: context.manifest,
      trashItem: (path) => shell.trashItem(path)
    });
  });

  runtimeHandle('project:content:setEnabled', async (_event, projectId, kind, relativePath, enabled) => {
    assertProjectGameStopped(projectId);
    const context = await getProjectContentContext(projectId);
    await setProjectContentEnabled({
      rootDir: context.runtimeRoot,
      projectId: context.projectId,
      kind,
      relativePath,
      enabled: Boolean(enabled),
      manifest: context.manifest
    });
  });

  runtimeHandle('project:content:openFolder', async (_event, projectId, kind) => {
    const context = await getProjectContentContext(projectId);
    const directory = await ensureProjectContentDirectory(context.runtimeRoot, context.projectId, kind);
    const error = await shell.openPath(directory);
    if (error) throw new Error(error);
  });

  // Instances and Modrinth: each service checks its own arguments (ids, loader, kind, versions, offset).
  async function currentRuntimeRoot() {
    return getRuntimeRoot(await loadSettings(launcherRoot));
  }

  function rememberInstances(instances: InstanceSummary[]) {
    for (const instance of instances) instanceSummaries.set(instance.id, instance);
  }

  const decodeImage = (bytes: Buffer) => nativeImage.createFromBuffer(bytes);
  ipcMain.handle('instances:list', async () => {
    const result = await listInstances(await currentRuntimeRoot(), cachedManifest);
    instanceSummaries.clear();
    rememberInstances(result.instances);
    return result;
  });

  ipcMain.handle('instances:versions', (_event, loader) => loaderVersionService.get(loader));

  runtimeHandle('instances:create', async (_event, input: unknown) => {
    const valid = await loaderVersionService.validate(input);
    const bytes = (input as { background?: unknown }).background;
    const instance = await createInstance(await currentRuntimeRoot(), valid, new Date(), bytes === undefined ? undefined : { bytes, decode: decodeImage });
    rememberInstances([instance]);
    return instance;
  });

  runtimeHandle('instances:setBackground', async (_event, id: unknown, bytes: unknown) => {
    const instance = await setInstanceBackground(await currentRuntimeRoot(), String(id), bytes, decodeImage);
    rememberInstances([instance]);
    return instance;
  });
  ipcMain.handle('instances:background', async (_event, id: unknown) => readInstanceBackground(await currentRuntimeRoot(), String(id)));
  runtimeHandle('instances:remove', async (_event, id: string) => {
    assertProjectGameStopped(id);
    await removeGameTarget(await currentRuntimeRoot(), id, cachedManifest, (path) => shell.trashItem(path));
    instanceSummaries.delete(id);
  });

  runtimeHandle('instances:keep', async (_event, projectId: string) => {
    assertProjectGameStopped(projectId);
    const instance = await keepClosedProject(await currentRuntimeRoot(), projectId, cachedManifest);
    rememberInstances([instance]);
    return instance;
  });

  ipcMain.handle('modrinth:search', async (_event, instanceId: string, kind, query: unknown, offset: unknown, category: unknown) =>
    searchModrinth({
      rootDir: await currentRuntimeRoot(),
      instanceId,
      kind,
      query: typeof query === 'string' ? query : '',
      offset: Number(offset),
      category: typeof category === 'string' ? category : undefined,
      userAgent
    }));

  runtimeHandle('modrinth:install', async (_event, instanceId: string, kind, projectId: string) => {
    assertProjectGameStopped(instanceId);
    return installFromModrinth({ rootDir: await currentRuntimeRoot(), instanceId, kind, projectId, userAgent });
  });

  // "ส่ง Logs ให้ Admin": the Minecraft token proves the player's UUID to the server and is redacted from the logs.
  ipcMain.handle('logs:send', async (_event, projectId: string | undefined, note?: string): Promise<LogReportResult> => {
    try {
      const session = await authService.ensureSession().catch(() => {
        throw new LogReportError('UNAUTHORIZED', 'ล็อกอิน Microsoft ก่อนส่ง log');
      });
      const settings = await loadSettings(launcherRoot);
      const memory = readSystemMemoryInfo();
      const value = await sendLogReport({
        rootDir: getRuntimeRoot(settings),
        projectId,
        note,
        launcherVersion: app.getVersion(),
        baseUrl: manifestBaseUrl,
        accessToken: session.accessToken,
        system: {
          os: `${process.platform} ${process.getSystemVersion()}`,
          arch: process.arch,
          totalRamMb: memory.totalMb,
          allocatedRamMb: settings.memoryMb,
          electron: process.versions.electron
        }
      });
      return { ok: true, value };
    } catch (error) {
      if (error instanceof LogReportError) return { ok: false, error: { code: error.code, message: error.message } };
      return { ok: false, error: { code: 'UPLOAD_FAILED', message: 'ส่ง log ไม่สำเร็จ' } };
    }
  });

  ipcMain.handle('updater:getState', () => updateService.getState());
  ipcMain.handle('updater:check', () => updateService.check());
  ipcMain.handle('updater:download', () => updateService.download());
  ipcMain.handle('updater:quitAndInstall', () => updateService.quitAndInstall());

  ipcMain.handle('shell:openExternal', (_event, url: string) => {
    if (!isSafeExternalUrl(url)) throw new Error('Refusing to open a non-https link.');
    return shell.openExternal(url);
  });
  ipcMain.handle('window:minimize', (event) => BrowserWindow.fromWebContents(event.sender)?.minimize());
  ipcMain.handle('window:toggleMaximize', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return false;
    if (win.isMaximized()) {
      win.unmaximize();
      return false;
    }
    win.maximize();
    return true;
  });
  ipcMain.handle('window:setFullscreen', (event, fullscreen: boolean) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return false;
    win.setFullScreen(Boolean(fullscreen));
    return win.isFullScreen();
  });
  ipcMain.handle('window:applyDisplaySettings', (event, settings) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return null;
    return applyDisplaySettingsToWindow(win, settings);
  });
  ipcMain.handle('window:setContentDrawerOpen', (event, open: boolean) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    return win ? contentDrawerWindowController.setOpen(win, Boolean(open)) : 'overlay';
  });
  ipcMain.handle('window:close', (event) => BrowserWindow.fromWebContents(event.sender)?.close());
}

/**
 * GitHub's release feed lags a publish by a few minutes, so one check at startup misses fresh releases.
 * Keep checking while the launcher is open, and once more whenever the window regains focus.
 */
const UPDATE_CHECK_INTERVAL_MS = 10 * 60 * 1000;
const UPDATE_FOCUS_THROTTLE_MS = 2 * 60 * 1000;

function scheduleUpdateChecks() {
  let lastCheck = 0;
  const check = () => {
    // Never interrupt a download, a finished download waiting for restart, or an install already underway.
    const { status } = updateService.getState();
    if (status === 'checking' || status === 'downloading' || status === 'downloaded') return;
    lastCheck = Date.now();
    void updateService.check();
  };
  setTimeout(check, 1200);
  setInterval(check, UPDATE_CHECK_INTERVAL_MS);
  app.on('browser-window-focus', () => {
    if (Date.now() - lastCheck >= UPDATE_FOCUS_THROTTLE_MS) check();
  });
}

// Two launchers would sync and write the same game folder at once, and runtimeOperations only guards one process.
const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) app.quit();

app.on('second-instance', () => {
  const [win] = BrowserWindow.getAllWindows();
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
});

app.whenReady().then(async () => {
  if (!hasSingleInstanceLock) return;
  safelyUpdateDiscordPresence(() => discordPresence.start());
  registerIpc();
  createWindow(await loadSettings(launcherRoot));
  scheduleUpdateChecks();

  app.on('activate', async () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow(await loadSettings(launcherRoot));
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  safelyUpdateDiscordPresence(() => discordPresence.stop());
});

// electron-updater emits this only after starting its verified installer.
// Destroy all windows so renderer close handlers cannot hold the executable open.
nativeAutoUpdater.on('before-quit-for-update', () => {
  safelyUpdateDiscordPresence(() => discordPresence.stop());
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.destroy();
  }
});

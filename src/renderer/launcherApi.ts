import {
  isInstanceId,
  type AuthState,
  type ContentDrawerLayout,
  type CreateInstanceInput,
  type InstanceListResult,
  type InstanceLoader,
  type InstanceSummary,
  type IpcResult,
  type LaunchResult,
  type LauncherUpdateState,
  type LauncherManifest,
  type LauncherSettings,
  type LoaderVersionList,
  type LogReportResult,
  type ModrinthInstallResult,
  type ModrinthSearchResult,
  type ProjectLaunchState,
  type ProjectContentEntry,
  type ProjectContentImportResult,
  type ProjectContentKind,
  type ProjectContentListResult,
  type ProjectProgressEvent,
  type ProjectStateResult,
  type ProjectScreenshotListResult,
  type ProjectScreenshotReadResult,
  type SystemMemoryInfo,
  type SafeMinecraftProfile,
  type SyncResult
} from '../shared/types';

export interface LauncherApi {
  auth: {
    getState(): Promise<IpcResult<AuthState>>;
    loginMicrosoft(): Promise<IpcResult<SafeMinecraftProfile>>;
    cancelLogin(): Promise<IpcResult<void>>;
    logout(): Promise<IpcResult<void>>;
    getProfile(): Promise<SafeMinecraftProfile | null>;
  };
  system: {
    getMemoryInfo(): Promise<IpcResult<SystemMemoryInfo>>;
  };
  settings: {
    load(): Promise<LauncherSettings>;
    save(settings: Partial<LauncherSettings>): Promise<LauncherSettings>;
    selectAppDirectory(defaultPath?: string): Promise<string | null>;
  };
  manifest: {
    refresh(): Promise<LauncherManifest>;
  };
  project: {
    getState(projectId: string): Promise<ProjectStateResult>;
    getLaunchState(projectId: string): Promise<ProjectLaunchState>;
    sync(projectId: string): Promise<SyncResult>;
    launch(projectId: string): Promise<IpcResult<LaunchResult>>;
    stop(projectId: string): Promise<ProjectLaunchState>;
    screenshots: {
      list(projectId: string): Promise<IpcResult<ProjectScreenshotListResult>>;
      read(projectId: string, relativePath: string, thumbnail?: boolean): Promise<IpcResult<ProjectScreenshotReadResult>>;
      openFile(projectId: string, relativePath: string): Promise<IpcResult<void>>;
      revealFile(projectId: string, relativePath: string): Promise<IpcResult<void>>;
      openFolder(projectId: string): Promise<IpcResult<void>>;
    };
    content: {
      list(projectId: string, kind: ProjectContentKind): Promise<ProjectContentListResult>;
      importFiles(projectId: string, kind: ProjectContentKind, files: File[], overwrite?: boolean): Promise<ProjectContentImportResult>;
      trash(projectId: string, kind: ProjectContentKind, relativePath: string): Promise<void>;
      setEnabled(projectId: string, kind: ProjectContentKind, relativePath: string, enabled: boolean): Promise<void>;
      openFolder(projectId: string, kind: ProjectContentKind): Promise<void>;
    };
    onProgress(listener: (progress: ProjectProgressEvent) => void): () => void;
    onLaunchState(listener: (state: ProjectLaunchState) => void): () => void;
  };
  instances: {
    list(): Promise<InstanceListResult>;
    create(input: CreateInstanceInput): Promise<InstanceSummary>;
    remove(id: string): Promise<void>;
    /** A data URL, or '' without a picture. */
    background(id: string): Promise<string>;
    /** `null` removes the picture. */
    setBackground(id: string, bytes: Uint8Array | null): Promise<InstanceSummary>;
    keep(projectId: string): Promise<InstanceSummary>;
    versions(loader: InstanceLoader): Promise<LoaderVersionList>;
  };
  modrinth: {
    search(instanceId: string, kind: ProjectContentKind, query: string, offset: number, category?: string): Promise<ModrinthSearchResult>;
    install(instanceId: string, kind: ProjectContentKind, projectId: string): Promise<ModrinthInstallResult>;
  };
  logs: {
    send(projectId?: string, note?: string): Promise<LogReportResult>;
  };
  updater: {
    getState(): Promise<LauncherUpdateState>;
    check(): Promise<LauncherUpdateState>;
    download(): Promise<LauncherUpdateState>;
    quitAndInstall(): Promise<void>;
    onState(listener: (state: LauncherUpdateState) => void): () => void;
  };
  shell: {
    openExternal(url: string): Promise<void>;
  };
  window?: {
    minimize(): Promise<void>;
    toggleMaximize(): Promise<boolean>;
    setFullscreen(fullscreen: boolean): Promise<boolean>;
    applyDisplaySettings(settings: Pick<LauncherSettings, 'width' | 'height' | 'fullscreen'>): Promise<Pick<LauncherSettings, 'width' | 'height' | 'fullscreen'> | null>;
    setContentDrawerOpen(open: boolean): Promise<ContentDrawerLayout>;
    onContentDrawerLayout(listener: (layout: ContentDrawerLayout) => void): () => void;
    close(): Promise<void>;
  };
}

declare global {
  interface Window {
    bbtLauncher?: LauncherApi;
  }
}

export const fallbackManifest: LauncherManifest = {
  schemaVersion: 1,
  generatedAt: '2026-07-05T00:00:00.000Z',
  projects: [
    {
      id: 'sainam',
      title: 'SaiNam',
      statusText: 'UP TO DATE',
      minecraft: {
        version: '1.20.1',
        loader: 'forge',
        loaderVersion: '47.4.20',
        javaMajor: 17
      },
      artwork: {
        cover: 'https://webbbt.zlipfatui.workers.dev/assets/images/logos/sainam-logo.png',
        gallery: [
          'https://webbbt.zlipfatui.workers.dev/assets/images/gallery/sainam/01.png'
        ]
      },
      files: []
    },
    {
      id: 'northvale',
      title: 'Northvale',
      statusText: 'UP TO DATE',
      visibility: 'locked',
      lockedMessage: 'ยังไม่เปิดให้เล่น',
      minecraft: {
        version: '1.20.1',
        loader: 'forge',
        loaderVersion: '47.4.20',
        javaMajor: 17
      },
      artwork: {
        cover: '/assets/images/logos/ss0-cover.jpg',
        gallery: [
          '/assets/images/gallery/ss0/01.jpg',
          '/assets/images/gallery/ss0/02.jpg',
          '/assets/images/gallery/ss0/03.png',
          '/assets/images/gallery/ss0/04.png',
          '/assets/images/gallery/ss0/05.png'
        ]
      },
      files: []
    }
  ]
};

/** Dev-only: `?scenario=` picks which game/updater state the browser preview shows. */
export const devScenarios = ['install', 'ready', 'repair', 'update', 'running', 'launcher-update', 'launcher-downloading', 'empty'] as const;
export function devScenario(): string {
  return import.meta.env.DEV ? new URLSearchParams(location.search).get('scenario') ?? 'install' : 'install';
}

/** Browser preview only: instances, their content and Modrinth installs live in memory. */
// The preview keeps pictures as blob URLs; the desktop app keeps background.jpg in the instance folder.
const previewBackgrounds = new Map<string, string>();
function previewPicture(id: string, bytes: Uint8Array | null | undefined): void {
  const old = previewBackgrounds.get(id);
  if (old) URL.revokeObjectURL(old);
  if (bytes) previewBackgrounds.set(id, URL.createObjectURL(new Blob([bytes.slice()], { type: 'image/jpeg' })));
  else previewBackgrounds.delete(id);
}

const preview: InstanceListResult = import.meta.env.DEV && devScenario() !== 'empty'
  ? {
      instances: [
        { id: 'i_create0001', name: 'Create ทดสอบ', minecraft: { version: '1.21.1', loader: 'fabric', loaderVersion: '0.16.9' }, createdAt: '2026-12-08T10:00:00.000Z' },
        { id: 'i_friends001', name: 'เพื่อน ๆ Survival', minecraft: { version: '1.21.1', loader: 'neoforge', loaderVersion: '21.1.77' }, createdAt: '2026-12-07T10:00:00.000Z' }
      ],
      closed: [{ projectId: 'season-0', title: 'Season 0', minecraft: { version: '1.20.1', loader: 'forge', loaderVersion: '47.4.20' } }]
    }
  : { instances: [], closed: [] };
const previewContent = new Map<string, ProjectContentEntry[]>();
const previewSlugs = new Map<string, string>();
const previewWait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function previewAdd(projectId: string, kind: ProjectContentKind, name: string, size: number): ProjectContentEntry {
  const key = `${projectId}:${kind}`;
  const entry: ProjectContentEntry = { relativePath: `${kind}/${name}`, name, kind, source: 'user', size, modifiedAt: new Date().toISOString(), enabled: true, canDelete: true };
  previewContent.set(key, [...(previewContent.get(key) ?? []).filter((item) => item.name !== name), entry]);
  return entry;
}

function previewEdit(projectId: string, kind: ProjectContentKind, change: (entries: ProjectContentEntry[]) => ProjectContentEntry[]) {
  const key = `${projectId}:${kind}`;
  previewContent.set(key, change(previewContent.get(key) ?? []));
}

function previewVersions(loader: InstanceLoader): LoaderVersionList {
  const minecraft = loader === 'neoforge' ? ['1.21.4', '1.21.1', '1.20.6', '1.20.4', '1.20.2'] : ['1.21.4', '1.21.1', '1.20.6', '1.20.4', '1.20.1', '1.19.2', '1.18.2'];
  const versionsFor = (mc: string) =>
    loader === 'fabric' ? ['0.16.9', '0.16.7', '0.15.11']
      : loader === 'neoforge' ? [`${mc.slice(2)}.20`, `${mc.slice(2)}.12`]
        : mc === '1.20.1' ? ['47.4.20', '47.4.10', '47.3.0'] : ['52.0.38', '52.0.31'];
  return { minecraft, loaderVersions: Object.fromEntries(minecraft.map((mc) => [mc, { versions: versionsFor(mc), recommended: versionsFor(mc)[0] }])) };
}

export const fallbackApi: LauncherApi = {
  auth: {
    async getState() {
      // Dev-only: `?signedin` previews the main screen in a plain browser.
      if (import.meta.env.DEV && new URLSearchParams(location.search).has('signedin')) {
        return {
          ok: true,
          value: {
            status: 'signed-in',
            profile: { id: 'preview', name: 'Preview', avatarInitial: 'P', provider: 'microsoft' }
          }
        };
      }
      return {
        ok: true,
        value: { status: 'signed-out', profile: null }
      };
    },
    async loginMicrosoft() {
      return desktopUnavailable();
    },
    async cancelLogin() { return desktopUnavailable(); },
    async logout() {
      return { ok: true, value: undefined };
    },
    async getProfile() {
      return null;
    }
  },
  system: {
    async getMemoryInfo() {
      // Dev-only: pretend to be a 16 GB machine so the RAM slider can be previewed.
      if (import.meta.env.DEV) return { ok: true, value: { totalMb: 16384, maxMb: 12288 } };
      return desktopUnavailable();
    }
  },
  settings: {
    async load() {
      return {
        // Dev-only: a mock folder lets the preview exercise install/repair/ready states.
        appDirectory: import.meta.env.DEV ? 'D:\BeforeBedtime (preview)' : '',
        width: 1280,
        height: 720,
        fullscreen: false,
        memoryMb: 0,
        selectedProject: 'sainam',
        starMotion: true
      };
    },
    async save(settings) {
      return {
        appDirectory: settings.appDirectory || '',
        width: settings.width || 1280,
        height: settings.height || 720,
        fullscreen: Boolean(settings.fullscreen),
        memoryMb: settings.memoryMb || 0,
        selectedProject: 'sainam',
        starMotion: settings.starMotion ?? true
      };
    },
    async selectAppDirectory() {
      return null;
    }
  },
  manifest: {
    async refresh() {
      // 'empty': the dashboard has closed every project.
      return devScenario() === 'empty' ? { ...fallbackManifest, projects: [] } : fallbackManifest;
    }
  },
  project: {
    async getState(projectId) {
      if (isInstanceId(projectId)) return { state: 'ready', missing: 0, changed: 0, stale: 0 };
      const scenario = devScenario();
      if (scenario === 'repair') return { state: 'update', missing: 3, changed: 2, stale: 0 };
      if (scenario === 'update') return { state: 'update', missing: 0, changed: 0, stale: 0 };
      if (scenario === 'ready' || scenario === 'running') return { state: 'ready', missing: 0, changed: 0, stale: 0 };
      return { state: 'install', missing: 0, changed: 0, stale: 0 };
    },
    async getLaunchState() {
      return devScenario() === 'running' ? { status: 'running', projectId: 'sainam' } : { status: 'idle' };
    },
    async sync() {
      return { status: 'ready', downloaded: 0, skipped: 0, totalBytes: 0, downloadedBytes: 0 };
    },
    async launch() {
      return desktopUnavailable();
    },
    async stop() {
      return { status: 'idle' };
    },
    screenshots: {
      async list() { return desktopUnavailable(); },
      async read() { return desktopUnavailable(); },
      async openFile() { return desktopUnavailable(); },
      async revealFile() { return desktopUnavailable(); },
      async openFolder() { return desktopUnavailable(); }
    },
    content: {
      async list(projectId, kind) {
        return { entries: isInstanceId(projectId) ? previewContent.get(`${projectId}:${kind}`) ?? [] : [], classificationAvailable: true };
      },
      async importFiles(projectId, kind, files) {
        const imported = isInstanceId(projectId) ? files.map((file) => previewAdd(projectId, kind, file.name, file.size)) : [];
        return { status: 'complete', imported, conflicts: [], rejected: [] };
      },
      async trash(projectId, kind, relativePath) {
        previewEdit(projectId, kind, (entries) => entries.filter((entry) => entry.relativePath !== relativePath));
      },
      async setEnabled(projectId, kind, relativePath, enabled) {
        previewEdit(projectId, kind, (entries) => entries.map((entry) => (entry.relativePath === relativePath ? { ...entry, enabled } : entry)));
      },
      async openFolder() {
        return undefined;
      }
    },
    onProgress() {
      return () => undefined;
    },
    onLaunchState() {
      return () => undefined;
    }
  },
  instances: {
    async list() {
      return { instances: [...preview.instances], closed: [...preview.closed] };
    },
    async create(input) {
      await previewWait(300);
      const instance: InstanceSummary = {
        id: `i_${Math.random().toString(36).slice(2, 12).padEnd(10, '0')}`,
        name: input.name.trim(),
        minecraft: { version: input.minecraftVersion, loader: input.loader, loaderVersion: input.loaderVersion },
        createdAt: new Date().toISOString()
      };
      if (input.background) {
        previewPicture(instance.id, input.background);
        instance.background = instance.createdAt;
      }
      preview.instances.unshift(instance);
      return instance;
    },
    async background(id) {
      return previewBackgrounds.get(id) ?? '';
    },
    async setBackground(id, bytes) {
      const instance = preview.instances.find((item) => item.id === id);
      if (!instance) throw new Error('ไม่พบ Instance นี้');
      previewPicture(id, bytes);
      if (bytes) instance.background = new Date().toISOString();
      else delete instance.background;
      return { ...instance };
    },
    async remove(id) {
      preview.instances = preview.instances.filter((item) => item.id !== id);
      preview.closed = preview.closed.filter((item) => item.projectId !== id);
    },
    async keep(projectId) {
      const closed = preview.closed.find((item) => item.projectId === projectId);
      if (!closed) throw new Error('โปรเจกต์นี้ยังเปิดให้เล่นอยู่');
      preview.closed = preview.closed.filter((item) => item !== closed);
      const instance: InstanceSummary = {
        id: `i_${Math.random().toString(36).slice(2, 12).padEnd(10, '0')}`,
        name: closed.title,
        minecraft: closed.minecraft,
        createdAt: new Date().toISOString(),
        origin: { projectId, title: closed.title }
      };
      preview.instances.unshift(instance);
      return instance;
    },
    async versions(loader) {
      await previewWait(400);
      return previewVersions(loader);
    }
  },
  modrinth: {
    // The preview asks Modrinth directly; the desktop app does it from the main process.
    async search(instanceId, kind, query, offset, category) {
      const instance = preview.instances.find((item) => item.id === instanceId);
      if (!instance) throw new Error('ไม่พบ Instance นี้');
      const { loader, version } = instance.minecraft;
      const facets = kind === 'mods'
        ? [['project_type:mod'], [`categories:${loader}`], [`versions:${version}`]]
        : kind === 'resourcepacks' ? [['project_type:resourcepack'], [`versions:${version}`]] : [['project_type:shader'], ['categories:iris']];
      if (category) facets.push([`categories:${category}`]);
      const params = new URLSearchParams({ query, facets: JSON.stringify(facets), limit: '20', offset: String(offset), index: 'relevance' });
      const response = await fetch(`https://api.modrinth.com/v2/search?${params}`);
      if (!response.ok) throw new Error(`Modrinth ตอบกลับผิดพลาด (${response.status})`);
      const body = (await response.json()) as {
        hits: Array<{ project_id: string; slug: string; title: string; author: string; description: string; downloads: number; icon_url?: string }>;
        total_hits: number;
      };
      const installed = new Set((previewContent.get(`${instanceId}:${kind}`) ?? []).map((entry) => entry.name));
      const extension = kind === 'mods' ? '.jar' : '.zip';
      return {
        total: body.total_hits,
        hits: body.hits.map((hit) => {
          previewSlugs.set(hit.project_id, hit.slug);
          return {
            projectId: hit.project_id,
            title: hit.title,
            author: hit.author,
            description: hit.description,
            ...(hit.icon_url ? { iconUrl: hit.icon_url } : {}),
            downloads: hit.downloads,
            installed: installed.has(`${hit.slug}${extension}`)
          };
        })
      };
    },
    async install(instanceId, kind, projectId) {
      await previewWait(900);
      const name = `${previewSlugs.get(projectId) ?? projectId}${kind === 'mods' ? '.jar' : '.zip'}`;
      previewAdd(instanceId, kind, name, 400_000);
      return { installed: [name] };
    }
  },
  logs: {
    async send() {
      return { ok: false, error: { code: 'UPLOAD_FAILED', message: 'This action is available in the BeforeBedtime desktop launcher.' } };
    }
  },
  updater: {
    async getState() {
      const scenario = devScenario();
      if (scenario === 'launcher-update') return { status: 'downloaded', version: '0.5.0' };
      if (scenario === 'launcher-downloading') return { status: 'downloading', version: '0.5.0', percent: 42 };
      return { status: 'idle' };
    },
    async check() {
      return { status: 'idle' };
    },
    async download() {
      return { status: 'idle' };
    },
    async quitAndInstall() {
      return undefined;
    },
    onState() {
      return () => undefined;
    }
  },
  shell: {
    async openExternal(url) {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  }
};

function desktopUnavailable(): { ok: false; error: { code: 'DESKTOP_UNAVAILABLE'; message: string } } {
  return { ok: false, error: { code: 'DESKTOP_UNAVAILABLE', message: 'This action is available in the BeforeBedtime desktop launcher.' } };
}

export function getLauncherApi(): LauncherApi {
  return window.bbtLauncher || fallbackApi;
}

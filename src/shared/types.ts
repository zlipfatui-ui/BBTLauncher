export const NORTHVALE_PROJECT_ID = 'northvale';
export const SAINAM_PROJECT_ID = 'sainam';
/** Projects come from the manifest; ids are lowercase slugs that double as folder names. */
export type ProjectId = string;
const PROJECT_ID_PATTERN = /^[a-z][a-z0-9-]{1,31}$/;

export function isProjectId(value: unknown): value is ProjectId {
  return typeof value === 'string' && PROJECT_ID_PATTERN.test(value);
}

/** Player-made instances; the underscore keeps them out of the dashboard id pattern above. */
const INSTANCE_ID_PATTERN = /^i_[a-z0-9]{10}$/;

export function isInstanceId(value: unknown): value is string {
  return typeof value === 'string' && INSTANCE_ID_PATTERN.test(value);
}

/** A dashboard project or a player instance: anything that has a game folder. */
export function isGameTargetId(value: unknown): value is string {
  return isProjectId(value) || isInstanceId(value);
}

export type InstanceLoader = 'forge' | 'neoforge' | 'fabric';

export interface InstanceMinecraft {
  version: string;
  loader: InstanceLoader;
  loaderVersion: string;
}

export interface InstanceSummary {
  id: string;
  name: string;
  minecraft: InstanceMinecraft;
  createdAt: string;
  /** Set when the player kept a closed dashboard project. */
  origin?: { projectId: string; title: string; artwork?: LauncherProject['artwork'] };
  /** When the player's own background picture was last set; absent without one. */
  background?: string;
}

/** A dashboard project the owner closed or removed that the player still has on disk. */
export interface ClosedProjectSummary {
  projectId: string;
  title: string;
  minecraft: InstanceMinecraft;
  artwork?: LauncherProject['artwork'];
}

export interface InstanceListResult {
  instances: InstanceSummary[];
  closed: ClosedProjectSummary[];
}

export interface CreateInstanceInput {
  name: string;
  loader: InstanceLoader;
  minecraftVersion: string;
  loaderVersion: string;
  /** An optional background picture; main re-encodes it to JPEG. */
  background?: Uint8Array;
}

export interface LoaderVersionList {
  /** Newest first. */
  minecraft: string[];
  loaderVersions: Record<string, { versions: string[]; recommended?: string }>;
}

export interface ModrinthHit {
  projectId: string;
  title: string;
  author: string;
  description: string;
  iconUrl?: string;
  downloads: number;
  installed: boolean;
}

export interface ModrinthSearchResult {
  hits: ModrinthHit[];
  total: number;
}

export interface ModrinthInstallResult {
  /** File names written, the clicked project first. */
  installed: string[];
}

export type ProjectVisibility = 'public' | 'locked';

export type ProjectContentKind = 'mods' | 'resourcepacks' | 'shaderpacks';

/** Modrinth's own "categories" tags per kind (GET /v2/tag/category), most useful first. */
export const modrinthCategories: Record<ProjectContentKind, readonly string[]> = {
  mods: ['optimization', 'utility', 'library', 'adventure', 'technology', 'magic', 'decoration', 'worldgen', 'mobs', 'storage', 'equipment', 'food', 'game-mechanics', 'transportation', 'management', 'economy', 'social', 'minigame', 'cursed'],
  resourcepacks: ['vanilla-like', 'realistic', 'simplistic', 'themed', 'tweaks', 'utility', 'decoration', 'combat', 'modded', 'cursed'],
  shaderpacks: ['vanilla-like', 'semi-realistic', 'realistic', 'fantasy', 'cartoon', 'cursed']
};

/** Modrinth results per page: main's search limit and the renderer's pager. */
export const modrinthPageSize = 20;
export type ProjectContentSource = 'user' | 'managed';
export type ContentDrawerLayout = 'expanded' | 'overlay';

export interface ProjectContentEntry {
  relativePath: string;
  name: string;
  kind: ProjectContentKind;
  source: ProjectContentSource;
  size: number;
  modifiedAt: string;
  enabled: boolean;
  canDelete: boolean;
}

export interface ProjectContentListResult {
  entries: ProjectContentEntry[];
  classificationAvailable: boolean;
}

export type ProjectContentRejectionReason =
  | 'unsupported-type'
  | 'not-file'
  | 'unreadable'
  | 'duplicate-name'
  | 'managed-conflict'
  | 'classification-unavailable'
  | 'already-in-folder';

export interface ProjectContentRejection {
  name: string;
  reason: ProjectContentRejectionReason;
  message: string;
}

export interface ProjectContentImportResult {
  status: 'complete' | 'needs-confirmation';
  imported: ProjectContentEntry[];
  conflicts: string[];
  rejected: ProjectContentRejection[];
}

export interface LauncherManifest {
  schemaVersion: 1;
  generatedAt: string;
  projects: LauncherProject[];
}

export interface LauncherProject {
  id: ProjectId;
  title: string;
  statusText: string;
  /** Hidden projects never reach the launcher; missing means public. */
  visibility?: ProjectVisibility;
  lockedMessage?: string;
  seasonLabel?: string;
  tagline?: string;
  description?: string;
  minecraft: {
    version: string;
    loader: 'forge';
    loaderVersion: string;
    javaMajor: 17;
  };
  artwork: {
    cover: string;
    gallery: string[];
  };
  files: LauncherFile[];
}

export interface LauncherFile {
  path: string;
  url: string;
  sha256: string;
  size: number;
  required: true;
  syncMode?: LauncherFileSyncMode;
}

export type LauncherFileSyncMode = 'required' | 'seed';

export interface LauncherSettings {
  appDirectory: string;
  width: number;
  height: number;
  fullscreen: boolean;
  memoryMb: number;
  selectedProject: ProjectId;
  starMotion: boolean;
}

export interface SystemMemoryInfo {
  totalMb: number;
  maxMb: number;
}

export interface ProjectScreenshotEntry {
  relativePath: string;
  name: string;
  size: number;
  modifiedAt: string;
}

export interface ProjectScreenshotListResult {
  entries: ProjectScreenshotEntry[];
  directoryExists: boolean;
}

export interface ProjectScreenshotReadResult {
  dataUrl: string;
}

export interface SafeMinecraftProfile {
  id: string;
  name: string;
  avatarInitial: string;
  provider: 'microsoft';
}

export type AuthErrorCode =
  | 'AUTH_CANCELLED'
  | 'AUTH_TIMEOUT'
  | 'AUTH_REQUIRED'
  | 'NETWORK_ERROR'
  | 'XBOX_ACCOUNT_REQUIRED'
  | 'XSTS_RESTRICTED'
  | 'MINECRAFT_NOT_OWNED'
  | 'MINECRAFT_APP_NOT_APPROVED'
  | 'AUTH_CONFIG_MISSING'
  | 'SYSTEM_MEMORY_UNAVAILABLE'
  | 'SCREENSHOT_UNAVAILABLE'
  | 'PROJECT_LOCKED'
  | 'DESKTOP_UNAVAILABLE';

export interface AuthState {
  status: 'signed-out' | 'restoring' | 'signed-in';
  profile: SafeMinecraftProfile | null;
}

export type IpcResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: { code: AuthErrorCode; message: string } };

export type LogReportErrorCode = 'NO_LOGS' | 'UNAUTHORIZED' | 'RATE_LIMITED' | 'UPLOAD_FAILED' | 'AUTH_REQUIRED';

export type LogReportResult =
  | { ok: true; value: { id: string; files: string[] } }
  | { ok: false; error: { code: LogReportErrorCode; message: string } };

export interface SyncResult {
  status: 'ready';
  downloaded: number;
  skipped: number;
  totalBytes: number;
  downloadedBytes: number;
}

export type ProjectInstallState = 'install' | 'update' | 'ready';

export interface ProjectStateResult {
  state: ProjectInstallState;
  missing: number;
  changed: number;
  stale: number;
}

export type SyncState =
  | 'checking'
  | 'update-available'
  | 'downloading'
  | 'ready'
  | 'failed';

export interface LaunchResult {
  pid?: number;
}

export type LaunchPhase =
  | 'AUTHENTICATING'
  | 'SYNCING'
  | 'CHECKING_RUNTIME'
  | 'DOWNLOADING_JAVA'
  | 'INSTALLING_MINECRAFT'
  | 'INSTALLING_FORGE'
  | 'DOWNLOADING_LIBRARIES'
  | 'LAUNCHING';

export interface LaunchProgress {
  phase: LaunchPhase;
  percent?: number;
  message: string;
}

export interface ProjectProgressEvent extends LaunchProgress {
  projectId: string;
}

export type ProjectLaunchStatus = 'idle' | 'starting' | 'running' | 'stopping';

export interface ProjectLaunchState {
  status: ProjectLaunchStatus;
  projectId?: string;
  pid?: number;
  startedAt?: string;
}

export type LauncherUpdateStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'error';

export interface LauncherUpdateState {
  status: LauncherUpdateStatus;
  version?: string;
  percent?: number;
  message?: string;
}

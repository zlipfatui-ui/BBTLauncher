import {
  isInstanceId,
  type LaunchProgress,
  type LaunchResult,
  type LauncherManifest,
  type LauncherSettings,
  type SyncResult
} from '../../shared/types.js';
import type { MinecraftSession } from './auth.js';
import { launchInstance, launchProject, type LaunchInstanceOptions, type LaunchProjectOptions } from './launcher.js';
import { assertProjectAvailable } from './project-availability.js';
import { readSystemMemoryInfo } from './system-memory.js';

export interface RunProjectLaunchOptions {
  rootDir: string;
  projectId: string;
  manifest: LauncherManifest;
  settings: LauncherSettings;
  ensureSession: () => Promise<MinecraftSession>;
  sync: () => Promise<SyncResult>;
  launch?: (options: LaunchProjectOptions) => Promise<LaunchResult>;
  onProgress?: (progress: LaunchProgress) => void;
}

export async function runProjectLaunch({
  rootDir,
  projectId,
  manifest,
  settings,
  ensureSession,
  sync,
  launch = launchProject,
  onProgress
}: RunProjectLaunchOptions): Promise<LaunchResult> {
  assertProjectAvailable(projectId);
  readSystemMemoryInfo();
  onProgress?.({
    phase: 'AUTHENTICATING',
    message: 'Refreshing Microsoft and Minecraft session'
  });
  const session = await ensureSession();

  onProgress?.({
    phase: 'SYNCING',
    message: 'Checking project files'
  });
  await sync();

  return launch({
    rootDir,
    projectId,
    manifest,
    settings,
    profile: session.profile,
    minecraftAccessToken: session.accessToken,
    onProgress
  });
}

export interface RunInstanceLaunchOptions {
  rootDir: string;
  instanceId: string;
  settings: LauncherSettings;
  ensureSession: () => Promise<MinecraftSession>;
  launchInstance?: (options: LaunchInstanceOptions) => Promise<LaunchResult>;
  onProgress?: (progress: LaunchProgress) => void;
}

/** Instances belong to the player: no dashboard availability check and no sync. */
export async function runInstanceLaunch({
  rootDir,
  instanceId,
  settings,
  ensureSession,
  launchInstance: launch = launchInstance,
  onProgress
}: RunInstanceLaunchOptions): Promise<LaunchResult> {
  if (!isInstanceId(instanceId)) throw new Error(`Unknown instance: ${instanceId}`);
  readSystemMemoryInfo();
  onProgress?.({
    phase: 'AUTHENTICATING',
    message: 'Refreshing Microsoft and Minecraft session'
  });
  const session = await ensureSession();
  return launch({
    rootDir,
    instanceId,
    settings,
    profile: session.profile,
    minecraftAccessToken: session.accessToken,
    onProgress
  });
}

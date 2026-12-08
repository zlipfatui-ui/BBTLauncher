import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { lstat, mkdir, open, rename, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { LauncherFile, LauncherFileSyncMode, LauncherManifest, SyncResult } from '../../shared/types.js';
import { normalizeProjectFilePath, assertInsideDirectory } from './path-safety.js';
import { rememberFileHash, sha256Files } from './hash.js';
import { loadNative } from './native.js';
import {
  isForbiddenProjectManifestPath,
  isIgnoredPlayerLocalProjectManifestPath,
  isLauncherManagedProjectPath
} from './managed-project-files.js';
import {
  effectiveManagedIndexSyncMode,
  effectiveSyncMode,
  isResourcePackPath,
  readManagedProjectIndex,
  type ManagedProjectIndex,
  type ManagedProjectFileRecord,
  writeManagedProjectIndex
} from './managed-project-index.js';
import {
  retiredSaiNamMigrationPaths,
  shouldBypassExistingProjectSync,
  shouldBypassPackAuthorManifestFile
} from './project-sync-policy.js';

export interface SyncProjectOptions {
  rootDir: string;
  projectId: string;
  manifest: LauncherManifest;
  baseUrl: string;
  fetchImpl?: typeof fetch;
  /** Abandon a download that receives no bytes for this long. */
  stallTimeoutMs?: number;
  /** Pause before retrying a failed download (grows with each attempt). */
  retryDelayMs?: number;
  onProgress?: (progress: { file: string; downloadedBytes: number; totalBytes: number }) => void;
}

function findProject(manifest: LauncherManifest, projectId: string) {
  const project = manifest.projects.find((entry) => entry.id === projectId);
  if (!project) throw new Error(`Project not found in launcher manifest: ${projectId}`);
  return project;
}

interface SyncManifestFile {
  file: LauncherFile;
  path: string;
  syncMode: LauncherFileSyncMode;
}

function syncManifestFiles(rootDir: string, projectId: string, files: LauncherFile[]): SyncManifestFile[] {
  const managedFiles: SyncManifestFile[] = [];
  for (const file of files) {
    const safePath = normalizeProjectFilePath(file.path);
    if (shouldBypassPackAuthorManifestFile(rootDir, projectId, safePath)) continue;
    // Player-owned roots (shaderpacks) only accept seed entries: installed if missing, never overwritten or pruned.
    const playerLocal = isIgnoredPlayerLocalProjectManifestPath(safePath);
    if (playerLocal && file.syncMode !== 'seed') continue;
    if ((!playerLocal && !isLauncherManagedProjectPath(safePath)) || isForbiddenProjectManifestPath(safePath)) {
      throw new Error(`Refusing to sync unmanaged or forbidden project file: ${safePath}`);
    }
    managedFiles.push({
      file,
      path: safePath,
      syncMode: effectiveSyncMode(rootDir, file)
    });
  }
  return managedFiles;
}

function resolveProjectFile(rootDir: string, projectId: string, safePath: string): string {
  // Seed-only player roots were already filtered in syncManifestFiles.
  const managed = isLauncherManagedProjectPath(safePath) || isIgnoredPlayerLocalProjectManifestPath(safePath);
  if (!managed || isForbiddenProjectManifestPath(safePath)) {
    throw new Error(`Refusing to sync unmanaged or forbidden project file: ${safePath}`);
  }
  return assertInsideDirectory(join(rootDir, 'projects', projectId), join(rootDir, 'projects', projectId, safePath));
}

async function isRegularFile(destination: string): Promise<boolean> {
  try {
    const fileStat = await lstat(destination);
    return fileStat.isFile() && !fileStat.isSymbolicLink();
  } catch {
    return false;
  }
}

/** 'verify' means the size matches and only the hash can tell; those are hashed together afterwards. */
async function manifestFileState(
  destination: string,
  file: LauncherFile,
  syncMode: LauncherFileSyncMode,
  disabledDestination?: string,
  previouslySeeded = false
): Promise<'clean' | 'dirty' | 'verify'> {
  if (disabledDestination) {
    if (await isRegularFile(destination)) return 'clean';
    if (await isRegularFile(disabledDestination)) return 'clean';
    return previouslySeeded ? 'clean' : 'dirty';
  }
  if (!existsSync(destination)) return 'dirty';
  const fileStat = await stat(destination);
  if (syncMode === 'seed') return fileStat.isFile() ? 'clean' : 'dirty';
  return fileStat.size === file.size ? 'verify' : 'dirty';
}

async function removeStaleManagedRequiredFiles(
  rootDir: string,
  projectId: string,
  manifestFiles: SyncManifestFile[],
  managedIndex: ManagedProjectIndex
): Promise<void> {
  const projectDir = join(rootDir, 'projects', projectId);
  if (!existsSync(projectDir)) return;

  const expectedFiles = new Set(
    manifestFiles.filter((file) => file.syncMode === 'required').map((file) => file.path)
  );

  for (const localFile of managedIndex.files) {
    if (effectiveManagedIndexSyncMode(rootDir, localFile) === 'required' && !expectedFiles.has(localFile.path)) {
      await rm(assertInsideDirectory(projectDir, join(projectDir, localFile.path)), { force: true });
    }
  }
}

async function removeRetiredSaiNamMigrationFiles(
  rootDir: string,
  projectId: string,
  manifestFiles: SyncManifestFile[]
): Promise<void> {
  const projectDir = join(rootDir, 'projects', projectId);
  if (!existsSync(projectDir)) return;
  const expectedFiles = new Set(manifestFiles.map((file) => file.path));

  for (const retiredPath of retiredSaiNamMigrationPaths(projectId)) {
    const safePath = normalizeProjectFilePath(retiredPath);
    if (expectedFiles.has(safePath)) continue;
    await rm(assertInsideDirectory(projectDir, join(projectDir, safePath)), { force: true });
  }
}

/** A download that makes no progress for this long is abandoned instead of hanging the whole launcher. */
const DOWNLOAD_STALL_MS = 30_000;

const DOWNLOAD_ATTEMPTS = 3;

/** Files downloaded at once by the Rust path; one at a time left most of the line idle. */
const DOWNLOAD_CONCURRENCY = 6;

/** A missing or forbidden file will not fix itself; anything else (network, 5xx, bad bytes) is worth another try. */
function isRetryableDownloadError(error: unknown): boolean {
  return !(error instanceof Error && /HTTP 4\d\d/.test(error.message));
}

/** Streams a response to disk, hashing as it goes so large mods are never held in memory. */
async function downloadVerified(
  fetchImpl: typeof fetch,
  requestUrl: string,
  file: LauncherFile,
  tempPath: string,
  stallMs: number,
  onBytes: (bytes: number) => void
): Promise<number> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const arm = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => controller.abort(), stallMs);
  };
  await mkdir(dirname(tempPath), { recursive: true });
  const hash = createHash('sha256');
  let received = 0;
  try {
    arm();
    const response = await fetchImpl(requestUrl, { signal: controller.signal });
    if (!response.ok) throw new Error(`Failed to download ${file.path}: HTTP ${response.status}`);
    const handle = await open(tempPath, 'w');
    try {
      if (response.body) {
        const reader = response.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          arm();
          hash.update(value);
          await handle.write(value);
          received += value.byteLength;
          onBytes(value.byteLength);
        }
      }
    } finally {
      await handle.close();
    }
  } catch (error) {
    await rm(tempPath, { force: true });
    if (controller.signal.aborted) throw new Error(`Download stalled: ${file.path}`);
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (received !== file.size || hash.digest('hex').toUpperCase() !== file.sha256.toUpperCase()) {
    await rm(tempPath, { force: true });
    throw new Error(`Downloaded file failed SHA256 verification: ${file.path}`);
  }
  return received;
}

export async function syncProject({
  rootDir,
  projectId,
  manifest,
  baseUrl,
  fetchImpl,
  stallTimeoutMs = DOWNLOAD_STALL_MS,
  retryDelayMs = 1000,
  onProgress
}: SyncProjectOptions): Promise<SyncResult> {
  const project = findProject(manifest, projectId);
  if (shouldBypassExistingProjectSync(rootDir, projectId)) {
    return {
      status: 'ready',
      downloaded: 0,
      skipped: 0,
      totalBytes: 0,
      downloadedBytes: 0
    };
  }
  let skipped = 0;
  const pendingFiles: Array<{ file: LauncherFile; path: string; syncMode: LauncherFileSyncMode; destination: string }> = [];
  const manifestFiles = syncManifestFiles(rootDir, projectId, project.files);
  // A deleted project is a reinstall: its old seed history must not suppress
  // resource packs which no longer exist alongside the rest of the pack.
  const hasProjectDirectory = existsSync(join(rootDir, 'projects', projectId));
  const managedIndex = hasProjectDirectory
    ? await readManagedProjectIndex(rootDir, projectId)
    : { version: 1 as const, files: [] };
  if (!hasProjectDirectory) await writeManagedProjectIndex(rootDir, projectId, []);
  const previouslyManagedPaths = new Set(managedIndex.files.map((file) => file.path));

  const checks: Array<(typeof pendingFiles)[number] & { state: 'clean' | 'dirty' | 'verify' }> = [];
  for (const { file, path: safePath, syncMode } of manifestFiles) {
    const destination = resolveProjectFile(rootDir, projectId, safePath);
    const isResourcePack = isResourcePackPath(safePath);
    const disabledDestination = isResourcePack
      ? assertInsideDirectory(
          join(rootDir, 'projects', projectId),
          join(rootDir, 'projects', projectId, `${safePath}.disabled`)
        )
      : undefined;
    const state = await manifestFileState(
      destination,
      file,
      syncMode,
      disabledDestination,
      isResourcePack && previouslyManagedPaths.has(safePath)
    );
    checks.push({ file, path: safePath, syncMode, destination, state });
  }
  const toVerify = checks.filter((check) => check.state === 'verify');
  const hashes = await sha256Files(toVerify.map((check) => check.destination));
  toVerify.forEach((check, index) => {
    check.state = hashes[index] === check.file.sha256.toUpperCase() ? 'clean' : 'dirty';
  });
  for (const { state, ...entry } of checks) {
    if (state === 'clean') skipped += 1;
    else pendingFiles.push(entry);
  }

  const totalBytes = pendingFiles.reduce((total, entry) => total + entry.file.size, 0);
  let downloaded = 0;
  let downloadedBytes = 0;
  const tempPathFor = (safePath: string) =>
    assertInsideDirectory(join(rootDir, 'tmp'), join(rootDir, 'tmp', projectId, safePath));
  // An injected fetch (tests) keeps the JavaScript loop; otherwise Rust downloads when its module is built.
  const native = fetchImpl || !pendingFiles.length ? null : loadNative();

  if (native) {
    let finished = false;
    await native.downloadFiles(
      pendingFiles.map(({ file, path: safePath, destination }) => ({
        url: new URL(file.url, baseUrl).toString(),
        tempPath: tempPathFor(safePath),
        destination,
        size: file.size,
        sha256: file.sha256,
        label: file.path
      })),
      { concurrency: DOWNLOAD_CONCURRENCY, stallMs: stallTimeoutMs, attempts: DOWNLOAD_ATTEMPTS, retryDelayMs },
      // Events still queued from Rust's threads are dropped, so progress never moves back after the final 100%.
      (progress) => { if (!finished) onProgress?.({ ...progress, totalBytes }); }
    );
    finished = true;
    for (const { file, destination } of pendingFiles) await rememberFileHash(destination, file.sha256);
    downloaded = pendingFiles.length;
    downloadedBytes = totalBytes;
    onProgress?.({ file: pendingFiles[pendingFiles.length - 1].file.path, downloadedBytes, totalBytes });
  } else {
    for (const { file, path: safePath, destination } of pendingFiles) {
      const requestUrl = new URL(file.url, baseUrl).toString();
      const tempPath = tempPathFor(safePath);
      for (let attempt = 1; ; attempt += 1) {
        let attemptBytes = 0;
        try {
          await downloadVerified(fetchImpl ?? fetch, requestUrl, file, tempPath, stallTimeoutMs, (bytes) => {
            attemptBytes += bytes;
            downloadedBytes += bytes;
            onProgress?.({ file: file.path, downloadedBytes, totalBytes });
          });
          break;
        } catch (error) {
          downloadedBytes -= attemptBytes;
          if (attempt >= DOWNLOAD_ATTEMPTS || !isRetryableDownloadError(error)) throw error;
          await new Promise((resolve) => setTimeout(resolve, retryDelayMs * attempt));
        }
      }

      await mkdir(dirname(destination), { recursive: true });
      await rm(destination, { force: true });
      await rename(tempPath, destination);
      await rememberFileHash(destination, file.sha256);

      downloaded += 1;
    }
  }

  await removeStaleManagedRequiredFiles(rootDir, projectId, manifestFiles, managedIndex);
  await removeRetiredSaiNamMigrationFiles(rootDir, projectId, manifestFiles);

  const indexRecords: ManagedProjectFileRecord[] = [];
  for (const { file, path: safePath, syncMode } of manifestFiles) {
    const destination = resolveProjectFile(rootDir, projectId, safePath);
    const isResourcePack = isResourcePackPath(safePath);
    const disabledDestination = isResourcePack
      ? assertInsideDirectory(
          join(rootDir, 'projects', projectId),
          join(rootDir, 'projects', projectId, `${safePath}.disabled`)
        )
      : undefined;
    const preserveResourcePackSeed = isResourcePack && (
      previouslyManagedPaths.has(safePath) || Boolean(disabledDestination && await isRegularFile(disabledDestination))
    );
    if (existsSync(destination) || preserveResourcePackSeed) {
      indexRecords.push({
        path: safePath,
        syncMode,
        sha256: file.sha256,
        size: file.size
      });
    }
  }
  await writeManagedProjectIndex(rootDir, projectId, indexRecords);

  return {
    status: 'ready',
    downloaded,
    skipped,
    totalBytes,
    downloadedBytes
  };
}

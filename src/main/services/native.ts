import { createRequire } from 'node:module';

export interface NativeDownloadJob { url: string; tempPath: string; destination: string; size: number; sha256: string; label: string }
export interface NativeDownloadOptions { concurrency: number; stallMs: number; attempts: number; retryDelayMs: number }
export interface BbtNative {
  hashFiles(paths: string[]): Promise<string[]>;
  downloadFiles(jobs: NativeDownloadJob[], options: NativeDownloadOptions,
    onProgress: (progress: { file: string; downloadedBytes: number }) => void): Promise<void>;
}

let loaded: BbtNative | null | undefined;

/** The Rust module (native/), or null when it is not built or cannot load: callers then use the JavaScript path. */
export function loadNative(): BbtNative | null {
  if (loaded === undefined) {
    try {
      loaded = createRequire(import.meta.url)('../../../native/bbt_native.node') as BbtNative;
    } catch {
      loaded = null;
    }
  }
  return loaded;
}

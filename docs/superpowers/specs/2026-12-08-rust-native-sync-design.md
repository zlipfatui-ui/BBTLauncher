# Rust Native Sync Module Design

## Intent

The owner wants the launcher to use fewer resources by mixing Rust into it. Measurements of 0.4.6 show the heavy work is checking and downloading pack files, not idle use:

| Measured on 0.4.6 (i3-12100F, SATA SSD, ~3.5-4 MB/s internet) | Value |
|---|---|
| Idle RAM, all 4 processes (Task Manager memory) | ~115 MB |
| Installer / installed size | 109 MB / 358 MB |
| Pack check when the launcher opens (Northvale, 695 MB hashed) | 6.2 s cold disk, 1.1-1.5 s warm, 1.3 s CPU |
| Full Northvale sync over the internet (185 files, 714 MB) | 13.6 min (0.92 MB/s), 16 s CPU |
| Same sync from a local mirror (no internet in the number) | 3.6-10 s, ~4 s CPU |

Every launcher start and project switch re-hashes the whole selected pack because the hash cache lives only in memory. Downloads run one file at a time, so a sync uses about a quarter of the line. Progress is sent to the UI on every received chunk.

## Approaches

- **A. Move to Tauri 2.** Rust backend on WebView2. Biggest cut in installer size (109 to ~25 MB) and some idle RAM (estimated 30-60 MB), but rewrites ~5,000 lines of main process, Minecraft/Forge install, Microsoft login and auto-update. Not chosen.
- **B. Keep Electron, add a Rust native module (napi-rs) for the heavy work.** Chosen by the owner: it targets the measured hotspots with low risk and leaves the UI alone.

## Goals

- Opening the launcher does not re-hash files that have not changed since they were last verified.
- Hashing runs in Rust one file at a time on one background thread, off the Electron main thread (parallel reads measured slower on a hard disk).
- Downloads run in Rust, several files at once, hashed while downloading, with today's checks: size and SHA-256 verification, 30 s stall timeout, 3 attempts with growing delay, no retry on HTTP 4xx, same error messages.
- If the Rust module cannot load, today's JavaScript path runs unchanged.

## Non-goals

- Idle RAM and installer size (direction A).
- Minecraft, Forge and Java install (`@xmcl`), Microsoft login, auto-update, Java runtime unzip (one-time).
- Any renderer change. No file under `src/renderer` is touched.

## Anti-goals

- A synced file accepted without SHA-256 verification.
- Rust writing outside the project folder: TypeScript keeps building and checking every path (`assertInsideDirectory`) and hands Rust only checked absolute paths.
- `npm test` or `npm run dev` needing Rust: the module is optional at dev time and its tests skip when it is not built.

## Design

### Rust crate `native/` (cdylib `bbt_native`, napi 2)

- `hashFiles(paths: string[]): Promise<string[]>`: uppercase SHA-256 hex in input order, `sha2` (uses SHA-NI when the CPU has it), one file at a time on one background thread, rejects naming the file on an I/O error.
- `downloadFiles(jobs, options, onProgress): Promise<void>`: a job is `{ url, tempPath, destination, size, sha256, label }`. Each job streams to `tempPath` while hashing, verifies size and hash, then replaces `destination` (create parent, remove old, rename), the same order as `sync.ts` today, so finished files stay in place if a later one fails. Options: concurrency (6), stall timeout, attempts, retry delay. The first permanent failure stops new jobs and rejects. `onProgress({ file, downloadedBytes })` at most about 10 times a second. HTTP via `reqwest` with Windows' own TLS (SChannel) and `tokio`.
- Built by `npm run build:native` (`cargo build --release`, copied to `native/bbt_native.node`), which `npm run build` runs first. electron-builder ships `native/*.node` unpacked from the asar.

### TypeScript

- `services/native.ts` loads the module once with `createRequire`; any load failure returns `null` (JavaScript fallback).
- `hash.ts`: new `sha256Files(paths)` batches misses through Rust (or the existing stream hash). The cache keeps today's key (size and mtime) and is persisted to `<launcher root>/metadata/file-hashes.json` (atomic write after a batch that added entries; missing or corrupt file means an empty cache). A persisted entry is trusted for 7 days, then the file is hashed again, so a damaged file with an unchanged size and mtime is still caught within a week. (Windows change time was tried as an extra key: a same-size rewrite did not move it.) `index.ts` points the cache at that file at startup; tests and other callers keep the in-memory cache. `rememberFileHash(path, sha256)` records a file right after a verified download, so the check after a sync does not re-read the pack.
- `project-state.ts` and `sync.ts` collect the files that need hashing and hash them in one batch, then make the same decisions as today.
- `sync.ts` downloads through Rust when the module is present and no `fetchImpl` was injected; tests that inject `fetch` keep the JavaScript loop.

### Tests

- Vitest drives the built module itself (no separate cargo tests): Rust/JS hash parity, persisted cache reuse, expiry and invalidation on size or mtime change, Rust download against a local HTTP server (good file, wrong hash rejected, 404 not retried, stall). Tests that need the module skip when it is not built.
- Existing tests pass unchanged.

### Measuring after

Same scripts and machine as the baseline: idle RAM (packaged build), installer size, pack check cold and warm, second launcher start with the persisted cache, full sync from the local mirror and over the internet.

## Left to the builder

- Hash thread count after measuring HDD and SSD (parallel reads can slow a hard disk).
- Progress throttle interval.

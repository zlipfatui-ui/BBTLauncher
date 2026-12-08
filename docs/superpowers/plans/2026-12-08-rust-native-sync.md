# Rust Native Sync Module Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move pack hashing and downloading into a Rust napi-rs module and persist verified hashes, so opening the launcher and syncing a pack cost less disk, CPU and time.

**Architecture:** A `native/` cdylib crate exposes `hashFiles` and `downloadFiles` to the Electron main process. TypeScript keeps all policy and path checks; `hash.ts` batches cache misses through Rust and persists its cache; `sync.ts` hands checked download jobs to Rust. When the module is missing, the existing JavaScript code runs.

**Tech Stack:** Rust 1.100 (MSVC), napi 2 + napi-derive 2 + napi-build 2, sha2 0.10, reqwest 0.12 (`native-tls`, SChannel), tokio 1; TypeScript, Vitest 3, Electron 37.10.3.

**Spec:** `docs/superpowers/specs/2026-12-08-rust-native-sync-design.md`

## Global Constraints

- Work only in the worktree `D:\BeforeBedtime Remake\BBTLauncher\.worktrees\rust-native`, branch `feat/rust-native`. Never touch the main checkout, `src/renderer/**`, or the dev server on port 5173.
- No commits until the owner asks. Each task ends with a checkpoint (tests green), not a commit.
- No new npm dependencies. `node_modules` in the worktree is a junction to the main checkout: never run `npm install` there.
- `npm test` and `npm run dev` must work without Rust; tests that need the module use `describe.skipIf(!loadNative())`.
- Download behavior and error messages stay exactly as in `sync.ts`: `Failed to download <path>: HTTP <status>`, `Download stalled: <path>`, `Downloaded file failed SHA256 verification: <path>`; 3 attempts, delay `retryDelayMs * attempt`, no retry on HTTP 4xx, default stall 30 000 ms.
- Download concurrency 6. Progress callback at most every 100 ms plus one final call.
- Hash cache file `<launcher root>/metadata/file-hashes.json`, key = absolute path + size + mtimeMs, entry trusted for 7 days.
- Hashes are uppercase hex everywhere.

## Review Focus

- Non-ASCII file names (Northvale ships `mods/【rojiura】forge1.20.1非官方重制版.jar`): Rust must hash and download them; the Task 1 and Task 4 tests use a Thai/CJK file name.
- A failure in the middle of a parallel sync: files that finished stay in place, the failing file's temp is removed, the old destination is untouched, and the next sync downloads only what is left; Task 4 tests a 404 on one of two files.
- A server that stalls after the headers: must reject with `Download stalled`, not hang; Task 4 tests it with `stallTimeoutMs: 200`.
- A hard disk: parallel hashing can be slower than one stream; Task 5 measures 1 vs 4 threads on D: (HDD) and C: (SSD) and fixes the thread count.
- A missing or unloadable `.node` (dev without `build:native`, wrong arch): `loadNative()` returns `null` and every existing test still passes; Task 1 runs the full suite with the module absent before building it.

---

### Task 1: Rust crate with `hashFiles`, loader, build script

**Files:**
- Create: `native/Cargo.toml`, `native/build.rs`, `native/src/lib.rs`
- Create: `src/main/services/native.ts`, `src/main/services/native.test.ts`
- Modify: `package.json` (scripts), `.gitignore`

**Interfaces:**
- Produces (Rust, JS names): `hashFiles(paths: string[]): Promise<string[]>` - uppercase SHA-256 per path in input order; rejects with a message containing the failing path. Runs one file at a time off the JS thread (napi `AsyncTask`), 1 MiB reads.
- Produces (TS, `native.ts`):
  ```ts
  export interface NativeDownloadJob { url: string; tempPath: string; destination: string; size: number; sha256: string; label: string }
  export interface NativeDownloadOptions { concurrency: number; stallMs: number; attempts: number; retryDelayMs: number }
  export interface BbtNative {
    hashFiles(paths: string[]): Promise<string[]>;
    downloadFiles(jobs: NativeDownloadJob[], options: NativeDownloadOptions,
      onProgress: (progress: { file: string; downloadedBytes: number }) => void): Promise<void>;
  }
  export function loadNative(): BbtNative | null
  ```
  `loadNative` requires `../../../native/bbt_native.node` via `createRequire(import.meta.url)` once and caches the result; any error gives `null`.
- Produces (npm): `build:native` = `cargo build --release --manifest-path native/Cargo.toml` then copy `native/target/release/bbt_native.dll` to `native/bbt_native.node`; `build` runs `build:native` first.

- [ ] **Step 1: Write `native.test.ts`** with `describe.skipIf(!loadNative())('Rust native module')`:
  - `it('hashes like node:crypto')`: files `empty.bin` (0 bytes), `ไฟล์【mod】.jar` (`'abc'`), `big.bin` (`'x'.repeat(3 * 1024 * 1024 + 7)`); `expect(await native.hashFiles(paths)).toEqual(paths.map(nodeSha256Upper))`; `'abc'` must equal `BA7816BF8F01CFEA414140DE5DAE2223B00361A396177A9CB410FF61F20015AD`.
  - `it('rejects naming the missing file')`: `await expect(native.hashFiles([missing])).rejects.toThrow(missing)`.
- [ ] **Step 2: Run the whole suite with no module built**: `npx vitest run` - all existing tests pass, the new suite is skipped.
- [ ] **Step 3: Implement the crate, `native.ts`, scripts and `.gitignore`** (`native/target/`, `native/*.node`). Release profile: `lto = true`, `codegen-units = 1`, `strip = true`.
- [ ] **Step 4: Build and test**: `npm run build:native && npx vitest run src/main/services/native.test.ts` - both tests PASS.
- [ ] **Step 5: Checkpoint** (no commit).

### Task 2: Batch hashing and persisted cache in `hash.ts`

**Files:**
- Modify: `src/main/services/hash.ts`, `src/main/services/hash.test.ts`, `src/main/index.ts` (one line after `const launcherRoot`)

**Interfaces:**
- Consumes: `loadNative()` from Task 1.
- Produces (`hash.ts`):
  ```ts
  export function sha256Files(paths: string[]): Promise<string[]>       // cache, then native or the existing stream hash for misses
  export function sha256File(path: string): Promise<string>             // = sha256Files([path])[0]
  export function useHashCacheFile(file: string): void                  // enable persistence; loaded lazily once
  export function rememberFileHash(path: string, sha256: string): Promise<void>
  export function flushHashCache(): Promise<void>                       // resolves when pending writes are on disk
  export function clearHashCache(): void                                // test hook: empties memory, forgets the file
  ```
  File format: `{ "version": 1, "files": { "<abs path>": { "size", "mtimeMs", "sha256", "checkedAt" } } }`; written to a temp name then renamed; a parse error or missing file is an empty cache. Keep `MAX_CACHED = 20_000`.

- [ ] **Step 1: Add tests to `hash.test.ts`** (existing two tests stay unchanged):
  - `it('reuses hashes saved by an earlier launcher run')`: `useHashCacheFile(cache)`, hash `mod.jar`, `await flushHashCache()`, rewrite the saved entry's `sha256` to `'FROMDISK'`, `clearHashCache()`, `useHashCacheFile(cache)`, expect `sha256File(file)` to be `'FROMDISK'`.
  - `it('ignores a corrupt cache file')`: cache file contains `'{not json'`, expect the real hash.
  - `it('trusts a remembered download without reading it')`: `await rememberFileHash(file, 'abc')`, expect `sha256File(file)` to be `'ABC'`.
  - `it('re-hashes an entry older than 7 days')`: `vi.useFakeTimers({ toFake: ['Date'] })`, hash, rewrite content keeping size and mtime, `vi.setSystemTime(Date.now() + 7 * 24 * 3600 * 1000 + 1)`, expect the new hash; restore timers.
- [ ] **Step 2: Run** `npx vitest run src/main/services/hash.test.ts` - new tests FAIL (functions missing).
- [ ] **Step 3: Implement** the interface above; add `useHashCacheFile(join(launcherRoot, 'metadata', 'file-hashes.json'))` in `index.ts`.
- [ ] **Step 4: Run** `npx vitest run src/main/services/hash.test.ts src/main/services/game-directory.test.ts` - PASS (with and without the module: temporarily rename `native/bbt_native.node` to check the JS path, then restore).
- [ ] **Step 5: Checkpoint.**

### Task 3: One batched hash per check in `project-state.ts` and `sync.ts`

**Files:**
- Modify: `src/main/services/project-state.ts:85-112`, `src/main/services/sync.ts:47-52,99-118,237-264,265-293`
- Test: `src/main/services/sync.test.ts`

**Interfaces:**
- Consumes: `sha256Files`, `rememberFileHash` from Task 2.
- `inspectProjectState`: files that exist, are regular and match size go into one `sha256Files` call; counts (`missing`, `changed`, `stale`) unchanged.
- `syncProject`: `isManifestFileClean` becomes a state check returning `'clean' | 'dirty' | 'verify'`; `'verify'` paths are hashed in one `sha256Files` call; `pendingFiles` keeps manifest order. After each successful rename in the JavaScript download loop, `await rememberFileHash(destination, file.sha256)`.

- [ ] **Step 1: Add `it('remembers downloaded files so the next check does not re-read them')`** to `sync.test.ts`: sync one file with `fetchImpl` returning `'northvale mod bytes'`; overwrite the destination with same-length different bytes and restore its mtime; expect `inspectProjectState(...).state` to be `'ready'` (served from the remembered hash).
- [ ] **Step 2: Run** `npx vitest run src/main/services/sync.test.ts` - new test FAILS (state is `'update'`).
- [ ] **Step 3: Implement** the batching and `rememberFileHash` call.
- [ ] **Step 4: Run** `npx vitest run src/main/services` - all PASS.
- [ ] **Step 5: Checkpoint.**

### Task 4: Rust `downloadFiles` and the native path in `sync.ts`

**Files:**
- Modify: `native/Cargo.toml`, `native/src/lib.rs`, `src/main/services/sync.ts`, `src/main/services/native.test.ts`

**Interfaces:**
- Consumes: `NativeDownloadJob`, `NativeDownloadOptions`, `loadNative` (Task 1); `rememberFileHash` (Task 2).
- Rust `downloadFiles(jobs, options, onProgress): Promise<void>` (`#[napi] async fn`, tokio, `reqwest::Client` with user agent `bbt-launcher`): workers take jobs in order; per job and attempt: create temp parent, `GET`, non-2xx is `Failed to download <label>: HTTP <status>`, each `chunk()` wrapped in `tokio::time::timeout(stallMs)` (timeout is `Download stalled: <label>`), write and hash, then check size and hash (`Downloaded file failed SHA256 verification: <label>`); on any error remove temp and subtract that attempt's bytes from the shared counter. After verification: create destination parent, remove destination (ignore not found), rename temp to destination. The first permanent error stops further jobs and is the rejection. Progress `{ file: label, downloadedBytes }` from a shared atomic, throttled to 100 ms, plus a final call.
- `syncProject`: drop the `fetchImpl = fetch` default; `const native = fetchImpl ? null : loadNative()`. With `native` and pending files, call `downloadFiles` with temp paths from the existing `assertInsideDirectory(join(rootDir, 'tmp'), ...)`, `concurrency: 6`, `stallMs: stallTimeoutMs`, `attempts: DOWNLOAD_ATTEMPTS`, `retryDelayMs`; map progress to `onProgress({ file, downloadedBytes, totalBytes })`; then `rememberFileHash` for each pending file and set `downloaded`/`downloadedBytes` to the pending totals. Otherwise the existing loop with `fetchImpl ?? fetch`.

- [ ] **Step 1: Add to `native.test.ts`** a local `node:http` server fixture and, calling `syncProject` without `fetchImpl` and with `baseUrl` = the server:
  - `it('downloads every file in parallel and reports progress to the total')`: 3 files including `mods/ไฟล์【mod】.jar`; result `{ downloaded: 3 }`, files' bytes match, last progress `downloadedBytes === totalBytes`.
  - `it('keeps finished files when one file is missing on the server')`: second file 404 → rejects `/HTTP 404/`, server saw one request for it, first file present, `tmp` has no leftover for the failed file.
  - `it('rejects a wrong hash and leaves the old file untouched')`.
  - `it('abandons a stalled download')`: server writes headers then nothing; `stallTimeoutMs: 200`, `retryDelayMs: 0` → `/Download stalled/`.
  - `it('retries a 503 and then succeeds')`: two 503s then bytes → resolves, 3 requests.
- [ ] **Step 2: Run** `npx vitest run src/main/services/native.test.ts` - new tests FAIL (`downloadFiles` missing).
- [ ] **Step 3: Implement** the Rust function and the `sync.ts` branch.
- [ ] **Step 4: Run** `npm run build:native && npm test` - all PASS.
- [ ] **Step 5: Checkpoint.**

### Task 5: Package, measure, run the real launcher

**Files:**
- Modify: `package.json` (`build.files` += `native/bbt_native.node`, `build.asarUnpack` = `["native/bbt_native.node"]`)
- Modify: `native/src/lib.rs` (hash thread count, only if the measurement says so)

- [ ] **Step 1: Hash threads**: time `hashFiles` over the D:\bbt-bench\net Northvale copy (HDD) and the installed Northvale (SSD), cold and warm, with 1 and 4 threads. Keep 4 unless the HDD cold time gets worse; then use 2.
- [ ] **Step 2: Package** with a physical `node_modules` copy (the release script refuses junctions) using electron-builder `--dir` into a scratch folder; check `resources/app.asar.unpacked/native/bbt_native.node` exists and that `loadNative()` returns the module under the packaged exe.
- [ ] **Step 3: Measure after** with the baseline scripts: idle RAM, installer size, verify cold/warm, second-start verify with the persisted cache, local-mirror sync, internet sync.
- [ ] **Step 4: Real launcher**: run it, let it check Northvale, sync a missing file, launch Minecraft, confirm the game window starts, stop it.
- [ ] **Step 5: Before/after table** in the side-session notes and the final report. Checkpoint; ask the owner before any commit.

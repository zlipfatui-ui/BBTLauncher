# Custom Instances Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Players create their own Minecraft instances (Forge, NeoForge or Fabric), fill them from Modrinth, delete them, and keep closed dashboard projects as instances. Dashboard projects become "Featured".

**Architecture:** Instances live in `<game folder>/instances/<id>/` with an `instance.json`. They reuse the project pipeline: the content drawer, screenshots and launch progress map an id to its folder through `gameFolderFor`. Launch goes from Forge-only to three loaders, and Java from 17-only to 17/21/25. All network and file work runs in main, behind validated IPC. The approved spike UI becomes product code.

**Tech Stack:** Electron 37, React 19, Vite, vitest, TypeScript, `@xmcl/installer` 2.9.8 and `@xmcl/core`, `extract-zip`.

**Spec:** `docs/superpowers/specs/2026-12-08-custom-instances-design.md`

## Global Constraints

- No new npm dependency without asking the owner.
- Windows x64 only, like today's managed Java.
- Minecraft releases from 1.17 up, including year-numbered ones (26.x). NeoForge from 1.20.2 up (`net.neoforged:neoforge` artifact only).
- Java comes from `https://aka.ms/download-jdk/microsoft-jdk-<major>-windows-x64.zip`, checked against its `.sha256sum.txt`, and installs to `runtimes/microsoft-jdk-<major>-x64`. Majors are 17, 21 and 25. Featured projects keep Java 17.
- An instance id is `i_` followed by 10 characters from `[a-z0-9]`. Its folder is `instances/<id>/` and holds `instance.json`.
- An instance name is 1–40 characters after trimming (counted as code points), with no control characters.
- Modrinth downloads come only from `https://cdn.modrinth.com/`, checked by size and SHA-512. One click installs at most 30 files. The User-Agent is `BeforeBedtime-Launcher/<launcher version>`.
- Design A look and motion rules apply: animate only transform and opacity, no live blur on dialogs, and no native `<select>` popups. UI text is short Thai.
- `npm test` passes with `BBT_UNLOCK_PROJECTS` unset.
- No commits. The owner commits when they say so. Never stage the unlock hunks in `manifest-client.ts` and `project-availability.ts`, or the untracked `scripts/check-bbt-folder.cmd`, `scripts/diagnose-game-folder.ps1`, `scripts/folder-check-readme.txt` and `.claude/`.

## Review Focus

1. **Offline:** an instance that is already installed launches with no network. Main does not refresh the manifest, does not fetch version lists, and does not fetch from Mojang. Tested in Task 5 (`launchInstance makes no network call when the runtime is complete`), and the handler in Task 7 skips the manifest for instance ids.
2. **Minecraft is running** while the player deletes, keeps or installs content: Windows locks the files. The action must stop with "Stop Minecraft…" and leave every file where it was. Tested in Task 2 (`keepClosedProject leaves the folder in place when the rename fails`), and Task 7 guards those handlers with `assertProjectGameStopped`.
3. **Thai, emoji and long names:** Thai and emoji are accepted, and the limit counts characters, not bytes. Tested in Task 2 (`validateInstanceName`).
4. **The player moves the game folder:** `instances/` goes with it. Tested in Task 1 (`copies instances to the new game folder`).
5. **The manifest fetch failed:** nothing shows as closed, and no folder is offered for keep or trash. Tested in Task 2 (`nothing is closed without a manifest`).

---

### Task 1: Instance ids, folder helper, settings and game-folder move

**Files:**
- Modify: `src/shared/types.ts`
- Create: `src/main/services/instances.ts` (this task adds only the id helpers and `gameFolderFor`)
- Modify: `src/main/services/settings.ts:48`, `src/main/services/game-directory.ts:7`
- Test: `src/main/services/instances.test.ts`, `src/main/services/settings.test.ts`, `src/main/services/game-directory.test.ts`

**Interfaces:**
- Produces (shared):
  - `type InstanceLoader = 'forge' | 'neoforge' | 'fabric'`
  - `isInstanceId(value: unknown): value is string`
  - `isGameTargetId(value: unknown): value is string`, true for a project id or an instance id
  - `interface InstanceMinecraft { version: string; loader: InstanceLoader; loaderVersion: string }`
  - `interface InstanceSummary { id: string; name: string; minecraft: InstanceMinecraft; createdAt: string; origin?: { projectId: string; title: string; artwork?: LauncherProject['artwork'] } }`
  - `interface ClosedProjectSummary { projectId: string; title: string; minecraft: InstanceMinecraft; artwork?: LauncherProject['artwork'] }`
  - `interface InstanceListResult { instances: InstanceSummary[]; closed: ClosedProjectSummary[] }`
  - `interface CreateInstanceInput { name: string; loader: InstanceLoader; minecraftVersion: string; loaderVersion: string }`
  - `interface LoaderVersionList { minecraft: string[]; loaderVersions: Record<string, { versions: string[]; recommended?: string }> }`
  - `interface ModrinthHit { projectId: string; title: string; author: string; description: string; iconUrl?: string; downloads: number; installed: boolean }`
  - `interface ModrinthSearchResult { hits: ModrinthHit[]; total: number }`
  - `interface ModrinthInstallResult { installed: string[] }`
- Produces (main, `instances.ts`):
  - `newInstanceId(): string`
  - `gameFolderFor(rootDir: string, id: string): string`

- [ ] **Step 1: Write the failing tests**

```ts
// instances.test.ts
it('accepts only i_ plus 10 lowercase letters or digits', () => {
  expect(isInstanceId('i_k3v9q2m7xa')).toBe(true);
  for (const bad of ['sainam', 'i_ABCDEFGHIJ', 'i_short', 'i_k3v9q2m7xa/..', 'i_k3v9q2m7xab']) expect(isInstanceId(bad)).toBe(false);
});
it('newInstanceId returns a valid id', () => expect(isInstanceId(newInstanceId())).toBe(true));
it('gameFolderFor maps ids to their folder', () => {
  expect(gameFolderFor(root, 'i_k3v9q2m7xa')).toBe(join(root, 'instances', 'i_k3v9q2m7xa'));
  expect(gameFolderFor(root, 'sainam')).toBe(join(root, 'projects', 'sainam'));
  expect(() => gameFolderFor(root, '../x')).toThrow();
});
// settings.test.ts
it('keeps an instance id as the selected project', ...);   // normalizeSettings → selectedProject === 'i_k3v9q2m7xa'
// game-directory.test.ts
it('copies instances to the new game folder', ...);        // instances/i_k3v9q2m7xa/instance.json exists in the new root
```

- [ ] **Step 2: Run the tests and see them fail**

Run: `npx vitest run src/main/services/instances.test.ts src/main/services/settings.test.ts src/main/services/game-directory.test.ts`
Expected: FAIL. `isInstanceId` is not exported, `selectedProject` falls back to `sainam`, and `instances/` is not copied.

- [ ] **Step 3: Implement**

Add the types and `isInstanceId` (`/^i_[a-z0-9]{10}$/`) to `types.ts`. In `instances.ts`, `newInstanceId` uses `crypto.randomBytes`, with each byte mod 36 picking from `[a-z0-9]`. `gameFolderFor` returns `join(rootDir, 'instances' | 'projects', id)` through `assertInsideDirectory`, and throws for any other id shape. `settings.ts` uses `isGameTargetId`. `game-directory.ts` adds `'instances'` to `gameDataEntries`.

- [ ] **Step 4: Run the tests and see them pass**

Run: the Step 2 command. Expected: PASS.

### Task 2: Instance store

**Files:**
- Modify: `src/main/services/instances.ts`
- Test: `src/main/services/instances.test.ts`

**Interfaces:**
- Consumes: Task 1 types and `gameFolderFor`.
- Produces:
  - `interface InstanceRecord extends InstanceSummary { modrinth: Record<string, { versionId: string; path: string }> }`
  - `validateInstanceName(name: unknown): string`, which returns the trimmed name or throws `Error('ชื่อ Instance ต้องยาว 1–40 ตัวอักษร')`
  - `readInstance(rootDir: string, id: string): Promise<InstanceRecord>`, which throws if the file is missing or invalid
  - `writeInstance(rootDir: string, record: InstanceRecord): Promise<void>`, which writes atomically (`.tmp` then rename)
  - `createInstance(rootDir: string, input: CreateInstanceInput, now?: Date): Promise<InstanceSummary>`. The caller has already checked versions (Task 3).
  - `listInstances(rootDir: string, manifest: LauncherManifest | null): Promise<InstanceListResult>`
  - `writeProjectSnapshots(rootDir: string, manifest: LauncherManifest): Promise<void>`
  - `keepClosedProject(rootDir: string, projectId: string, manifest: LauncherManifest | null): Promise<InstanceSummary>`
  - `removeGameTarget(rootDir: string, id: string, manifest: LauncherManifest | null, trashItem: (path: string) => Promise<void>): Promise<void>`
  - `isProjectClosed(manifest: LauncherManifest | null, projectId: string): boolean`. True only when a manifest exists and does not list the project, or lists it with `visibility: 'locked'`.

- [ ] **Step 1: Write the failing tests** (temp folder per test)

```ts
it('validateInstanceName', () => {
  expect(validateInstanceName('  Create กับเพื่อน 🌙 ')).toBe('Create กับเพื่อน 🌙');
  expect(validateInstanceName('ก'.repeat(40))).toHaveLength(40);
  for (const bad of ['', '   ', 'ก'.repeat(41), 'a\u0007b', 42]) expect(() => validateInstanceName(bad)).toThrow();
});
it('createInstance writes instance.json and returns the summary', ...);   // file has id, name, minecraft, createdAt, modrinth {}
it('listInstances returns instances newest first and skips folders without a valid instance.json', ...);
it('lists a closed project when the manifest drops or locks it and the player has its folder and snapshot', ...);
it('nothing is closed without a manifest', ...);                           // listInstances(root, null).closed toEqual []
it('falls back to the runtime marker when a closed project has no snapshot', ...);
  // minecraft/.bbt-runtime/season0-1.20.1-forge-47.4.20.json → minecraft {1.20.1, forge, 47.4.20}, title 'season0'
it('writeProjectSnapshots writes project.json only for projects whose folder exists', ...);
it('keepClosedProject moves the folder, writes instance.json with origin and removes metadata', ...);
it('keepClosedProject refuses a project that is still playable', ...);
it('keepClosedProject leaves the folder in place when the rename fails', ...); // projects/<id> still exists, no instances/ entry
it('removeGameTarget trashes an instance, or a closed project with its metadata, and refuses a playable project', ...);
```

- [ ] **Step 2: Run and see them fail**

Run: `npx vitest run src/main/services/instances.test.ts`. Expected: FAIL, the functions are not defined.

- [ ] **Step 3: Implement in `instances.ts`**

- **Snapshot:** stored at `metadata/<id>/project.json`, as the manifest's `LauncherProject` JSON. It is written only when the content differs.
- **Marker fallback:** read the newest `minecraft/.bbt-runtime/<projectId>-*-forge-*.json`, taking `minecraftVersion` and `loaderVersion` from inside the file.
- **Keep:** rename `projects/<id>` to `instances/<new id>` first, then write `instance.json`, then `rm -r metadata/<id>`. If the rename throws, rethrow without writing anything.
- **Ordering:** the instance list is sorted newest `createdAt` first. Closed projects are sorted by title.

- [ ] **Step 4: Run and see them pass.** Run: the Step 2 command. Expected: PASS.

### Task 3: Loader version lists

**Files:**
- Create: `src/main/services/loader-versions.ts`
- Test: `src/main/services/loader-versions.test.ts`

**Interfaces:**
- Consumes: `LoaderVersionList`, `CreateInstanceInput` and `InstanceLoader` from Task 1, and `validateInstanceName` from Task 2.
- Produces:
  - `isSupportedMinecraftVersion(id: string): boolean`
  - `neoForgeMinecraftVersion(version: string): string | null`
  - `parseForgeVersions(xml: string, promos: Record<string, string>, releases: string[]): LoaderVersionList`
  - `parseNeoForgeVersions(versions: string[], releases: string[]): LoaderVersionList`
  - `parseFabricVersions(game: Array<{ version: string; stable: boolean }>, loaders: Array<{ version: string; stable: boolean }>, releases: string[]): LoaderVersionList`
  - `createLoaderVersionService(options?: { fetchImpl?: typeof fetch; now?: () => number; ttlMs?: number }): { get(loader: InstanceLoader): Promise<LoaderVersionList>; validate(input: unknown): Promise<CreateInstanceInput> }`

| Source | URL |
|---|---|
| Mojang releases | `https://piston-meta.mojang.com/mc/game/version_manifest_v2.json` (`type === 'release'`) |
| Forge versions | `https://maven.minecraftforge.net/net/minecraftforge/forge/maven-metadata.xml` |
| Forge recommended | `https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json` (`promos['<mc>-recommended']`, else `-latest`) |
| NeoForge | `https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge` |
| Fabric game versions | `https://meta.fabricmc.net/v2/versions/game` |
| Fabric loaders | `https://meta.fabricmc.net/v2/versions/loader` |

TTL is 1 hour.

- [ ] **Step 1: Write the failing tests**

```ts
it('supports releases from 1.17 up', () => {
  for (const id of ['1.17', '1.20.1', '1.21.11', '26.1', '26.3']) expect(isSupportedMinecraftVersion(id)).toBe(true);
  for (const id of ['1.16.5', '1.12.2', '25w14craftmine', '26.4-rc-2']) expect(isSupportedMinecraftVersion(id)).toBe(false);
});
it('maps NeoForge versions to Minecraft', () => {
  expect(neoForgeMinecraftVersion('21.1.77')).toBe('1.21.1');
  expect(neoForgeMinecraftVersion('21.0.167')).toBe('1.21');
  expect(neoForgeMinecraftVersion('20.2.88')).toBe('1.20.2');
  expect(neoForgeMinecraftVersion('26.3.0.119')).toBe('26.3');
  expect(neoForgeMinecraftVersion('26.1.2.30')).toBe('26.1.2');
  for (const v of ['21.1.0-beta', '26.3.0.1-beta', '26.4.0.0-alpha.1+pre-1']) expect(neoForgeMinecraftVersion(v)).toBeNull();
});
it('groups Forge versions by Minecraft newest first and marks recommended', ...); // '1.20.1' → versions[0] '47.4.20', recommended from promos
it('lists stable Fabric games and loaders with the first stable loader recommended', ...);
it('drops Minecraft versions that are not Mojang releases or are older than 1.17', ...);
it('validate rejects unknown loaders, versions missing from the lists and bad names', ...);
it('caches each list for an hour', ...); // two get('fabric') → fetch called 3 times (mojang + 2 fabric), after 1h + 1ms → called again
it('reports an offline error the renderer can show', ...); // fetch rejects → message matches /fetch failed|network/
```

- [ ] **Step 2: Run and see them fail.** Run: `npx vitest run src/main/services/loader-versions.test.ts`. Expected: FAIL, the module does not exist.

- [ ] **Step 3: Implement**

`isSupportedMinecraftVersion` matches `/^\d+\.\d+(\.\d+)?$/`, and accepts the version when `major > 1 || minor >= 17`. The NeoForge mapping:
- Drop any version that contains `-`.
- 3 parts `A.B.C` → `1.A.B`, or `1.A` when B is 0.
- 4 parts `A.B.C.D` → `A.B`, or `A.B.C` when C is not 0.

Each Minecraft list holds only versions that are both supported and Mojang releases, newest first, in Mojang's order. `validate` re-trims the name through `validateInstanceName`.

- [ ] **Step 4: Run and see them pass.**

### Task 4: Java per Minecraft version

**Files:**
- Modify: `src/main/services/managed-java.ts`
- Test: `src/main/services/managed-java.test.ts`

**Interfaces:**
- Produces:
  - `type ManagedJavaMajor = 17 | 21 | 25`
  - `javaMajorForMinecraft(majorVersion: unknown): ManagedJavaMajor`, which throws `Error('Minecraft นี้ต้องใช้ Java <n> ซึ่งยังไม่รองรับ')`
  - `ensureManagedJava(options: ManagedJavaOptions & { major?: ManagedJavaMajor }): Promise<string>`, default 17
  - `managedJavaPath(rootDir: string, major: ManagedJavaMajor = 17): string`

- [ ] **Step 1: Failing tests**

```ts
it('maps Mojang java majors', () => {
  expect(javaMajorForMinecraft(16)).toBe(17); expect(javaMajorForMinecraft(17)).toBe(17);
  expect(javaMajorForMinecraft(21)).toBe(21); expect(javaMajorForMinecraft(25)).toBe(25);
  for (const bad of [8, 26, undefined, '21']) expect(() => javaMajorForMinecraft(bad)).toThrow();
});
it('downloads and installs Java 21 into its own runtime folder', ...);
  // fetched URLs end with microsoft-jdk-21-windows-x64.zip(.sha256sum.txt); returns runtimes/microsoft-jdk-21-x64/bin/java.exe
it('keeps Java 17 as the default', ...); // existing tests stay green unchanged
```

- [ ] **Step 2: Run and see it fail.** `npx vitest run src/main/services/managed-java.test.ts`
- [ ] **Step 3: Implement.** Parameterize the URL, the folder, the progress text (`Downloading Java <major>`) and `defaultVerifyJava(path, major)`.
- [ ] **Step 4: Run and see it pass.**

### Task 5: Loader installs and instance launch

**Files:**
- Modify: `src/main/services/launcher.ts`, `src/main/services/runtime-cache.ts`, `src/main/services/project-launch.ts`
- Test: `src/main/services/launcher.test.ts`, `src/main/services/runtime-cache.test.ts`, `src/main/services/project-launch.test.ts`

**Interfaces:**
- Consumes: `readInstance` and `gameFolderFor` (Tasks 1–2), `ensureManagedJava` and `javaMajorForMinecraft` (Task 4).
- Produces:
  - `loaderVersionId(loader: InstanceLoader, minecraftVersion: string, loaderVersion: string): string`
  - `EnsureInstallOptions.loader: InstanceLoader`, widened from `'forge'`
  - `XmclModuleSet` gains:
    - `fetchImpl?: typeof fetch`
    - `runNeoForgeInstaller?: (options: { minecraftLocation: string; installerJar: string; javaPath: string }) => Promise<void>`
  - `interface LaunchInstanceOptions { rootDir: string; instanceId: string; settings: LauncherSettings; profile: SafeMinecraftProfile; minecraftAccessToken?: string; launcher?: LauncherDependency; resolveManagedJava?: (o: { rootDir: string; major: ManagedJavaMajor; onProgress?: (p: LaunchProgress) => void }) => Promise<string>; readJavaMajor?: (rootDir: string, minecraftVersion: string) => Promise<number>; onProgress?: (p: LaunchProgress) => void }`
  - `launchInstance(options: LaunchInstanceOptions): Promise<LaunchResult>`
  - `RunProjectLaunchOptions.launchInstance?: (options: LaunchInstanceOptions) => Promise<LaunchResult>`

- [ ] **Step 1: Failing tests**

```ts
it('names loader versions', () => {
  expect(loaderVersionId('forge', '1.20.1', '47.4.20')).toBe('1.20.1-forge-47.4.20');
  expect(loaderVersionId('neoforge', '1.21.1', '21.1.77')).toBe('neoforge-21.1.77');
  expect(loaderVersionId('fabric', '1.21.1', '0.16.9')).toBe('fabric-loader-0.16.9-1.21.1');
});
it('installs Fabric by writing its profile json, then libraries', ...);
  // versions/fabric-loader-0.16.9-1.21.1/fabric-loader-0.16.9-1.21.1.json has id === that name; installDependencies called once
it('installs NeoForge from a checksum-verified installer jar', ...);
  // fetch: …/neoforge-21.1.77-installer.jar and .sha1; runNeoForgeInstaller called with that jar; launcher_profiles.json exists
it('refuses a NeoForge installer whose sha1 does not match', ...); // runNeoForgeInstaller not called, jar removed
it('skips installs when the instance marker and files are present', ...); // getVersionList never called
it('launches with the loader version id and the instance folder as game path', ...);
it('launchInstance picks Java from the Minecraft version json', ...); // readJavaMajor → 21 → resolveManagedJava({ major: 21 })
it('launchInstance makes no network call when the runtime is complete', ...); // fetchImpl and getVersionList never called
it('runProjectLaunch launches an instance without sync or availability checks', ...); // sync not called; locked manifest ignored
```

- [ ] **Step 2: Run and see them fail.** `npx vitest run src/main/services/launcher.test.ts src/main/services/runtime-cache.test.ts src/main/services/project-launch.test.ts`

- [ ] **Step 3: Implement**

- **Forge** keeps today's path, so Featured projects behave exactly as before.
- **NeoForge and Fabric** share one path:
  1. Inspect: the vanilla json and jar, `versions/<id>/<id>.json`, its `downloads.artifact` libraries, and the marker `minecraft/.bbt-runtime/<instanceId>-<versionId>.json`. Generalize `markerPath` to `<projectId>-<versionId>.json`, which keeps Forge's existing file names.
  2. Install vanilla.
  3. Install the loader:
     - **NeoForge:** download from `https://maven.neoforged.net/releases/net/neoforged/neoforge/<v>/neoforge-<v>-installer.jar` into `minecraft/.bbt-installers/`, check it against `<jar url>.sha1`, call `ensureLauncherProfiles`, and run `java -jar <jar> --installClient <minecraftLocation>`. If the output says `not a recognized option`, retry once with `--install-client`.
     - **Fabric:** GET `https://meta.fabricmc.net/v2/versions/loader/<mc>/<v>/profile/json`, set `id` to the version id, and write it.
  4. `Version.parse` plus `installDependencies`.
  5. Write the marker.
- **Progress** messages name the loader (`Installing NeoForge 21.1.77`).
- **`readJavaMajor` default:** read `minecraft/versions/<mc>/<mc>.json` → `javaVersion.majorVersion`. If the file is missing, fetch the version URL from the Mojang manifest.
- **`runProjectLaunch`:** when `isInstanceId(projectId)`, ensure the session, then `launchInstance`. No availability check, no sync.

- [ ] **Step 4: Run and see them pass.**

### Task 6: Modrinth search and install

**Files:**
- Create: `src/main/services/modrinth.ts`
- Test: `src/main/services/modrinth.test.ts`

**Interfaces:**
- Consumes: `readInstance`, `writeInstance` and `gameFolderFor` (Tasks 1–2), and `assertInsideDirectory` (`path-safety.ts`).
- Produces:
  - `modrinthSearchUrl(input: { kind: ProjectContentKind; query: string; offset: number; loader: InstanceLoader; minecraftVersion: string }): string`
  - `searchModrinth(options: { rootDir: string; instanceId: string; kind: ProjectContentKind; query: string; offset: number; fetchImpl?: typeof fetch; userAgent: string }): Promise<ModrinthSearchResult>`
  - `installFromModrinth(options: { rootDir: string; instanceId: string; kind: ProjectContentKind; projectId: string; fetchImpl?: typeof fetch; userAgent: string }): Promise<ModrinthInstallResult>`
  - `isModrinthId(value: unknown): value is string` (`/^[A-Za-z0-9]{8}$/`)

- [ ] **Step 1: Failing tests** (stubbed fetch, temp folders)

```ts
it('builds facets per kind', () => {
  const facets = (kind) => JSON.parse(new URL(modrinthSearchUrl({ kind, query: '', offset: 0, loader: 'neoforge', minecraftVersion: '1.21.1' })).searchParams.get('facets'));
  expect(facets('mods')).toEqual([['project_type:mod'], ['categories:neoforge'], ['versions:1.21.1']]);
  expect(facets('resourcepacks')).toEqual([['project_type:resourcepack'], ['versions:1.21.1']]);
  expect(facets('shaderpacks')).toEqual([['project_type:shader'], ['categories:iris']]);
});
it('caps the query at 100 characters and pages by 20', ...);
it('marks hits installed from instance.json and from files recognized by hash', ...); // POST /v2/version_files with sha1 list
it('installs the primary file after checking size and SHA-512, and records it', ...);
it('prefers a release over a beta', ...);
it('refuses files outside cdn.modrinth.com', ...);
it('refuses a SHA-512 mismatch and leaves no file', ...);
it('refuses unsafe or wrong-type file names', ...);       // '../x.jar', 'x.exe' for mods, 'x.jar' for resourcepacks
it('installs required dependencies once and stops at 30 files', ...);
it('treats a .disabled copy as installed', ...);
it('treats a same-name same-hash file as installed and refuses a different one', ...);
it('sends the launcher User-Agent and nothing about the player', ...);
```

- [ ] **Step 2: Run and see them fail.** `npx vitest run src/main/services/modrinth.test.ts`

- [ ] **Step 3: Implement**

| Call | Request |
|---|---|
| Search | `GET https://api.modrinth.com/v2/search?query&facets&limit=20&offset&index=relevance` |
| Versions | `GET https://api.modrinth.com/v2/project/<id>/version?loaders=[...]&game_versions=[...]` |
| Hash lookup | `POST https://api.modrinth.com/v2/version_files` with `{ hashes, algorithm: 'sha1' }` |

- **Loaders and game versions per kind:**
  - mods: `[loader]` + `[mc]`
  - resource packs: `["minecraft"]` + `[mc]`
  - shader packs: `["iris"]`, with no game-version filter
- **Recognition cache:** a module `Map` keyed by path, size and mtime.
- **Write:** `<file>.part`, then check the hash, then rename. On any failure, remove the `.part` file.

- [ ] **Step 4: Run and see them pass.**

### Task 7: Main wiring

**Files:**
- Modify:
  - `src/main/index.ts`
  - `src/preload/index.ts`
  - `src/main/services/manifest-client.ts:138`. This edit is only the zero-projects line; the file also holds the owner's unlock, which stays unstaged.
  - `src/main/services/project-content.ts:53-67,93-115`
  - `src/main/services/project-screenshots.ts:41-49`
  - `src/main/services/discord-presence.ts:10-35`
- Test: `manifest-client.test.ts`, `project-content.test.ts`, `project-screenshots.test.ts`, `discord-presence.test.ts`

**Interfaces:**
- Consumes: everything above.
- Produces: the IPC channels below, the preload `bbtLauncher.instances` and `bbtLauncher.modrinth`, and `PresenceProjectInfo.loaderName?: string` (default `'Forge'`).

| Channel | Arguments → result |
|---|---|
| `instances:list` | `() → InstanceListResult` |
| `instances:create` | `(input) → InstanceSummary` |
| `instances:remove` | `(id) → void` |
| `instances:keep` | `(projectId) → InstanceSummary` |
| `instances:versions` | `(loader) → LoaderVersionList` |
| `modrinth:search` | `(instanceId, kind, query, offset) → ModrinthSearchResult` |
| `modrinth:install` | `(instanceId, kind, projectId) → ModrinthInstallResult` |

- [ ] **Step 1: Failing tests**

```ts
it('accepts a manifest with zero visible projects', ...);               // validateLauncherManifest({ ..., projects: [] }).projects → []
it('lists, imports and trashes content in an instance folder', ...);    // classificationAvailable true, every entry source 'user'
it('lists screenshots from an instance folder', ...);
it('shows the instance loader in Discord', ...);                       // 'Minecraft 1.21.1 • NeoForge 21.1.77'
```

- [ ] **Step 2: Run and see them fail.** Run the four test files.

- [ ] **Step 3: Implement**

- **`manifest-client.ts`:** drop the zero-projects throw.
- **`project-content.ts`:** `projectDirectory` uses `gameFolderFor` and accepts `isGameTargetId`. Classification for an instance is `{ paths: empty, available: true }`.
- **Screenshots:** the folder segment is `instances` or `projects`.
- **`index.ts`:**
  - Validate every argument: `isInstanceId`, `isProjectId`, loader enum, kind enum, `isModrinthId`, string query, non-negative integer offset.
  - `instances:remove`, `instances:keep` and `modrinth:install` run through `runtimeHandle` and `assertProjectGameStopped`.
  - `project:getState` returns ready for an instance id without the manifest.
  - `project:sync` rejects instance ids.
  - `project:launch` with an instance id skips `assertProjectAvailable` and the manifest refresh.
  - `collectDiagnostics` returns early for instance ids.
  - `manifest:refresh` and `project:sync` call `writeProjectSnapshots(runtimeRoot, manifest)`, and swallow its errors.
  - `describeProject` uses a `Map` of instance summaries, refreshed by `instances:list`, `create` and `keep`. For an instance it returns title `Instance ส่วนตัว`, never the name the player chose.
  - User-Agent: `BeforeBedtime-Launcher/${app.getVersion()}`.
- **`preload`:** mirror the channels.

- [ ] **Step 4: Run and see them pass.** Then run `npx tsc -p tsconfig.electron.json --noEmit` and expect no errors.

### Task 8: Renderer

**Files:**
- Create: `src/renderer/Instances.tsx` (from `InstancesSpike.tsx`), `src/renderer/design/instances.css` (from `instances-spike.css`)
- Delete: `src/renderer/InstancesSpike.tsx`, `src/renderer/design/instances-spike.css`
- Modify: `src/renderer/launcherApi.ts`, `src/renderer/MainView.tsx`, `src/renderer/ProjectContentDrawer.tsx`
- Test: `src/renderer/redesign.test.tsx`

**Interfaces:**
- Consumes: the Task 7 API shape.
- Produces (`LauncherApi`):
  - `instances: { list(): Promise<InstanceListResult>; create(input: CreateInstanceInput): Promise<InstanceSummary>; remove(id: string): Promise<void>; keep(projectId: string): Promise<InstanceSummary>; versions(loader: InstanceLoader): Promise<LoaderVersionList> }`
  - `modrinth: { search(instanceId: string, kind: ProjectContentKind, query: string, offset: number): Promise<ModrinthSearchResult>; install(instanceId: string, kind: ProjectContentKind, projectId: string): Promise<ModrinthInstallResult> }`

- [ ] **Step 1: Failing tests**

```ts
it('worlds page lists Featured projects, then the player\'s instances and closed projects', ...);
it('hides the log report for an instance', ...);
it('shows the create button and no Featured heading when the manifest has no projects', ...);
```

- [ ] **Step 2: Run and see them fail.** `npx vitest run src/renderer`

- [ ] **Step 3: Implement**

- **Move the spike components unchanged in look:** `SkyArt`, `InstanceCard`, `ConfirmDialog`, `Picker`, `CreateInstanceDialog`, `ModrinthBrowse`, `ContentModeToggle`, and the icons. Delete the mock data, `contentStore` and `spikeContentApi`.
- **`CreateInstanceDialog`:** loads `api.instances.versions(loader)` each time the loader changes. While it loads, the dropdowns are disabled. If it fails, it shows one line and a retry.
- **`ModrinthBrowse`:** calls `api.modrinth`. At the end of the list, a "ดูเพิ่ม" button loads the next 20.
- **`MainView`:**
  - `api.instances.list()` runs on mount and after create, remove and keep.
  - A closed card is not selectable.
  - The log report is hidden when an instance is selected.
  - The Featured section is hidden when the manifest has no projects.
  - The selection falls back to the first playable project or instance.
  - Errors show as a toast through `operationError`.
- **`fallbackApi`** keeps the browser preview working:
  - in-memory instances, seeded with the spike's three cards
  - search fetches Modrinth directly
  - install is fake and adds to an in-memory content store
  - `project.content.*` and `getState` treat instance ids that way

- [ ] **Step 4: Run and see them pass.** Then run `npx tsc -p tsconfig.json --noEmit` and expect no errors.

### Task 9: Verify everything

- [ ] **Step 1: Full suite.** Run `env -u BBT_UNLOCK_PROJECTS npm test`. Expected: every test passes, and the release tests pass.
- [ ] **Step 2: Types.** Run `npx tsc -p tsconfig.electron.json --noEmit && npx tsc -p tsconfig.json --noEmit`. Expected: no output.
- [ ] **Step 3: Dev preview.** Open `http://localhost:5174/?signedin&scenario=ready` and check each of these in the browser pane:
  - the worlds page shows Featured and ของฉัน
  - create, with every loader and its dropdowns
  - the hero art and chips for an instance
  - drawer search and install, with "ดูเพิ่ม"
  - deleting a mod
  - deleting an instance
  - keeping a closed project
- [ ] **Step 4: Real install (needs the owner's OK, because it downloads several hundred MB).** In a temporary game folder, install one instance per loader through `ensureInstalled` and confirm that each `versions/<id>/<id>.json` and its marker exist. Skip this if the owner says no, and report it as not done.

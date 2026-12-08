# Custom Instances Design

## Intent

Players want to make their own Minecraft setups inside the launcher, the way Modrinth App or CurseForge do it: friends build something to play or to test. The owner's dashboard projects (SaiNam, Northvale) become "Featured". The owner closes or deletes projects over time, and a player who has played a closed project can keep it as their own instance.

Owner, in Thai: a button to add your own modpack, instances like Modrinth/CurseForge, and the backend's projects become Featured.

## What the owner decided

- A player creates an empty instance: name, Minecraft version, loader (Forge, NeoForge or Fabric) and loader version, picked from lists "like usual launchers".
- Mods come from Modrinth, inside the launcher. CurseForge comes later: it needs an API key, and some mods forbid third-party downloads.
- When the owner closes or deletes a Featured project, a player who has it can keep it as an instance ("เก็บไว้เล่นต่อ").
- Players can delete an instance and delete mods.
- The look is the spike (`src/renderer/InstancesSpike.tsx`, `src/renderer/design/instances-spike.css`), approved with "ใช้แบบนี้เลย":
  - the worlds page shows Featured, then a "ของฉัน · N" row of cards
  - a white "+ สร้าง Instance" button
  - the create dialog uses design A dropdowns, never the native OS popups ("แท็บกากจัด")
  - instances get sky art
  - the content drawer can search Modrinth ("ติดตั้งแล้ว | ค้นหา Modrinth")
  - a card shows a trash button on hover, with a confirm dialog
  - closed cards show "ปิดแล้ว" and "เก็บไว้เล่นต่อ"

## Approaches

- **A. Instances use the existing project pipeline.** Chosen: my call, since the owner left the how to me. Each instance has its own folder `instances/<id>/` with an `instance.json`, and an id shape that can never be a dashboard id. One helper maps an id to its game folder, and the launch code goes from Forge-only to three loaders. The content drawer, screenshots, log report, diagnostics and launch progress then work for both kinds of project. The cost: the 6 services that build `projects/<id>` switch to the helper.
- **B. Instances as fake manifest projects under `projects/<id>`.** Fewest path changes. Rejected because sync, availability checks and the managed-file index would treat player files as dashboard files: sync can prune or overwrite them, and it asks the server for packs that do not exist. A player's id could also collide with a dashboard id.
- **C. A separate instance subsystem** with its own launcher and content screens. Clean separation, but it duplicates launch, progress, content, screenshots and logs. Rejected.

Modrinth calls go through the main process. Calling from the renderer would work (CORS allows it), but only main can send an identifying User-Agent, check hashes and write files. The renderer never touches the disk.

## Goals

1. "+ สร้าง Instance" creates an empty instance from real version lists: Minecraft releases from 1.17 up, and loader versions from Forge, NeoForge and Fabric with the recommended version marked.
2. Playing an instance installs whatever is missing (Java, Minecraft, loader, libraries) with today's progress UI, then launches with the instance folder as the game folder.
3. The drawer searches Modrinth for mods, resource packs and shader packs that match the instance's loader and version. Install takes the newest compatible file plus required dependencies, each verified by hash.
4. A player can delete an instance (to the Recycle Bin, after a confirm) and delete mods (the existing drawer flow).
5. A Featured project that the dashboard closed or removed, and that the player has on disk, shows as a closed card with "เก็บไว้เล่นต่อ". That button turns it into an instance and keeps its worlds, mods and settings.
6. The launcher works with zero Featured projects.

## Non-goals (v1)

- CurseForge
- .mrpack import or export, and modpack install
- Sharing instances with friends
- Renaming or duplicating an instance
- Picking a specific mod version, and updating mods
- Minecraft below 1.17 (needs Java 8)
- Snapshots
- Quilt, OptiFine and LiteLoader
- NeoForge for 1.20.1 (old `forge` artifact name)
- Memory or Java settings per instance
- Any platform but Windows x64

## Anti-goals

- Keeping a downloaded file (mod, loader installer, Java) without hash verification.
- Writing outside the instance folder because of a value that came from the network or the renderer (file names, versions, ids).
- An instance action touching a Featured project's files, or the reverse. The one exception is the player's own "keep".
- Any change to how Featured projects sync or launch.
- Sending personal data to Modrinth or the loader sites: no name, email or account id in headers or URLs.
- Native OS dropdown popups in the instance UI.
- Shipping the owner's local Northvale unlock (see Constraints).

## Constraints

- Electron 37, React 19, Vite, vitest, `@xmcl/installer` 2.9.8. That version has no NeoForge installer, and its Java installer (`installJreFromMojang`) needs an LZMA unpacker that the project does not have. The Rust native module stays optional. Ask the owner before adding any npm dependency.
- Windows x64 only, like today's managed Java.
- Design A look and motion rules: animate only transform and opacity, pause loops when hidden, no live blur on dialogs.
- The renderer has no Node. All network and file work happens in main, behind validated IPC.
- `npm test` passes with `BBT_UNLOCK_PROJECTS` unset.
- `src/main/services/manifest-client.ts` and `src/main/services/project-availability.ts` carry the owner's uncommitted per-machine unlock. Commit the zero-projects change in `manifest-client.ts` without those hunks (partial staging). Nothing is committed until the owner says so.

## Design

### Folders and ids

- Each instance lives in `<game folder>/instances/<id>/`. That folder is the Minecraft game folder (mods, config, saves, screenshots, logs) and also holds `instance.json`. `minecraft/` (versions, libraries, assets) and `runtimes/` stay shared.
- An id is `i_` followed by 10 random `[a-z0-9]`. The underscore keeps it out of the dashboard id pattern `^[a-z][a-z0-9-]{1,31}$`, so the two can never collide. `isInstanceId` lives in `src/shared/types.ts`. `selectedProject` and every IPC id check accept either shape.
- One helper in main, `gameFolderFor(rootDir, id)`, returns `instances/<id>` or `projects/<id>`. These services use it: diagnostics, launcher, log-report, project-content, project-screenshots, project-state. Sync and the sync policy stay dashboard-only and refuse instance ids.
- `game-directory.ts` adds `instances` to the folders it copies when the player moves the game folder.

### instance.json

```json
{
  "id": "i_k3v9q2m7xa",
  "name": "Create กับเพื่อน",
  "minecraft": { "version": "1.21.1", "loader": "neoforge", "loaderVersion": "21.1.77" },
  "createdAt": "2026-12-08T10:00:00.000Z",
  "origin": { "projectId": "northvale", "title": "Northvale", "artwork": {} },
  "modrinth": { "AANobbMI": { "versionId": "…", "path": "mods/sodium-….jar" } }
}
```

- Only kept projects have `origin`, which holds the project's manifest artwork. When that artwork fails to load, the card falls back to sky art.
- `modrinth` maps a Modrinth project id to its installed file. Entries whose file is gone are dropped on read.
- The file is written atomically: a temp file, then a rename.
- A name is 1–40 characters after trimming, with no control characters.

### Version lists

Main fetches these and keeps them in memory for an hour.

- **Minecraft:** the Mojang version manifest, `type: release`, from 1.17 up. That includes year-numbered releases such as 26.1, if any exist.
- **Forge:** `maven.minecraftforge.net/net/minecraftforge/forge/maven-metadata.xml`, grouped by Minecraft version. The recommended version comes from `files.minecraftforge.net/.../promotions_slim.json`.
- **NeoForge:** `maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge`. The Minecraft version comes from the NeoForge version: `21.1.77` → `1.21.1`, `21.0.x` → `1.21`. Betas are dropped, and versions whose shape does not map are not offered.
- **Fabric:** `meta.fabricmc.net/v2/versions/game` (stable only) and `/v2/versions/loader` (stable first).

The dialog's Minecraft list holds only the versions the chosen loader supports. Main checks each create request against these lists, and also against strict patterns, before any value reaches a URL or a path.

### Java

`ensureManagedJava` takes a Java major version. It defaults to 17, so Featured projects are unchanged. It downloads Microsoft Build of OpenJDK `microsoft-jdk-<major>-windows-x64.zip` from aka.ms and checks it against `.sha256sum.txt`, as it does for 17 today, then installs it to `runtimes/microsoft-jdk-<major>-x64`. The major comes from the Minecraft version JSON (`javaVersion.majorVersion`):

| `javaVersion.majorVersion` | Java installed |
|---|---|
| 16 or 17 | 17 |
| 21 | 21 |
| 25 | 25 |
| anything else | refused, with a clear message |

### Install and launch

- `project:launch` with an instance id checks the session, then skips sync and the dashboard availability check. It ensures Java, installs whatever is missing, and launches with `gamePath = instances/<id>`.
- **Vanilla:** as today (xmcl `Installer.install` + `installDependencies`).
- **Forge:** today's path (xmcl `ForgeInstaller`, with the installer-jar fallback). Version id `<mc>-forge-<v>`.
- **NeoForge:**
  1. Download `neoforge-<v>-installer.jar` from maven.neoforged.net and verify it against the maven checksum file.
  2. Run it like today's Forge installer-jar fallback, creating `launcher_profiles.json` first. Version id `neoforge-<v>`.
  3. Parse the version and run `installDependencies`.
- **Fabric:** write Fabric's profile JSON (`meta.fabricmc.net/v2/versions/loader/<mc>/<v>/profile/json`) as version `fabric-loader-<v>-<mc>`, then parse it and run `installDependencies`.
- The runtime check (`inspectMinecraftRuntime`) goes from Forge-only to any version id: it checks the vanilla json and jar, the loader's version json, and that json's libraries. There is one marker per loader, Minecraft version and loader version.
- Progress text names the real loader, for example "กำลังติดตั้ง NeoForge 21.1.77".
- `project:getState` returns `ready` for an instance. Launch installs whatever is missing.

### Modrinth (main)

**Search** calls `api.modrinth.com/v2/search` with 20 results per page. The renderer debounces typing. Each hit carries an `installed` flag, read from `instance.json`. The facets depend on the kind:

| Kind | Facets |
|---|---|
| Mods | `project_type:mod`, `categories:<loader>`, `versions:<mc>` |
| Resource packs | `project_type:resourcepack`, `versions:<mc>` |
| Shader packs | `project_type:shader`, `categories:iris` |

**Install:**
- Pick the newest version that matches the loader and the game version: releases first, then betas, then alphas. Use its primary file.
- Download only from `https://cdn.modrinth.com/`, and check the size and SHA-512.
- The file name must be a plain name with the kind's extension (`.jar` for mods, `.zip` for packs). Write it into the kind's folder through `assertInsideDirectory`.
- A file with the same name and the same hash counts as installed. One with a different hash is refused.
- A disabled file (the drawer's `.disabled` suffix) still counts as installed, so turning a mod off never leads to a second copy.
- Files already in the folder, added by hand or brought by a kept project, are recognized by their SHA-1 through Modrinth's `version_files` lookup. The lookup runs when the Modrinth view opens and is cached by file size and modified time. Search then shows those files as installed, and their dependencies are not downloaded twice. A duplicate mod would crash the game.
- A mod's required dependencies install the same way and are skipped when already present. One click installs at most 30 files.
- Modrinth ids from the renderer must match `^[A-Za-z0-9]{8}$`, and search text is capped at 100 characters.
- The User-Agent is `BeforeBedtime-Launcher/<launcher version>`, with nothing about the player. Only jar hashes, never paths or names, go into the lookup.

### Keep a closed Featured project

- Each time main fetches the manifest, it writes `metadata/<id>/project.json`, a copy of the manifest entry, for every listed project whose folder the player has. It skips the write when nothing changed.
- When a closed project has no snapshot, because the player never opened this version while the project was listed, the runtime marker supplies the versions. Every launch writes that marker to `minecraft/.bbt-runtime/<id>-<mc>-forge-<v>.json`. The title is then the folder name.
- A Featured project counts as closed when all of these hold:
  - main has fetched the manifest from the dashboard this session (`cachedManifest`), and that manifest no longer lists the project or lists it as locked
  - the player has `projects/<id>`
  - that snapshot exists

  Without a fetched manifest, nothing shows as closed. A closed card cannot be selected or played. It offers only keep and trash.
- "เก็บไว้เล่นต่อ" does three things: it renames `projects/<id>` to `instances/<new id>`, writes `instance.json` from the snapshot (name = project title, Minecraft settings from the snapshot, plus `origin`), and removes `metadata/<id>`. The new instance is then selected. If the game is running, it fails cleanly, with no partial move.
- The trash button on a closed card moves `projects/<id>` and `metadata/<id>` to the Recycle Bin.

### Delete

- **Instance:** a confirm dialog, then `shell.trashItem(instances/<id>)`. If it was selected, the first playable Featured project or instance is selected instead.
- **Mods:** the existing trash in the drawer.

### Zero Featured projects

`validateLauncherManifest` accepts an empty project list. The worlds page hides the Featured section when it is empty. With nothing at all, it shows one line of text and the create button. `selectedProject` falls back to the first playable project or instance.

### Renderer

- The spike becomes product code in `Instances.tsx` and `design/instances.css`, with "spike" dropped from the names. The mocks leave `MainView` and the drawer.
- `LauncherApi` gains `instances.{list, create, remove, keep, versions}` and `modrinth.{search, install}`. `fallbackApi` mocks them for the browser preview (`?signedin&scenario=ready`).
- `list` returns instances and closed projects together. The card row shows instances newest first, then closed projects.
- An instance gets its own renderer type with all three loaders. The manifest's `LauncherProject` stays Forge-only, because the dashboard still only allows Forge. The hero and details show an instance through the same components, as the spike does.
- Featured projects keep today's drawer, without Modrinth search, because the dashboard owns their mods.
- "ส่ง Logs ให้ Admin" is hidden for instances. The owner's server receives reports for dashboard projects only, and it may reject unknown project ids. The player can still open the instance's logs folder.
- Discord presence for an instance shows a generic "Instance ส่วนตัว" with its version and loader, not the name the player chose.

### IPC

All inputs are validated in main.

- `instances:list`
- `instances:create`
- `instances:remove`
- `instances:keep`
- `instances:versions`
- `modrinth:search`
- `modrinth:install`

## Testing

Unit tests run in vitest, with temp folders and a stubbed `fetch`. They cover:

- the id shape and the folder helper
- reading, writing and validating `instance.json`
- create, list, remove and keep, including the closed-project rules, snapshot writing and the runtime-marker fallback
- parsing and validating the version lists: Forge metadata, the NeoForge to Minecraft mapping, and Fabric
- choosing the Java major, and `ensureManagedJava` with 21
- routing each loader to its install path, and its version id (with xmcl mocked)
- Modrinth search facets
- Modrinth install: host check, SHA-512 mismatch, bad file names, dependency chains, the 30-file cap, disabled files counting as installed, and files recognized by hash
- a manifest with zero projects

The existing tests still pass with `BBT_UNLOCK_PROJECTS` unset.

The renderer is checked in the dev preview. One real install per loader, into a temporary game folder, is run by hand because the downloads are large. It is not part of `npm test`.

## Left to the builder

- Module layout in main. One `instances.ts`, one `modrinth.ts` and one `loader-versions.ts` is fine.
- The NeoForge installer's command-line flag. Confirm `--installClient`, or NeoForge's own spelling, from the installer's help output before relying on it.
- Whether Microsoft publishes JDK 25 at the same aka.ms address. If not, Minecraft versions that need Java 25 are not offered.
- Empty-state wording and toast texts (short Thai).
- Paging in Modrinth search. A "more" button at the end of the list is enough.
- The create dialog's state when the version lists cannot load (offline), with a retry.
- The runtime marker file name for each loader.

## Calls I made (owner, please check)

1. v1 offers Minecraft 1.17 and newer only. Older versions need Java 8 from a new download source.
2. Java 21 and 25 come from Microsoft, like today's Java 17.
3. NeoForge is offered for Minecraft 1.20.2 and newer only.
4. A mod install always takes the newest compatible version and installs required dependencies automatically. There is no version picker.
5. Closed projects are detected only from a manifest fetched from the dashboard. Their folders are never removed without the player's click.
6. Discord shows "Instance ส่วนตัว", not the instance's name.
7. Deleting an instance or a closed project moves it to the Recycle Bin.
8. "ส่ง Logs ให้ Admin" is hidden for instances. Only dashboard projects send logs to your server.
9. Mods already in a folder are identified by sending their hashes to Modrinth, so nothing gets installed twice.

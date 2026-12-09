# Modrinth categories, pages and instance backgrounds: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Modrinth browsing gets category tabs and a numbered pager. Instances get the player's own background image.

**Architecture:**
- Main builds the Modrinth facets and stores the instance images.
- The renderer converts picked images and shows them as data URLs, the way screenshots already work.

**Tech stack:** Electron 37, React 19, vitest.

**Spec:** `docs/superpowers/specs/2026-12-09-browse-categories-pages-backgrounds-design.md`

## Global constraints

- Commit nothing until the owner says so.
- Run `npm test` with `BBT_UNLOCK_PROJECTS` unset, and it must pass.
- Copy is Thai. Do not use native dropdowns.

## Review focus

1. **A category or kind that does not match.** Main must refuse it, and it must never reach the facets.
2. **Switching category or page while a search is in flight.** Results from another category or page must never show.
3. **A file that is not an image, or is too big.** The player gets a Thai error, and no half-made instance is left behind.
4. **Changing the background.** Home and the card show the new image, not a cached old one.
5. **Removing an instance.** Its background goes with it, because it lives in the instance folder.

---

### Task 1: Category filter and page offset in the search

**Files:**
- Modify: `src/shared/types.ts` (add `modrinthCategories`)
- Modify: `src/main/services/modrinth.ts` (`modrinthSearchUrl`, `searchModrinth`)
- Modify: `src/main/index.ts` (`modrinth:search`)
- Modify: `src/preload/index.ts`
- Modify: `src/renderer/launcherApi.ts` (type and preview fallback)
- Test: `src/main/services/modrinth.test.ts`

**Produces:**
- `modrinthCategories: Record<ProjectContentKind, readonly string[]>`
- `api.modrinth.search(instanceId, kind, query, offset, category?)`

- [ ] **Step 1. Write the failing test.**
  - Test name: `modrinthSearchUrl adds the category facet and refuses categories outside the kind`.
  - It asserts that the facets contain `['categories:optimization']` for mods, and that the offset is kept.
  - It asserts that these throw:
    - `'magic"]'`
    - `'optimization'` for shaderpacks
- [ ] **Step 2. Run it and watch it fail.** Run `env -u BBT_UNLOCK_PROJECTS npx vitest run src/main/services/modrinth.test.ts`.
- [ ] **Step 3. Implement it, then pass `category` through IPC, preload, the api type and the preview fallback.**
- [ ] **Step 4. Run the test again.** Expected: it passes.

### Task 2: Category tabs and pager in `ModrinthBrowse`

**Files:**
- Modify: `src/renderer/Instances.tsx`
- Modify: `src/renderer/design/instances.css`
- Test: `src/renderer/redesign.test.tsx`

- [ ] **Step 1. Write the failing test.**
  - Test name: `category tabs narrow the Modrinth search and the pager jumps between pages`.
  - Mock the total at 20,900.
  - Expect buttons "1" "2" "3" and "1045", and no "4".
  - Click "1045". Expect offset 20,880, and aria-current on "1045", with "1044" and "1043" shown.
  - Click the "เพิ่มประสิทธิภาพ" tab. Expect the search to be called with `category` `optimization` and offset 0.
  - No result from another page or category ever shows.
- [ ] **Step 2. Run it and watch it fail.**
- [ ] **Step 3. Implement it.**
  - Cache key: `kind|category|query|page`.
  - Changing the kind, category or page clears the shown results.
  - The next page loads ahead.
  - `pageItems(current, last)` decides which page numbers show.
- [ ] **Step 4. Run the test again.** Expected: it passes.

### Task 3: Instance background in main

**Files:**
- Modify: `src/main/services/instances.ts`
- Modify: `src/shared/types.ts`
- Modify: `src/main/index.ts`
- Modify: `src/preload/index.ts`
- Modify: `src/renderer/launcherApi.ts`
- Test: `src/main/services/instances.test.ts`

**Produces:**
- `createInstance(rootDir, input, now?, decode?)`
- `setInstanceBackground(rootDir, id, bytes | null, decode, now?)`
- `readInstanceBackground(rootDir, id)` returns a data URL.
- `InstanceSummary.background?: string`
- `api.instances.background(id)`
- `api.instances.setBackground(id, bytes | null)`

- [ ] **Step 1. Write the failing tests.**
  - Setting a background writes `background.jpg`, stamps `instance.json`, and `listInstances` shows the stamp.
  - `null` removes both the file and the stamp.
  - Bytes that do not decode, or are over 4 MB, are refused with a Thai error. The instance stays untouched.
  - `createInstance` with bad bytes creates nothing.
  - `readInstanceBackground` returns `data:image/jpeg;base64,…`.
- [ ] **Step 2. Run them and watch them fail.** Run `env -u BBT_UNLOCK_PROJECTS npx vitest run src/main/services/instances.test.ts`.
- [ ] **Step 3. Implement it.** `decode` is `nativeImage.createFromBuffer` in main and a fake in tests.
- [ ] **Step 4. Run the tests again.** Expected: they pass.

### Task 4: Background UI

**Files:**
- Create: `src/renderer/background-image.ts`, containing `backgroundJpeg(file)`, which uses canvas and is browser-only.
- Modify: `src/renderer/Instances.tsx` (dialog tile, card art)
- Modify: `src/renderer/MainView.tsx` (home art, details row)
- Modify: `src/renderer/design/instances.css`
- Test: `src/renderer/redesign.test.tsx`, mocking `./background-image`

- [ ] **Step 1. Write the failing tests.**
  - The create dialog sends `background` bytes.
  - Home shows the instance background as `.a-art`.
  - The details row "เปลี่ยนรูป" calls `setBackground` with bytes, and "เอาออก" calls it with `null`.
- [ ] **Step 2. Run them and watch them fail.**
- [ ] **Step 3. Implement it.**
- [ ] **Step 4. Run the tests again.** Expected: they pass.

### Task 5: Verify

- [ ] Run `npx tsc -p tsconfig.electron.json --noEmit && npx tsc -p tsconfig.json --noEmit`, then `env -u BBT_UNLOCK_PROJECTS npm test`.
- [ ] Check in the dev preview:
  - category tabs, the pager, and the first and last pages;
  - creating with an image, and seeing it on home and on the card;
  - changing and removing the image.

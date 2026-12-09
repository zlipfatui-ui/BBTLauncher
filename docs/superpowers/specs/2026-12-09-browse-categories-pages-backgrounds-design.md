# Modrinth categories and pages, instance backgrounds: design

The owner approved this design in chat on 2026-12-09 ("ลุยเลย"). It builds on `2026-12-08-custom-instances-design.md`.

## Why

- **Browsing.** Players who browse Modrinth inside the launcher want two things:
  - to narrow the results by Modrinth's own categories;
  - to jump between pages ("‹ 1 2 3 … 100 ›") instead of pressing "ดูเพิ่ม" again and again.
- **Backgrounds.** Players want their own picture behind an instance. Today home shows an empty starfield for an instance.

## Approaches

- **Categories.**
  - Picked: one row of tabs per kind, using Modrinth's own "categories" tags. The player picks one at a time, and "ทั้งหมด" clears the filter.
  - Rejected: a Modrinth-style sidebar with several filters at once (features, resolution, performance). It is more UI than was asked for.
- **Pages.**
  - Picked: a numbered pager, ‹ 1 2 3 … N ›, with 20 results per page. It replaces "ดูเพิ่ม".
  - Modrinth serves deep offsets: offset 20,000 still returns results.
- **Background.**
  - Picked:
    1. The player picks their own image.
    2. The renderer turns it into a JPEG at most 1920 px wide. The browser decodes PNG, JPG and WebP.
    3. Main checks the bytes again and stores them as `background.jpg` in the instance folder.
  - Rejected: decoding in main with `nativeImage`, because it has no WebP. Also rejected: a custom protocol, because it is more setup and screenshots already use data URLs.

## Design

### Categories and pages

- **Category tags.** The tags for each kind live in `src/shared/types.ts` as `modrinthCategories`.
  - Main refuses a category that is not in the kind's list before it builds facets. This is a trust boundary.
- **Search call.** `api.modrinth.search(instanceId, kind, query, offset, category?)`.
- **Renderer behavior.**
  - Category labels are in Thai, and the chip row scrolls sideways.
  - Changing the kind, the category or the page clears the old results at once, the same rule as the kind-switch fix.
  - Typing keeps the old results while the 280 ms wait runs.
  - Every page fetched during the visit is kept, and the next page loads ahead.
- **Pager.**
  - It shows the first page, the last page, and the current page ±1, with at least 3 numbers at each end.
  - Gaps get "…".
  - The pager is hidden when there is only one page.

### Background

- **Create dialog.**
  - It has an optional "รูปพื้นหลัง" tile. The player clicks it or drops an image on it, sees a preview, and can remove the image again.
- **Saving at creation.** `api.instances.create({ ...input, background?: Uint8Array })`.
  - Main checks the image before it creates anything.
- **Changing it later.** `api.instances.setBackground(id, bytes | null)` changes or removes the background.
  - On the details page ("ข้อมูลโปรเจกต์") of an instance, a "รูปพื้นหลัง" row has "เปลี่ยนรูป" and "เอาออก".
  - This also lets instances made in 0.4.9 get a background.
- **Version stamp.** `InstanceSummary.background?: string` holds the ISO time the background was set, and versions the cached image.
- **Reading it.** `api.instances.background(id)` returns a data URL, the same way screenshots do.
- **Where it shows.**
  - On home, the image replaces the starfield, and its blurred copy backs the pages.
  - On the worlds page, the image replaces the sky art on the instance card.
- **Limits.**
  - The source image is at most 15 MB.
  - The stored JPEG is at most 4 MB.
  - Main must be able to decode it as an image.

## Non-goals

- Filters for features, resolution or performance.
- Sorting.
- Backgrounds for Featured projects.
- Animated images.

## Left to the builder

- Exact CSS.

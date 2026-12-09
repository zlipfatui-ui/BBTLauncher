import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import type {
  InstanceLoader,
  InstanceMinecraft,
  InstanceSummary,
  LauncherProject,
  LoaderVersionList,
  ModrinthHit,
  ModrinthSearchResult,
  ProjectContentKind,
} from "../shared/types";
import { modrinthCategories, modrinthPageSize } from "../shared/types";
import type { LauncherApi } from "./launcherApi";
import { backgroundJpeg } from "./background-image";
import { operationError } from "./operation-error";
import { Icon } from "./Visuals";
import "./design/instances.css";

export const loaderLabel: Record<InstanceLoader, string> = { forge: "Forge", neoforge: "NeoForge", fabric: "Fabric" };

/** Instances ride the existing project pipeline, so the home screen sees them as projects. */
export function instanceProject(instance: InstanceSummary): LauncherProject {
  return {
    id: instance.id,
    title: instance.name,
    statusText: "",
    seasonLabel: "Instance ของคุณ",
    // Display only: the launch picks the loader and Java from the instance itself (the details page shows Java as "อัตโนมัติ").
    minecraft: { version: instance.minecraft.version, loader: "forge", loaderVersion: instance.minecraft.loaderVersion, javaMajor: 17 },
    artwork: { cover: "", gallery: [] },
    files: [],
  };
}

const backgroundTypes = "image/png,image/jpeg,image/webp";
type PickedBackground = { bytes: Uint8Array; url: string };

/** Each instance's own picture as a data URL, fetched again only when its stamp changes. */
export function useInstanceBackgrounds(api: LauncherApi, instances: InstanceSummary[]): Record<string, string> {
  const [loaded, setLoaded] = useState<Record<string, string>>({});
  const asked = useRef(new Map<string, string>());
  useEffect(() => {
    for (const { id, background: stamp } of instances) {
      if (!stamp || asked.current.get(id) === stamp) continue;
      asked.current.set(id, stamp);
      api.instances
        .background(id)
        .then((url) => setLoaded((current) => ({ ...current, [id]: url })))
        .catch(() => asked.current.delete(id));
    }
  }, [api, instances]);
  // The old picture stays up while a new one loads; a removed one goes at once.
  return Object.fromEntries(instances.filter((item) => item.background && loaded[item.id]).map((item) => [item.id, loaded[item.id]]));
}

export function TrashIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="i-svg">
      <path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 12.5h9l1-12.5M10 11v5M14 11v5" />
    </svg>
  );
}

export function PlusIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="i-svg">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

/** The night sky every instance gets until it has art of its own: stars, a glow, two ridges. */
export function SkyArt({ className = "" }: { className?: string }) {
  return (
    <span className={`i-sky ${className}`} aria-hidden="true">
      <span className="a-stars" />
      <span className="a-world-glow" />
      <svg className="a-world-hills" viewBox="0 0 600 220" preserveAspectRatio="none">
        <path d="M0 130 L70 92 L126 120 L218 44 L280 96 L328 70 L424 140 L482 106 L600 164 V220 H0 Z" fill="#08080a" />
        <path d="M0 130 L70 92 L126 120 L218 44 L280 96 L328 70 L424 140 L482 106 L600 164" stroke="rgba(255,255,255,.32)" vectorEffect="non-scaling-stroke" />
        <path d="M0 172 L90 138 L170 176 L280 114 L370 170 L440 140 L600 200 V220 H0 Z" fill="#000" />
        <path d="M0 172 L90 138 L170 176 L280 114 L370 170 L440 140 L600 200" stroke="rgba(255,255,255,.6)" vectorEffect="non-scaling-stroke" />
      </svg>
    </span>
  );
}

export function InstanceCard({
  name,
  minecraft,
  art,
  index,
  closed = false,
  selected = false,
  disabled,
  onSelect,
  onKeep,
  onDelete,
}: {
  name: string;
  minecraft: InstanceMinecraft;
  /** The instance's own background, shown in place of the sky. */
  art?: string;
  index: number;
  /** A Featured project the dashboard closed: it can only be kept or trashed. */
  closed?: boolean;
  selected?: boolean;
  disabled: boolean;
  onSelect?(): void;
  onKeep?(): void;
  onDelete(): void;
}) {
  const meta = `${loaderLabel[minecraft.loader]} ${minecraft.loaderVersion} · Minecraft ${minecraft.version}`;
  const remove = (
    <button
      className="i-card-del a-glass a-btn"
      aria-label={`ลบ ${name}`}
      title={closed ? "ลบโปรเจกต์นี้" : "ลบ Instance"}
      disabled={selected && disabled}
      onClick={onDelete}
    >
      <TrashIcon />
    </button>
  );
  if (closed) {
    return (
      <div className="i-card is-closed a-rise" style={{ "--i": index } as CSSProperties}>
        <SkyArt />
        <span className="a-world-badge a-glass">
          <Icon name="lock" />
          ปิดแล้ว
        </span>
        <span className="i-card-copy">
          <span className="i-card-name">{name}</span>
          <span className="i-card-meta">{meta}</span>
        </span>
        <button className="a-white i-keep" onClick={onKeep}>
          เก็บไว้เล่นต่อ
        </button>
        {remove}
      </div>
    );
  }
  // A div, not a button: the card holds two buttons (select, delete) side by side.
  return (
    <div
      className={`i-card a-rise${selected ? " is-selected" : ""}${!selected && disabled ? " is-disabled" : ""}`}
      style={{ "--i": index } as CSSProperties}
    >
      {art ? (
        <>
          <img className="a-world-art" src={art} alt="" draggable={false} />
          <span className="a-world-shade" aria-hidden="true" />
        </>
      ) : (
        <SkyArt />
      )}
      <span className="a-world-check" aria-hidden="true">
        <Icon name="check" />
      </span>
      <span className="i-card-copy">
        <span className="i-card-name">{name}</span>
        <span className="i-card-meta">{meta}</span>
      </span>
      <button
        className="i-card-hit"
        aria-pressed={selected}
        aria-label={`${name} ${meta}`}
        disabled={!selected && disabled}
        onClick={onSelect}
      />
      {remove}
    </div>
  );
}

export function ConfirmDialog({
  eyebrow,
  title,
  body,
  confirmLabel,
  onCancel,
  onConfirm,
}: {
  eyebrow: string;
  title: string;
  body: string;
  confirmLabel: string;
  onCancel(): void;
  onConfirm(): void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => cancelRef.current?.focus(), []);
  return (
    <div className="i-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onCancel()}>
      <section
        className="i-dialog i-confirm a-glass-dark"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="i-confirm-title"
        aria-describedby="i-confirm-body"
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          onCancel();
        }}
      >
        <header className="i-dialog-head">
          <div>
            <p className="a-eyebrow">
              <Icon name="a-sparkle" />
              {eyebrow}
            </p>
            <h2 id="i-confirm-title">{title}</h2>
          </div>
        </header>
        <p id="i-confirm-body" className="i-confirm-body">
          {body}
        </p>
        <footer className="i-dialog-foot">
          <span className="a-flex" />
          <button ref={cancelRef} className="a-ghost" onClick={onCancel}>
            ยกเลิก
          </button>
          <button className="a-white i-submit" onClick={onConfirm}>
            <TrashIcon />
            {confirmLabel}
          </button>
        </footer>
      </section>
    </div>
  );
}

const loaders: InstanceLoader[] = ["forge", "neoforge", "fabric"];

/** Design A dropdown: the native select popup is OS-styled and cannot be themed. */
function Picker({
  label,
  value,
  options,
  recommended,
  disabled = false,
  onChange,
}: {
  label: string;
  value: string;
  options: string[];
  recommended?: string;
  disabled?: boolean;
  onChange(value: string): void;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (!open) return;
    setActive(Math.max(0, options.indexOf(value)));
    const outside = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", outside);
    return () => document.removeEventListener("mousedown", outside);
  }, [open, options, value]);
  useEffect(() => {
    if (open) list.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [open, active]);
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);
  function choose(next: string) {
    onChange(next);
    setOpen(false);
  }
  function onKey(event: KeyboardEvent) {
    if (disabled || options.length === 0) return;
    if (!open) {
      if (event.key === "ArrowDown" || event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (event.key === "Escape") {
      // Close only the menu, not the dialog around it.
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((current) => (current + step + options.length) % options.length);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      choose(options[active]);
    } else if (event.key === "Tab") {
      setOpen(false);
    }
  }
  return (
    <div className="i-picker" ref={root} onKeyDown={onKey}>
      <button
        type="button"
        className={`a-field i-picker-btn${open ? " is-open" : ""}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${label} ${value}`}
        disabled={disabled || options.length === 0}
        onClick={() => setOpen((current) => !current)}
      >
        <span>{value}</span>
        {value === recommended && <span className="i-tag">แนะนำ</span>}
        <svg className="i-chevron" viewBox="0 0 24 24" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open && (
        <ul className="i-menu" role="listbox" aria-label={label} ref={list}>
          {options.map((option, i) => (
            <li
              key={option}
              role="option"
              aria-selected={option === value}
              className={i === active ? "is-active" : undefined}
              onMouseEnter={() => setActive(i)}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(option)}
            >
              <span>{option}</span>
              {option === recommended && <span className="i-tag">แนะนำ</span>}
              {option === value && <Icon name="check" className="i-menu-check" />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function recommendedFor(list: LoaderVersionList, minecraftVersion: string): string {
  const entry = list.loaderVersions[minecraftVersion];
  return entry?.recommended ?? entry?.versions[0] ?? "";
}

function BackgroundTile({ value, onChange }: { value: PickedBackground | null; onChange(next: PickedBackground | null): void }) {
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  async function take(file: File | undefined) {
    if (!file) return;
    setError("");
    setReading(true);
    try {
      onChange(await backgroundJpeg(file));
    } catch (reason) {
      setError(operationError(reason, "เปิดรูปนี้ไม่ได้"));
    } finally {
      setReading(false);
    }
  }
  return (
    <div className="i-label">
      <span>
        รูปพื้นหลัง <span className="i-optional">ไม่บังคับ</span>
      </span>
      <div
        className={`i-bg-tile${value ? " has-picture" : ""}`}
        onDragOver={(event) => {
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
        }}
        onDrop={(event) => {
          event.preventDefault();
          void take(event.dataTransfer.files[0]);
        }}
      >
        {value && <img className="i-bg-preview" src={value.url} alt="ตัวอย่างรูปพื้นหลัง" draggable={false} />}
        <button type="button" className="i-bg-pick a-btn" disabled={reading} onClick={() => input.current?.click()}>
          <Icon name="a-image" />
          {reading ? "กำลังเปิดรูป…" : value ? "เปลี่ยนรูป" : "เลือกรูป หรือลากมาวาง"}
        </button>
        {value && (
          <button type="button" className="i-bg-clear a-round a-glass a-btn" aria-label="เอารูปพื้นหลังออก" onClick={() => onChange(null)}>
            <Icon name="close" />
          </button>
        )}
        <input
          ref={input}
          type="file"
          hidden
          accept={backgroundTypes}
          aria-label="ไฟล์รูปพื้นหลัง"
          onChange={(event) => {
            void take(event.target.files?.[0]);
            event.target.value = "";
          }}
        />
      </div>
      {error && (
        <p className="i-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** The details-page row that changes or removes an instance's background right away. */
export function BackgroundRow({
  api,
  instance,
  onSaved,
  onError,
}: {
  api: LauncherApi;
  instance: InstanceSummary;
  onSaved(instance: InstanceSummary): void;
  onError(message: string): void;
}) {
  const [saving, setSaving] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  async function save(read: () => Promise<Uint8Array | null>) {
    setSaving(true);
    try {
      onSaved(await api.instances.setBackground(instance.id, await read()));
    } catch (reason) {
      onError(operationError(reason, "เปลี่ยนรูปพื้นหลังไม่สำเร็จ"));
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="i-bg-row">
      <dt>รูปพื้นหลัง</dt>
      <dd>
        <button className="i-bg-btn a-btn" disabled={saving} onClick={() => input.current?.click()}>
          เปลี่ยนรูป
        </button>
        {instance.background && (
          <button className="i-bg-btn a-btn" disabled={saving} onClick={() => void save(async () => null)}>
            เอาออก
          </button>
        )}
        <input
          ref={input}
          type="file"
          hidden
          accept={backgroundTypes}
          aria-label="ไฟล์รูปพื้นหลัง"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void save(async () => (await backgroundJpeg(file)).bytes);
          }}
        />
      </dd>
    </div>
  );
}

export function CreateInstanceDialog({
  api,
  onClose,
  onCreated,
}: {
  api: LauncherApi;
  onClose(): void;
  onCreated(instance: InstanceSummary): void;
}) {
  const [name, setName] = useState("");
  const [loader, setLoader] = useState<InstanceLoader>("fabric");
  const [list, setList] = useState<LoaderVersionList | null>(null);
  const [listError, setListError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [mc, setMc] = useState("");
  const [loaderVersion, setLoaderVersion] = useState("");
  const [background, setBackground] = useState<PickedBackground | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const nameRef = useRef<HTMLInputElement>(null);
  const mcRef = useRef(mc);
  mcRef.current = mc;
  useEffect(() => nameRef.current?.focus(), []);
  // Each loader has its own list; keep the chosen Minecraft version when the new list has it.
  useEffect(() => {
    let live = true;
    setList(null);
    setListError("");
    api.instances
      .versions(loader)
      .then((next) => {
        if (!live) return;
        const nextMc = next.minecraft.includes(mcRef.current) ? mcRef.current : (next.minecraft[0] ?? "");
        setList(next);
        setMc(nextMc);
        setLoaderVersion(recommendedFor(next, nextMc));
      })
      .catch((reason) => {
        if (live) setListError(operationError(reason, "โหลดรายการเวอร์ชันไม่สำเร็จ"));
      });
    return () => {
      live = false;
    };
  }, [api, loader, attempt]);
  function pickMc(next: string) {
    setMc(next);
    if (list) setLoaderVersion(recommendedFor(list, next));
  }
  async function submit() {
    setSaving(true);
    setError("");
    try {
      onCreated(
        await api.instances.create({
          name: name.trim(),
          loader,
          minecraftVersion: mc,
          loaderVersion,
          ...(background ? { background: background.bytes } : {}),
        }),
      );
    } catch (reason) {
      setError(operationError(reason, "สร้าง Instance ไม่สำเร็จ"));
      setSaving(false);
    }
  }
  function onKey(event: KeyboardEvent) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    onClose();
  }
  const versions = (list && list.loaderVersions[mc]?.versions) || [];
  const loading = !list && !listError;
  const ready = name.trim().length > 0 && !!list && !!mc && !!loaderVersion && !saving;
  return (
    <div className="i-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="i-dialog a-glass-dark" role="dialog" aria-modal="true" aria-labelledby="i-create-title" onKeyDown={onKey}>
        <span className="a-stars a-stars-top i-dialog-stars" aria-hidden="true" />
        <header className="i-dialog-head">
          <div>
            <p className="a-eyebrow">
              <Icon name="a-sparkle" />
              Instance ใหม่
            </p>
            <h2 id="i-create-title">สร้างโลกของคุณเอง</h2>
          </div>
          <button className="a-round a-glass a-btn" aria-label="ปิด" onClick={onClose}>
            <Icon name="close" />
          </button>
        </header>
        <label className="i-label">
          ชื่อ
          <input
            ref={nameRef}
            className="a-field"
            value={name}
            maxLength={40}
            placeholder="เช่น Create กับเพื่อน"
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <div className="i-label">
          Loader
          <div className="i-seg a-glass" role="radiogroup" aria-label="Loader" style={{ "--seg": loaders.indexOf(loader) } as CSSProperties}>
            <span className="i-seg-thumb" aria-hidden="true" />
            {loaders.map((item) => (
              <button key={item} type="button" role="radio" aria-checked={item === loader} onClick={() => setLoader(item)}>
                {loaderLabel[item]}
              </button>
            ))}
          </div>
        </div>
        <div className="i-row">
          <div className="i-label">
            Minecraft
            <Picker
              label="เวอร์ชัน Minecraft"
              value={loading ? "กำลังโหลด…" : mc || "—"}
              options={list?.minecraft ?? []}
              disabled={!list}
              onChange={pickMc}
            />
          </div>
          <div className="i-label">
            {loaderLabel[loader]}
            <Picker
              label={`เวอร์ชัน ${loaderLabel[loader]}`}
              value={loading ? "กำลังโหลด…" : loaderVersion || "—"}
              options={versions}
              recommended={list?.loaderVersions[mc]?.recommended}
              disabled={!list}
              onChange={setLoaderVersion}
            />
          </div>
        </div>
        <BackgroundTile value={background} onChange={setBackground} />
        {listError && (
          <p className="i-error" role="alert">
            {listError}
            <button type="button" className="i-retry" onClick={() => setAttempt((current) => current + 1)}>
              ลองใหม่
            </button>
          </p>
        )}
        {error && (
          <p className="i-error" role="alert">
            {error}
          </p>
        )}
        <footer className="i-dialog-foot">
          <span className="i-hint">เพิ่มม็อดทีหลังได้ในหน้าคอนเทนต์</span>
          <button className="a-ghost" onClick={onClose}>
            ยกเลิก
          </button>
          <button className="a-white i-submit" disabled={!ready} onClick={() => void submit()}>
            {saving ? "กำลังสร้าง…" : "สร้าง Instance"}
            <Icon name="arrow" />
          </button>
        </footer>
      </section>
    </div>
  );
}

const kindNoun: Record<ProjectContentKind, string> = { mods: "ม็อด", resourcepacks: "resource pack", shaderpacks: "shader" };
const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
/** Thai names for Modrinth's category tags (the tags themselves are in modrinthCategories). */
const categoryLabel: Record<string, string> = {
  optimization: "เพิ่มประสิทธิภาพ",
  utility: "เครื่องมือ",
  library: "ไลบรารี",
  adventure: "ผจญภัย",
  technology: "เทคโนโลยี",
  magic: "เวทมนตร์",
  decoration: "ตกแต่ง",
  worldgen: "สร้างโลก",
  mobs: "สิ่งมีชีวิต",
  storage: "เก็บของ",
  equipment: "อุปกรณ์",
  food: "อาหาร",
  "game-mechanics": "กลไกเกม",
  transportation: "การเดินทาง",
  management: "จัดการ",
  economy: "เศรษฐกิจ",
  social: "โซเชียล",
  minigame: "มินิเกม",
  cursed: "แปลก ๆ",
  "vanilla-like": "แบบเกมเดิม",
  realistic: "สมจริง",
  "semi-realistic": "กึ่งสมจริง",
  simplistic: "เรียบง่าย",
  themed: "ธีม",
  tweaks: "ปรับแต่ง",
  combat: "ต่อสู้",
  modded: "สำหรับม็อด",
  fantasy: "แฟนตาซี",
  cartoon: "การ์ตูน",
};

/** Pager buttons: first, last, the current page ±1 with at least three at each end, and "…" for gaps. */
export function pageItems(current: number, last: number): Array<number | "…"> {
  const from = Math.max(1, Math.min(current - 1, last - 2));
  const to = Math.min(last, Math.max(current + 1, 3));
  const pages = new Set([1, ...Array.from({ length: to - from + 1 }, (_, index) => from + index), last]);
  const items: Array<number | "…"> = [];
  for (const page of pages) {
    const previous = items[items.length - 1];
    if (typeof previous === "number" && page - previous === 2) items.push(previous + 1);
    else if (typeof previous === "number" && page - previous > 2) items.push("…");
    items.push(page);
  }
  return items;
}

type Search = { promise: Promise<ModrinthSearchResult>; result?: ModrinthSearchResult };

/** Search Modrinth for what fits this instance, and install it with its required dependencies. */
export function ModrinthBrowse({
  api,
  instanceId,
  kind,
  minecraft,
  toggle,
  onInstalled,
  onError,
}: {
  api: LauncherApi;
  instanceId: string;
  kind: ProjectContentKind;
  minecraft: InstanceMinecraft;
  toggle: ReactNode;
  onInstalled(): void;
  onError(error: unknown): void;
}) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [page, setPage] = useState(1);
  const [hits, setHits] = useState<ModrinthHit[]>([]);
  const [total, setTotal] = useState(0);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [installs, setInstalls] = useState<Record<string, "busy" | "done">>({});
  // Each kind has its own categories: a new kind starts unfiltered on page 1.
  const [kindShown, setKindShown] = useState(kind);
  if (kindShown !== kind) {
    setKindShown(kind);
    setCategory("");
    setPage(1);
  }
  // IPC calls cannot be aborted, so a newer search simply ignores older answers.
  const generation = useRef(0);
  // Pages asked for on this visit: a page seen once, or loaded ahead, shows again at once.
  const searches = useRef(new Map<string, Search>());
  const shown = useRef({ kind, category, query, page });
  const keyFor = (searchKind: ProjectContentKind, searchCategory: string, text: string, searchPage: number) =>
    `${instanceId}|${searchKind}|${searchCategory}|${text}|${searchPage}`;
  function searchFor(searchKind: ProjectContentKind, searchCategory: string, text: string, searchPage: number): Search {
    const key = keyFor(searchKind, searchCategory, text, searchPage);
    const known = searches.current.get(key);
    if (known) return known;
    const search: Search = {
      promise: api.modrinth.search(instanceId, searchKind, text, (searchPage - 1) * modrinthPageSize, searchCategory || undefined),
    };
    search.promise.then(
      (result) => {
        search.result = result;
      },
      () => searches.current.delete(key),
    );
    searches.current.set(key, search);
    return search;
  }
  useEffect(() => {
    // The other kinds load ahead, so switching kinds does not wait for Modrinth.
    for (const other of Object.keys(kindNoun) as ProjectContentKind[]) searchFor(other, "", "", 1);
  }, [api, instanceId]);
  useEffect(() => {
    const run = ++generation.current;
    const before = shown.current;
    const typed = before.query !== query;
    // Never show another kind's, category's or page's results while these load.
    if (before.kind !== kind || before.category !== category || before.page !== page) setHits([]);
    if (before.kind !== kind || before.category !== category) setTotal(0);
    shown.current = { kind, category, query, page };
    const text = query.trim();
    const show = (result: ModrinthSearchResult) => {
      setHits(result.hits);
      setTotal(result.total);
      setStatus("ready");
      // The next page loads ahead, so paging forward does not wait for Modrinth.
      if (page * modrinthPageSize < result.total) searchFor(kind, category, text, page + 1);
    };
    const ready = searches.current.get(keyFor(kind, category, text, page))?.result;
    if (ready) {
      show(ready);
      return;
    }
    setStatus("loading");
    // Only typing waits a moment; switching kind, category or page searches at once.
    const timer = setTimeout(() => {
      searchFor(kind, category, text, page).promise.then(
        (result) => {
          if (run === generation.current) show(result);
        },
        () => {
          if (run === generation.current) setStatus("error");
        },
      );
    }, typed ? 280 : 0);
    return () => clearTimeout(timer);
  }, [api, instanceId, kind, category, query, page]);
  const lastPage = Math.max(1, Math.ceil(total / modrinthPageSize));
  async function install(hit: ModrinthHit) {
    setInstalls((current) => ({ ...current, [hit.projectId]: "busy" }));
    try {
      await api.modrinth.install(instanceId, kind, hit.projectId);
      setInstalls((current) => ({ ...current, [hit.projectId]: "done" }));
      onInstalled();
    } catch (reason) {
      setInstalls(({ [hit.projectId]: _failed, ...rest }) => rest);
      onError(reason);
    }
  }
  return (
    <>
      <div className="a-list-head">
        {toggle}
        <label className="a-field a-search">
          <Icon name="search" />
          <input
            aria-label={`ค้นหา${kindNoun[kind]}บน Modrinth`}
            placeholder={`ค้นหา${kindNoun[kind]} · ${loaderLabel[minecraft.loader]} ${minecraft.version}`}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setPage(1);
            }}
          />
        </label>
        <span className="a-flex" />
        <span className="a-count">Modrinth · {status === "loading" && hits.length === 0 ? "…" : compact.format(total)}</span>
      </div>
      <div
        className="i-cats"
        role="tablist"
        aria-label="หมวดหมู่"
        onWheel={(event) => {
          // A mouse wheel scrolls the chip row sideways.
          event.currentTarget.scrollLeft += event.deltaY;
        }}
      >
        {["", ...modrinthCategories[kind]].map((item) => (
          <button
            key={item || "all"}
            type="button"
            role="tab"
            className="i-cat a-btn"
            aria-selected={item === category}
            onClick={() => {
              setCategory(item);
              setPage(1);
            }}
          >
            {item ? (categoryLabel[item] ?? item) : "ทั้งหมด"}
          </button>
        ))}
      </div>
      <div className="a-list" key={`${kind}-${category}-${query}-${page}`}>
        {status === "loading" && hits.length === 0 ? <div className="a-list-state">กำลังค้นหา…</div> : null}
        {status === "error" ? <div className="a-list-state is-error">ต่อ Modrinth ไม่ได้ ลองใหม่อีกครั้ง</div> : null}
        {status === "ready" && hits.length === 0 ? <div className="a-list-state">ไม่พบ{kindNoun[kind]}ที่ตรงกับ Instance นี้</div> : null}
        {status !== "error" &&
          hits.map((hit) => {
            const state = installs[hit.projectId] ?? (hit.installed ? "done" : undefined);
            return (
              <article className="a-entry i-hit" key={hit.projectId}>
                <span className="a-entry-icon i-hit-icon">
                  {hit.iconUrl ? <img src={hit.iconUrl} alt="" loading="lazy" draggable={false} /> : <Icon name="a-cube" />}
                </span>
                <span className="a-entry-copy">
                  <strong title={hit.title}>
                    {hit.title} <span className="i-hit-by">โดย {hit.author}</span>
                  </strong>
                  <small title={hit.description}>{hit.description}</small>
                </span>
                <span className="i-hit-downloads">↓ {compact.format(hit.downloads)}</span>
                <button
                  className={`a-glass a-btn a-small i-install${state === "done" ? " is-done" : ""}`}
                  disabled={!!state}
                  onClick={() => void install(hit)}
                >
                  {state === "done" ? <Icon name="check" /> : null}
                  {state === "busy" ? "กำลังลง…" : state === "done" ? "ติดตั้งแล้ว" : "ติดตั้ง"}
                </button>
              </article>
            );
          })}
      </div>
      {status !== "error" && lastPage > 1 ? (
        <nav className="i-pager" aria-label="หน้าผลค้นหา">
          <button type="button" className="i-page i-page-prev a-btn" aria-label="หน้าก่อนหน้า" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            <Icon name="chevron" />
          </button>
          {pageItems(page, lastPage).map((item, index) =>
            item === "…" ? (
              <span key={`gap-${index}`} className="i-page-gap" aria-hidden="true">
                …
              </span>
            ) : (
              <button
                key={item}
                type="button"
                className="i-page a-btn"
                aria-current={item === page ? "page" : undefined}
                onClick={() => setPage(item)}
              >
                {item}
              </button>
            ),
          )}
          <button type="button" className="i-page a-btn" aria-label="หน้าถัดไป" disabled={page >= lastPage} onClick={() => setPage(page + 1)}>
            <Icon name="chevron" />
          </button>
        </nav>
      ) : null}
    </>
  );
}

export function ContentModeToggle({ browsing, onChange }: { browsing: boolean; onChange(browsing: boolean): void }) {
  return (
    <div className="i-seg i-seg-small a-glass" role="tablist" aria-label="โหมดคอนเทนต์" style={{ "--seg": browsing ? 1 : 0 } as CSSProperties}>
      <span className="i-seg-thumb" aria-hidden="true" />
      <button type="button" role="tab" aria-selected={!browsing} onClick={() => onChange(false)}>
        ติดตั้งแล้ว
      </button>
      <button type="button" role="tab" aria-selected={browsing} onClick={() => onChange(true)}>
        ค้นหา Modrinth
      </button>
    </div>
  );
}

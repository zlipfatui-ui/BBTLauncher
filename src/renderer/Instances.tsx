import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import type {
  InstanceLoader,
  InstanceMinecraft,
  InstanceSummary,
  LauncherProject,
  LoaderVersionList,
  ModrinthHit,
  ProjectContentKind,
} from "../shared/types";
import type { LauncherApi } from "./launcherApi";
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
      <SkyArt />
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
      onCreated(await api.instances.create({ name: name.trim(), loader, minecraftVersion: mc, loaderVersion }));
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
  const [hits, setHits] = useState<ModrinthHit[]>([]);
  const [total, setTotal] = useState(0);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [loadingMore, setLoadingMore] = useState(false);
  const [installs, setInstalls] = useState<Record<string, "busy" | "done">>({});
  // IPC calls cannot be aborted, so a newer search simply ignores older answers.
  const generation = useRef(0);
  useEffect(() => {
    const run = ++generation.current;
    setStatus("loading");
    setLoadingMore(false);
    const timer = setTimeout(() => {
      api.modrinth
        .search(instanceId, kind, query, 0)
        .then((result) => {
          if (run !== generation.current) return;
          setHits(result.hits);
          setTotal(result.total);
          setStatus("ready");
        })
        .catch(() => {
          if (run === generation.current) setStatus("error");
        });
    }, 280);
    return () => clearTimeout(timer);
  }, [api, instanceId, kind, query]);
  function loadMore() {
    const run = generation.current;
    setLoadingMore(true);
    api.modrinth
      .search(instanceId, kind, query, hits.length)
      .then((result) => {
        if (run !== generation.current) return;
        setHits((current) => [...current, ...result.hits.filter((hit) => !current.some((item) => item.projectId === hit.projectId))]);
        setTotal(result.total);
      })
      .catch((reason) => {
        if (run === generation.current) onError(reason);
      })
      .finally(() => {
        if (run === generation.current) setLoadingMore(false);
      });
  }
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
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <span className="a-flex" />
        <span className="a-count">Modrinth · {compact.format(total)}</span>
      </div>
      <div className="a-list" key={`${kind}-${query}`}>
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
        {status === "ready" && hits.length < total ? (
          <button className="a-glass a-btn a-small i-more" disabled={loadingMore} onClick={loadMore}>
            {loadingMore ? "กำลังโหลด…" : "ดูเพิ่ม"}
          </button>
        ) : null}
      </div>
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

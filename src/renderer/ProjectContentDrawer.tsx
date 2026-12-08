import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
} from "react";
import type {
  ContentDrawerLayout,
  InstanceMinecraft,
  ProjectContentEntry,
  ProjectContentImportResult,
  ProjectContentKind,
} from "../shared/types";
import type { LauncherApi } from "./launcherApi";
import { Icon, PageHead } from "./Visuals";
import { ContentModeToggle, ModrinthBrowse } from "./Instances";

const contentKinds: Array<{
  kind: ProjectContentKind;
  label: string;
  accept: string;
  icon: string;
}> = [
  { kind: "mods", label: "MODS", accept: ".jar", icon: "a-cube" },
  { kind: "resourcepacks", label: "RESOURCE PACKS", accept: ".zip", icon: "a-image" },
  { kind: "shaderpacks", label: "SHADERS", accept: ".zip", icon: "a-sparkle" },
];

const emptyEntries: Record<ProjectContentKind, ProjectContentEntry[]> = {
  mods: [],
  resourcepacks: [],
  shaderpacks: [],
};

interface ProjectContentDrawerProps {
  api: LauncherApi;
  projectId: string;
  projectTitle: string;
  projectSeason: string;
  projectMonogram: string;
  open: boolean;
  layout: ContentDrawerLayout;
  refreshKey: number;
  /** Set for a player's instance, so the page can search Modrinth for it. */
  browse?: InstanceMinecraft;
  onOpenChange(open: boolean): void;
  onLayoutChange(layout: ContentDrawerLayout): void;
}

interface ConflictState {
  files: File[];
  result: ProjectContentImportResult;
}

function readableError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const finalMessage = message
    .split("\n")[0]
    .replace(/^Error invoking remote method '[^']+': Error: /, "")
    .replace(/^Error: /, "");
  return finalMessage || "Something went wrong.";
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024)
    return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

// Thai short date on the Gregorian calendar, as the design shows it: 5 มิ.ย. 2026.
const modifiedFormat = new Intl.DateTimeFormat("th-TH-u-ca-gregory", {
  day: "numeric",
  month: "short",
  year: "numeric",
});
function formatModified(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return "ไม่ทราบวันที่";
  return modifiedFormat.format(date);
}

function resultNotice(result: ProjectContentImportResult): string {
  const parts: string[] = [];
  if (result.imported.length)
    parts.push(
      `Added ${result.imported.length} file${result.imported.length === 1 ? "" : "s"}.`,
    );
  if (result.rejected.length) {
    parts.push(
      result.rejected
        .map((entry) => `${entry.name}: ${entry.message}`)
        .join(" "),
    );
  }
  return parts.join(" ") || "No files were added.";
}

export function ProjectContentDrawer({
  api,
  projectId,
  projectTitle,
  projectSeason,
  projectMonogram,
  open,
  layout,
  refreshKey,
  browse,
  onOpenChange,
  onLayoutChange,
}: ProjectContentDrawerProps) {
  const [browsing, setBrowsing] = useState(false);
  const [query, setQuery] = useState("");
  const [activeKind, setActiveKind] = useState<ProjectContentKind>("mods");
  const [entries, setEntries] = useState(emptyEntries);
  const [loading, setLoading] = useState<Record<ProjectContentKind, boolean>>({
    mods: false,
    resourcepacks: false,
    shaderpacks: false,
  });
  const [errors, setErrors] = useState<
    Partial<Record<ProjectContentKind, string>>
  >({});
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState("");
  const [conflict, setConflict] = useState<ConflictState | null>(null);
  const [deleteEntry, setDeleteEntry] = useState<ProjectContentEntry | null>(
    null,
  );
  const [working, setWorking] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const openRef = useRef(open);
  const activeConfig =
    contentKinds.find((entry) => entry.kind === activeKind) ?? contentKinds[0];

  useEffect(() => {
    openRef.current = open;
  }, [open]);

  const loadKind = useCallback(
    async (kind: ProjectContentKind) => {
      setLoading((current) => ({ ...current, [kind]: true }));
      setErrors((current) => ({ ...current, [kind]: undefined }));
      try {
        const result = await api.project.content.list(projectId, kind);
        setEntries((current) => ({ ...current, [kind]: result.entries }));
      } catch (error) {
        setErrors((current) => ({ ...current, [kind]: readableError(error) }));
      } finally {
        setLoading((current) => ({ ...current, [kind]: false }));
      }
    },
    [api, projectId],
  );

  const loadAll = useCallback(async () => {
    await Promise.all(contentKinds.map(({ kind }) => loadKind(kind)));
  }, [loadKind]);

  useEffect(() => {
    if (open) void loadAll();
  }, [loadAll, open, refreshKey]);

  async function importFiles(files: File[], overwrite = false) {
    if (!files.length || working) return;
    setWorking(true);
    setNotice("");
    try {
      const result = await api.project.content.importFiles(
        projectId,
        activeKind,
        files,
        overwrite,
      );
      if (result.status === "needs-confirmation") {
        setConflict({ files, result });
        if (result.rejected.length) setNotice(resultNotice(result));
      } else {
        setConflict(null);
        setNotice(resultNotice(result));
        await loadKind(activeKind);
      }
    } catch (error) {
      setNotice(readableError(error));
    } finally {
      setWorking(false);
    }
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    void importFiles(Array.from(event.dataTransfer.files));
  }

  async function confirmOverwrite() {
    if (!conflict) return;
    await importFiles(conflict.files, true);
  }

  async function confirmDelete() {
    if (!deleteEntry || working) return;
    setWorking(true);
    try {
      await api.project.content.trash(
        projectId,
        deleteEntry.kind,
        deleteEntry.relativePath,
      );
      setDeleteEntry(null);
      setNotice(`${deleteEntry.name} moved to the Recycle Bin.`);
      await loadKind(deleteEntry.kind);
    } catch (error) {
      setNotice(readableError(error));
      setDeleteEntry(null);
    } finally {
      setWorking(false);
    }
  }

  async function toggleEntry(entry: ProjectContentEntry) {
    if (working) return;
    const nextEnabled = !entry.enabled;
    setWorking(true);
    setNotice("");
    try {
      await api.project.content.setEnabled(
        projectId,
        entry.kind,
        entry.relativePath,
        nextEnabled,
      );
      await loadKind(entry.kind);
      setNotice(`${entry.name} ${nextEnabled ? "enabled" : "disabled"}.`);
    } catch (error) {
      setNotice(readableError(error));
    } finally {
      setWorking(false);
    }
  }

  async function openFolder() {
    try {
      await api.project.content.openFolder(projectId, activeKind);
    } catch (error) {
      setNotice(readableError(error));
    }
  }

  const activeEntries = entries[activeKind].filter((entry) =>
    entry.name.toLowerCase().includes(query.toLowerCase()),
  );
  const activeError = errors[activeKind];

  return (
    <>
      <PageHead eyebrow={`${projectTitle} · ไฟล์ในโปรเจกต์`} title="คอนเทนต์และม็อด">
        <button type="button" className="a-glass a-btn a-head-btn" onClick={() => void openFolder()}>
          <Icon name="a-folder" />
          Open Folder
        </button>
      </PageHead>
      <div className="a-content" aria-label={`${projectTitle} content library`}>
        <div className="a-content-side">
          <div className="a-tabs a-glass a-rise" style={{ "--i": 1 } as CSSProperties} role="tablist" aria-label="ประเภทคอนเทนต์">
            {contentKinds.map((item) => (
              <button
                key={item.kind}
                className="a-tab"
                type="button"
                role="tab"
                aria-selected={item.kind === activeKind}
                onClick={() => {
                  setActiveKind(item.kind);
                  setDragging(false);
                  setNotice("");
                }}
              >
                <Icon name={item.icon} />
                <span className="a-tab-label">{item.label}</span>
                <span className="a-tab-count">
                  {loading[item.kind] ? "…" : entries[item.kind].length}
                </span>
              </button>
            ))}
          </div>
          <div
            className={`content-drop-zone a-drop a-rise${dragging ? " dragging" : ""}`}
            style={{ "--i": 2 } as CSSProperties}
            onDragEnter={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragOver={(event) => {
              event.preventDefault();
              event.dataTransfer.dropEffect = "copy";
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node))
                setDragging(false);
            }}
            onDrop={handleDrop}
          >
            <span className="a-drop-icon a-glass" aria-hidden="true">
              <Icon name="a-upload" />
            </span>
            <strong>Drop {activeConfig.accept} files here</strong>
            <small>Multiple files are supported</small>
            <button
              type="button"
              className="a-ghost a-drop-add"
              onClick={() => fileInputRef.current?.click()}
              disabled={working}
            >
              Add Files
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept={activeConfig.accept}
              multiple
              tabIndex={-1}
              onChange={(event) => {
                void importFiles(Array.from(event.target.files ?? []));
                event.target.value = "";
              }}
            />
          </div>
        </div>
        <section
          className="a-content-list a-glass-dark a-rise"
          style={{ "--i": 3 } as CSSProperties}
          aria-label={`${activeConfig.label} ที่ติดตั้ง`}
        >
          {browse && browsing ? (
            <ModrinthBrowse
              api={api}
              instanceId={projectId}
              kind={activeKind}
              minecraft={browse}
              toggle={<ContentModeToggle browsing onChange={setBrowsing} />}
              onInstalled={() => void loadKind(activeKind)}
              onError={(error) => setNotice(readableError(error))}
            />
          ) : (
          <>
          <div className="a-list-head">
            {browse ? <ContentModeToggle browsing={false} onChange={setBrowsing} /> : null}
            <label className="a-field a-search">
              <Icon name="search" />
              <input
                aria-label="ค้นหาคอนเทนต์"
                placeholder="ค้นหารายการ…"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
            <span className="a-flex" />
            <span className="a-count">
              Installed · {activeEntries.length}{" "}
              {activeEntries.length === 1 ? "file" : "files"}
            </span>
          </div>
          <div className="content-entry-list a-list" role="tabpanel" key={activeKind}>
            {loading[activeKind] ? <div className="a-list-state">Loading files…</div> : null}
            {!loading[activeKind] && activeError ? (
              <div className="a-list-state is-error">
                <span>{activeError}</span>
                <button type="button" className="a-glass a-btn a-small" onClick={() => void loadKind(activeKind)}>
                  Retry
                </button>
              </div>
            ) : null}
            {!loading[activeKind] && !activeError && activeEntries.length === 0 ? (
              <div className="a-list-state">
                <strong>No {activeConfig.label.toLowerCase()} added</strong>
                <span>Drop files on the left or choose Add Files.</span>
              </div>
            ) : null}
            {!loading[activeKind] && !activeError
              ? activeEntries.map((entry) => (
                  <article
                    className={`a-entry${entry.enabled ? "" : " is-off"}`}
                    key={entry.relativePath}
                  >
                    <span
                      className="a-entry-icon"
                      title={entry.source === "managed" ? "ไฟล์จาก Modpack" : "ไฟล์ที่เพิ่มเอง"}
                    >
                      <Icon name={entry.source === "managed" ? "a-cube" : "a-file"} />
                    </span>
                    <span className="a-entry-copy">
                      <strong title={entry.name}>{entry.name}</strong>
                      <small>
                        {formatBytes(entry.size)} · {formatModified(entry.modifiedAt)}
                      </small>
                    </span>
                    {entry.canDelete ? (
                      <button
                        className="a-entry-delete"
                        type="button"
                        onClick={() => setDeleteEntry(entry)}
                        aria-label={`Move ${entry.name} to Recycle Bin`}
                        title="Move to Recycle Bin"
                        disabled={working}
                      >
                        <Icon name="close" />
                      </button>
                    ) : null}
                    <button
                      className={`a-toggle${entry.enabled ? " is-on" : ""}`}
                      type="button"
                      role="switch"
                      aria-checked={entry.enabled}
                      aria-label={`${entry.enabled ? "Disable" : "Enable"} ${entry.name}`}
                      title={entry.enabled ? "Disable file" : "Enable file"}
                      onClick={() => void toggleEntry(entry)}
                      disabled={working}
                    >
                      <span aria-hidden="true" />
                    </button>
                  </article>
                ))
              : null}
          </div>
          </>
          )}
          {notice ? (
            <div className="a-content-notice" role="status">
              {notice}
            </div>
          ) : null}
        </section>
      </div>

      {conflict ? (
        <div className="content-modal-backdrop" role="presentation">
          <section
            className="content-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="content-conflict-title"
          >
            <span className="content-modal-mark" aria-hidden="true">
              !
            </span>
            <h2 id="content-conflict-title">Replace existing files?</h2>
            <p>
              {conflict.result.conflicts.length} file
              {conflict.result.conflicts.length === 1 ? "" : "s"} already exist
              in this folder.
            </p>
            <div className="content-conflict-names">
              {conflict.result.conflicts.map((name) => (
                <span key={name}>{name}</span>
              ))}
            </div>
            <div className="content-modal-actions">
              <button
                type="button"
                onClick={() => setConflict(null)}
                disabled={working}
              >
                Cancel
              </button>
              <button
                className="primary"
                type="button"
                onClick={() => void confirmOverwrite()}
                disabled={working}
              >
                {working ? "Replacing…" : "Replace Files"}
              </button>
            </div>
          </section>
        </div>
      ) : null}

      {deleteEntry ? (
        <div className="content-modal-backdrop" role="presentation">
          <section
            className="content-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="content-delete-title"
          >
            <span className="content-modal-mark" aria-hidden="true">
              ×
            </span>
            <h2 id="content-delete-title">Move file to Recycle Bin?</h2>
            <p>
              <strong>{deleteEntry.name}</strong> will be removed from{" "}
              {projectTitle}. You can restore it from the Recycle Bin.
            </p>
            <div className="content-modal-actions">
              <button
                type="button"
                onClick={() => setDeleteEntry(null)}
                disabled={working}
              >
                Cancel
              </button>
              <button
                className="primary"
                type="button"
                onClick={() => void confirmDelete()}
                disabled={working}
              >
                {working ? "Moving…" : "Move to Recycle Bin"}
              </button>
            </div>
          </section>
        </div>
      ) : null}
    </>
  );
}

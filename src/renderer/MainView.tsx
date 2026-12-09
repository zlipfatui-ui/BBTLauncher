import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type Dispatch,
  type SetStateAction,
} from "react";
import type {
  ClosedProjectSummary,
  InstanceListResult,
  LauncherManifest,
  LauncherProject,
  LauncherSettings,
  LauncherUpdateState,
  SafeMinecraftProfile,
} from "../shared/types";
import type { LauncherApi } from "./launcherApi";
import { fallbackManifest } from "./launcherApi";
import { resolveRendererAssetUrl as asset } from "./assets";
import { Icon, PageHead } from "./Visuals";
import { Socials } from "./App";
import { SettingsView } from "./SettingsView";
import { ProjectContentDrawer } from "./ProjectContentDrawer";
import { ScreenshotGallery, useScreenshots } from "./ScreenshotGallery";
import { useProject } from "./useProject";
import { operationError } from "./operation-error";
import {
  BackgroundRow,
  ConfirmDialog,
  CreateInstanceDialog,
  InstanceCard,
  PlusIcon,
  SkyArt,
  instanceProject,
  loaderLabel,
  useInstanceBackgrounds,
} from "./Instances";

type Page =
  | "home"
  | "worlds"
  | "details"
  | "content"
  | "gallery"
  | "shop"
  | "settings"
  | "account";

const pageTitles: Record<Exclude<Page, "home">, string> = {
  worlds: "โลกทั้งหมด",
  details: "ข้อมูลโปรเจกต์",
  content: "คอนเทนต์และม็อด",
  gallery: "รูปที่ถ่ายไว้",
  shop: "ร้านค้า",
  settings: "ตั้งค่า Launcher",
  account: "บัญชีผู้เล่น",
};

// The six twinkles of design A; they pause with the rest of the sky.
const sparks = (
  [
    [39, 55, 16, 0],
    [44, 72, 10, -1.4],
    [6.8, 42, 12, -2.6],
    [23.4, 46.5, 20, -3.3],
    [54.7, 95, 14, -0.7],
    [11.7, 29, 9, -4.1],
  ] as const
).map(
  ([left, top, size, delay]): CSSProperties => ({
    left: `${left}%`,
    top: `${top}%`,
    width: size,
    height: size,
    animationDelay: `${delay}s`,
  }),
);

const sainamCopy =
  "ใบไม้ที่ร่วงโรย แสงแดดอันอบอุ่น และค่ายฤดูใบไม้ร่วงที่ไม่มีใคร…กลับออกมาเหมือนเดิม";
const sainamTitle = asset("/assets/launcher/sainam-title.png");
const order = (i: number) => ({ "--i": i }) as CSSProperties;

function artFor(project: LauncherProject) {
  return asset(
    project.id === "sainam"
      ? "/assets/launcher/sainam-forest.png"
      : (project.artwork.gallery[0] ?? project.artwork.cover),
  );
}
function copyFor(project: LauncherProject) {
  return (
    project.description ?? (project.id === "sainam" ? sainamCopy : project.tagline)
  );
}

export function MainView({
  api,
  active,
  profile,
  settings,
  setSettings,
  manifest,
  onLogout,
  onSwitchAccount,
}: {
  api: LauncherApi;
  active: boolean;
  profile: SafeMinecraftProfile | null;
  settings: LauncherSettings;
  setSettings: Dispatch<SetStateAction<LauncherSettings>>;
  manifest: LauncherManifest;
  onLogout(): Promise<void>;
  onSwitchAccount(): void;
}) {
  // The player's own instances, plus Featured projects the dashboard closed that are still on disk.
  const [instanceList, setInstanceList] = useState<InstanceListResult>({ instances: [], closed: [] }),
    [instancesRevision, setInstancesRevision] = useState(0),
    [creating, setCreating] = useState(false),
    [removing, setRemoving] = useState<{ id: string; name: string; closed: boolean } | null>(null);
  const { instances, closed } = instanceList;
  // Projects come from the manifest (dashboard-managed); SaiNam keeps its bespoke artwork.
  const playable = manifest.projects.filter((item) => item.visibility !== "locked");
  const savedProject = playable.find((item) => item.id === settings.selectedProject);
  // Without a playable saved choice: the first playable project, else the first instance.
  const selectedInstance =
    instances.find((item) => item.id === settings.selectedProject) ??
    (savedProject || playable.length > 0 ? undefined : instances[0]);
  const project = selectedInstance
    ? instanceProject(selectedInstance)
    : (savedProject ?? playable[0] ?? fallbackManifest.projects.find((item) => item.id === "sainam")!);
  // Nothing open on the dashboard and no instance yet: home points to the worlds page instead of a closed project.
  const nothingToPlay = !selectedInstance && playable.length === 0;
  const backgrounds = useInstanceBackgrounds(api, instances);
  const instanceArt = selectedInstance ? backgrounds[selectedInstance.id] : undefined;
  const selectedId = project.id;
  const loaderName = selectedInstance ? loaderLabel[selectedInstance.minecraft.loader] : "Forge";
  const isSainam = project.id === "sainam";
  const seasonLabel = project.seasonLabel ?? (isSainam ? "Season Test" : "");
  const game = useProject(api, project, settings.appDirectory, manifest.generatedAt);
  const [page, setPage] = useState<Page>("home"),
    [leaving, setLeaving] = useState<Page | null>(null);
  const [update, setUpdate] = useState<LauncherUpdateState>({ status: "idle" }),
    [notice, setNotice] = useState(""),
    [loggingOut, setLoggingOut] = useState(false);
  const library = useScreenshots(
    api,
    project.id,
    settings.appDirectory,
    active,
    page === "gallery",
  );
  const busy = game.busy || game.launch.status !== "idle";
  const running = game.launch.status === "running";
  useEffect(() => {
    let live = true;
    void api.updater
      .getState()
      .then((state) => {
        if (live) setUpdate(state);
      })
      .catch(() => undefined);
    const off = api.updater.onState(setUpdate);
    return () => {
      live = false;
      off();
    };
  }, [api]);
  useEffect(() => {
    if (!active) {
      setPage("home");
      setLeaving(null);
    }
  }, [active]);
  const seenManifest = useRef(manifest.generatedAt);
  useEffect(() => {
    const previous = seenManifest.current;
    seenManifest.current = manifest.generatedAt;
    // The first real manifest replaces the built-in fallback; only later changes are news.
    if (previous !== manifest.generatedAt && previous !== fallbackManifest.generatedAt) {
      setNotice("มีอัปเดตใหม่จากเซิร์ฟเวอร์ โหลดข้อมูลล่าสุดแล้ว");
    }
  }, [manifest.generatedAt]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 5000);
    return () => clearTimeout(timer);
  }, [notice]);
  // Re-list when the folder or the dashboard changes: closed projects depend on the latest manifest.
  useEffect(() => {
    let live = true;
    api.instances
      .list()
      .then((next) => {
        if (live) setInstanceList(next);
      })
      .catch((error) => {
        if (live) setNotice(operationError(error, "โหลด Instance ไม่สำเร็จ"));
      });
    return () => {
      live = false;
    };
  }, [api, settings.appDirectory, manifest.generatedAt, instancesRevision]);
  const reloadInstances = () => setInstancesRevision((current) => current + 1);
  // The page being left stays mounted for its fade-out, so a switch reads as one cross-fade.
  useEffect(() => {
    if (!leaving) return;
    const timer = setTimeout(() => setLeaving(null), 240);
    return () => clearTimeout(timer);
  }, [leaving]);
  function go(next: Page) {
    if (next === page) return;
    setLeaving(page === "home" ? null : page);
    setPage(next);
  }
  useEffect(() => {
    if (page === "home") return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if ((event.target as Element | null)?.closest?.('[role="dialog"]')) return;
      event.preventDefault();
      setLeaving(page);
      setPage("home");
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [page]);
  async function updateAction() {
    try {
      await api.updater.quitAndInstall();
    } catch (error) {
      setNotice(operationError(error));
    }
  }
  async function logout() {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await onLogout();
    } catch (error) {
      setNotice(operationError(error));
    } finally {
      setLoggingOut(false);
    }
  }
  function choose(projectId: string) {
    if (projectId === selectedId || busy) return;
    setSettings((current) => ({ ...current, selectedProject: projectId }));
    void api.settings
      .save({ selectedProject: projectId })
      .catch((error) => setNotice(operationError(error)));
  }
  function selectProject(projectId: string) {
    choose(projectId);
    go("home");
  }
  async function keepProject(item: ClosedProjectSummary) {
    try {
      const kept = await api.instances.keep(item.projectId);
      setInstanceList((current) => ({
        instances: [kept, ...current.instances],
        closed: current.closed.filter((entry) => entry.projectId !== item.projectId),
      }));
      choose(kept.id);
      setNotice(`เก็บ ${item.title} ไว้เล่นต่อแล้ว อยู่ในของฉัน`);
    } catch (error) {
      setNotice(operationError(error, "เก็บไว้เล่นต่อไม่สำเร็จ"));
    }
    reloadInstances();
  }
  async function removeTarget(target: { id: string; name: string }) {
    setRemoving(null);
    try {
      await api.instances.remove(target.id);
      setNotice(`ย้าย ${target.name} ไปถังขยะแล้ว`);
    } catch (error) {
      setNotice(operationError(error, "ลบไม่สำเร็จ"));
    }
    reloadInstances();
  }
  const updateVisible = ["available", "downloading", "downloaded"].includes(
    update.status,
  );
  const art = artFor(project);
  const copy = copyFor(project);
  const away = page !== "home";
  const rail = (target: Page, icon: string, label: string, tip: string) => (
    <button
      key={target}
      className="a-nav"
      aria-label={label}
      data-tip={tip}
      aria-current={page === target ? "page" : undefined}
      onClick={() => go(target)}
    >
      <Icon name={icon} />
    </button>
  );

  function renderPage(name: Exclude<Page, "home">) {
    switch (name) {
      case "worlds":
        return (
          <>
            <PageHead eyebrow="เลือกโปรเจกต์" title="โลกทั้งหมด">
              <button className="a-white i-create-btn" onClick={() => setCreating(true)}>
                <PlusIcon />
                สร้าง Instance
              </button>
            </PageHead>
            <div className="i-worlds">
            {manifest.projects.length > 0 && (
            <>
            <p className="a-eyebrow i-section a-rise" style={order(1)}>
              <Icon name="a-sparkle" />
              Featured
            </p>
            <div className="a-worlds">
              {manifest.projects.map((item, i) => {
                if (item.visibility === "locked") {
                  const message = item.lockedMessage ?? "ยังไม่เปิดให้เล่น";
                  return (
                    <button
                      key={item.id}
                      className="a-world is-locked a-rise"
                      style={order(i + 1)}
                      disabled
                      aria-label={`${item.title} — ${message}`}
                    >
                      <span className="a-stars" aria-hidden="true" />
                      <span className="a-world-glow" aria-hidden="true" />
                      <svg
                        className="a-world-hills"
                        aria-hidden="true"
                        viewBox="0 0 600 220"
                        preserveAspectRatio="none"
                      >
                        <path
                          d="M0 130 L70 92 L126 120 L218 44 L280 96 L328 70 L424 140 L482 106 L600 164 V220 H0 Z"
                          fill="#08080a"
                        />
                        <path
                          d="M0 130 L70 92 L126 120 L218 44 L280 96 L328 70 L424 140 L482 106 L600 164"
                          stroke="rgba(255,255,255,.32)"
                          vectorEffect="non-scaling-stroke"
                        />
                        <path
                          d="M0 172 L90 138 L170 176 L280 114 L370 170 L440 140 L600 200 V220 H0 Z"
                          fill="#000"
                        />
                        <path
                          d="M0 172 L90 138 L170 176 L280 114 L370 170 L440 140 L600 200"
                          stroke="rgba(255,255,255,.6)"
                          vectorEffect="non-scaling-stroke"
                        />
                      </svg>
                      <svg className="a-spark a-world-spark" aria-hidden="true" viewBox="0 0 24 24">
                        <use href="#a-sparkle" />
                      </svg>
                      <span className="a-world-badge a-glass">
                        <Icon name="lock" />
                        {message}
                      </span>
                      <span className="a-world-name">{item.title.toUpperCase()}</span>
                    </button>
                  );
                }
                const selected = item.id === project.id;
                const label =
                  item.seasonLabel ?? (item.id === "sainam" ? "Season Test" : "");
                return (
                  <button
                    key={item.id}
                    className={`a-world a-rise${selected ? " is-selected" : ""}`}
                    style={order(i + 1)}
                    aria-label={`${item.title} ${label}`.trim()}
                    aria-pressed={selected}
                    disabled={!selected && busy}
                    onClick={() => selectProject(item.id)}
                  >
                    <img className="a-world-art" src={artFor(item)} alt="" draggable={false} />
                    <span className="a-world-shade" aria-hidden="true" />
                    {label && (
                      <span className="a-world-badge a-glass">
                        <Icon name="a-sparkle" />
                        {label}
                      </span>
                    )}
                    <span className="a-world-check" aria-hidden="true">
                      <Icon name="check" />
                    </span>
                    <span className="a-world-copy">
                      {item.id === "sainam" ? (
                        <img className="a-world-title" src={sainamTitle} alt="" draggable={false} />
                      ) : (
                        <span className="a-world-text">{item.title}</span>
                      )}
                      {copyFor(item) && (
                        <span className="a-world-tagline">{copyFor(item)}</span>
                      )}
                      <span className="a-world-chips">
                        <span className="a-chip a-glass">Minecraft {item.minecraft.version}</span>
                        <span className="a-chip a-glass">Forge {item.minecraft.loaderVersion}</span>
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
            </>
            )}
            <p className="a-eyebrow i-section a-rise" style={order(3)}>
              ของฉัน · {instances.length}
            </p>
            <div className="i-mine">
              {instances.map((item, i) => (
                <InstanceCard
                  key={item.id}
                  name={item.name}
                  minecraft={item.minecraft}
                  art={backgrounds[item.id]}
                  index={i + 4}
                  selected={item.id === project.id}
                  disabled={busy}
                  onSelect={() => selectProject(item.id)}
                  onDelete={() => setRemoving({ id: item.id, name: item.name, closed: false })}
                />
              ))}
              {closed.map((item, i) => (
                <InstanceCard
                  key={item.projectId}
                  name={item.title}
                  minecraft={item.minecraft}
                  index={instances.length + i + 4}
                  closed
                  disabled={busy}
                  onKeep={() => void keepProject(item)}
                  onDelete={() => setRemoving({ id: item.projectId, name: item.title, closed: true })}
                />
              ))}
            </div>
            {instances.length + closed.length === 0 && (
              <p className="a-list-state">ยังไม่มี Instance · กด “สร้าง Instance” เพื่อเริ่มโลกของคุณเอง</p>
            )}
            </div>
            {removing && (
              <ConfirmDialog
                eyebrow={removing.closed ? "ลบโปรเจกต์ที่ปิดแล้ว" : "ลบ Instance"}
                title={`ลบ ${removing.name}?`}
                body={`ม็อด โลกเซฟ และรูปทั้งหมดใน${removing.closed ? "โปรเจกต์นี้" : " instance นี้"}จะย้ายไปถังขยะ กู้คืนได้จากถังขยะของ Windows`}
                confirmLabel={removing.closed ? "ลบโปรเจกต์" : "ลบ Instance"}
                onCancel={() => setRemoving(null)}
                onConfirm={() => void removeTarget(removing)}
              />
            )}
            {creating && (
              <CreateInstanceDialog
                api={api}
                onClose={() => setCreating(false)}
                onCreated={(instance) => {
                  setCreating(false);
                  setInstanceList((current) => ({ ...current, instances: [instance, ...current.instances] }));
                  selectProject(instance.id);
                  setNotice(`สร้าง ${instance.name} แล้ว · เพิ่มม็อดได้ที่ปุ่มโฟลเดอร์`);
                  reloadInstances();
                }}
              />
            )}
          </>
        );
      case "details":
        return (
          <aside className="a-info a-glass-dark" aria-labelledby="a-info-title">
            <div className="a-info-head">
              <h1 id="a-info-title">
                <Icon name="a-sparkle" />
                ข้อมูลโปรเจกต์
              </h1>
              <button
                className="a-round a-glass a-btn"
                aria-label="ปิดข้อมูลโปรเจกต์"
                onClick={() => go("home")}
              >
                <Icon name="close" />
              </button>
            </div>
            {isSainam ? (
              <img className="a-info-title" src={sainamTitle} alt="SAINAM สาย-น้ำ" draggable={false} />
            ) : (
              <p className="a-info-name">{project.title}</p>
            )}
            {copy && <p className="a-info-copy">{copy}</p>}
            <dl className="a-info-rows">
              {[
                ["ซีซัน", seasonLabel || "—"],
                ["Minecraft", project.minecraft.version],
                [loaderName, project.minecraft.loaderVersion],
                ["Java", selectedInstance ? "อัตโนมัติ" : String(project.minecraft.javaMajor)],
              ].map(([name, value]) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
              {selectedInstance && (
                <BackgroundRow
                  api={api}
                  instance={selectedInstance}
                  onSaved={(next) =>
                    setInstanceList((current) => ({
                      ...current,
                      instances: current.instances.map((item) => (item.id === next.id ? next : item)),
                    }))
                  }
                  onError={setNotice}
                />
              )}
            </dl>
            <span className="a-flex" />
            <Socials api={api} className="a-socials" />
            <button className="a-white a-info-back" onClick={() => go("home")}>
              กลับไปเตรียมเข้าเกม
              <Icon name="arrow" />
            </button>
          </aside>
        );
      case "content":
        return (
          <ProjectContentDrawer
            api={api}
            projectId={project.id}
            projectTitle={project.title}
            projectSeason={seasonLabel}
            projectMonogram={project.title.slice(0, 2).toUpperCase()}
            open={page === "content"}
            layout="overlay"
            refreshKey={game.revision}
            browse={selectedInstance?.minecraft}
            onOpenChange={(open) => {
              if (!open) go("home");
            }}
            onLayoutChange={() => undefined}
          />
        );
      case "gallery":
        return (
          <ScreenshotGallery
            api={api}
            projectId={project.id}
            path={settings.appDirectory}
            library={library}
            open={page === "gallery"}
            onClose={() => go("home")}
          />
        );
      case "shop":
        return (
          <div className="a-shop">
            <span className="a-shop-icon a-glass a-rise">
              <Icon name="a-bag" />
            </span>
            <p className="a-eyebrow a-rise" style={order(1)}>
              <Icon name="a-sparkle" />
              เร็ว ๆ นี้
            </p>
            <h1 className="a-rise" style={order(2)}>
              ร้านค้า
            </h1>
            <p className="a-shop-copy a-rise" style={order(3)}>
              ไว้เจอกันที่ร้าน
            </p>
          </div>
        );
      case "settings":
        return (
          <SettingsView
            api={api}
            settings={settings}
            onSaved={setSettings}
            open={page === "settings"}
            projectId={project.id}
          />
        );
      case "account":
        return (
          <div className="a-account">
            <section className="a-account-card a-glass-dark a-rise" aria-labelledby="a-account-name">
              <span className="a-account-glow" aria-hidden="true" />
              <span className="a-stars a-stars-top" aria-hidden="true" />
              <p className="a-eyebrow">
                <Icon name="a-sparkle" />
                บัญชีผู้เล่น
              </p>
              <span className="a-account-skin">
                <span>{profile?.avatarInitial ?? "?"}</span>
                {profile && (
                  <img
                    src={`https://mc-heads.net/avatar/${profile.id}/96`}
                    alt={profile.name}
                    draggable={false}
                    onError={(event) => (event.currentTarget.style.display = "none")}
                  />
                )}
              </span>
              <h1 id="a-account-name">{profile?.name ?? "ยังไม่ได้เข้าสู่ระบบ"}</h1>
              <p className="a-account-kind">
                <Icon name="microsoft" />
                บัญชี Microsoft · Minecraft Java Edition
              </p>
              <input
                className="a-account-uuid"
                aria-label="Minecraft UUID"
                readOnly
                value={profile?.id ?? ""}
              />
              <span className="a-account-rule" aria-hidden="true" />
              <div className="a-account-actions">
                <button className="a-glass a-btn" disabled={busy} onClick={onSwitchAccount}>
                  เข้าสู่ระบบด้วยบัญชีอื่น
                </button>
                <button
                  className="a-glass a-btn"
                  disabled={loggingOut || busy}
                  onClick={() => void logout()}
                >
                  <Icon name="arrow" />
                  {loggingOut ? "กำลังออกจากระบบ…" : "ออกจากระบบ"}
                </button>
              </div>
              {busy && (
                <p className="a-account-help">ปิดเกมและรอให้งานไฟล์เสร็จก่อนออกจากระบบ</p>
              )}
            </section>
          </div>
        );
    }
  }

  const pages = Array.from(new Set([leaving, page])).filter(
    (name): name is Exclude<Page, "home"> => !!name && name !== "home",
  );
  return (
    <div className="a-view" data-page={page}>
      <div className="a-bg" aria-hidden="true">
        {selectedInstance && !instanceArt ? (
          <SkyArt className="a-art" />
        ) : (
          <img className="a-art" src={instanceArt ?? art} alt="" draggable={false} />
        )}
        <div className="a-veil" />
        <div className="a-stars a-stars-home" />
        <div className="a-sparks">
          {sparks.map((style, i) => (
            <svg key={i} className="a-spark" style={style} viewBox="0 0 24 24">
              <use href="#a-sparkle" />
            </svg>
          ))}
        </div>
        <div className="a-page-bg">
          {(!selectedInstance || instanceArt) && <img className="a-art-blur" src={instanceArt ?? art} alt="" draggable={false} />}
          <div className="a-veil-page" />
          <div className="a-stars a-stars-page" />
        </div>
        <div className="a-veil-info" />
      </div>
      <nav className="a-rail a-glass" aria-label="เมนูหลัก">
        {rail("home", "a-home", "หน้าหลัก", "หน้าหลัก")}
        {rail("worlds", "a-globe", "โลกทั้งหมด", "โลกทั้งหมด")}
        {rail("content", "a-cube", "จัดการคอนเทนต์", "คอนเทนต์และม็อด")}
        {rail(
          "gallery",
          "a-image",
          `เปิดแกลเลอรีรูป ${project.title.toUpperCase()}`,
          "รูปที่ถ่ายไว้",
        )}
        {rail("shop", "a-bag", "ร้านค้า เร็ว ๆ นี้", "ร้านค้า · เร็ว ๆ นี้")}
        <span className="a-rail-space" />
        {rail("settings", "a-gear", "ตั้งค่า Launcher", "ตั้งค่า")}
        <span className="a-rail-rule" aria-hidden="true" />
        <button
          className="a-nav a-nav-avatar"
          aria-label="บัญชีผู้เล่น"
          data-tip={profile?.name ?? "บัญชีผู้เล่น"}
          aria-current={page === "account" ? "page" : undefined}
          onClick={() => go("account")}
        >
          <span className="a-avatar">
            <span>{profile?.avatarInitial ?? "?"}</span>
            {profile && (
              <img
                src={`https://mc-heads.net/avatar/${profile.id}/64`}
                alt=""
                draggable={false}
                onError={(event) => (event.currentTarget.style.display = "none")}
              />
            )}
          </span>
        </button>
      </nav>
      {nothingToPlay && (
        <section className={`a-hero${away ? " is-away" : ""}`} aria-label="ยังไม่มีโลกให้เล่น" inert={away}>
          <h1 className="a-title a-in" style={order(1)}>
            ยังไม่มีโลกให้เล่น
          </h1>
          <p className="a-tagline a-in" style={order(2)}>
            สร้าง Instance ของคุณเอง หรือเก็บโลกที่ปิดไปแล้วไว้เล่นต่อ
          </p>
          <div className="a-chips">
            <button className="a-chip a-glass a-btn a-in" style={order(3)} onClick={() => go("worlds")}>
              <Icon name="a-globe" />
              เลือกโลก
            </button>
          </div>
        </section>
      )}
      <section
        className={`a-hero${away ? " is-away" : ""}`}
        aria-label={project.title}
        inert={away}
        hidden={nothingToPlay}
      >
        {seasonLabel && (
          <p className="a-season a-in" style={order(0)}>
            <Icon name="a-sparkle" />
            {seasonLabel}
          </p>
        )}
        {isSainam ? (
          <img
            className="a-title-img a-in"
            style={order(1)}
            src={sainamTitle}
            alt="SAINAM สาย-น้ำ"
            draggable={false}
          />
        ) : (
          <h1 className="a-title a-in" style={order(1)}>
            {project.title}
          </h1>
        )}
        {copy && (
          <p className="a-tagline a-in" style={order(2)}>
            {copy}
          </p>
        )}
        <div className="a-chips">
          <span className="a-chip a-glass a-in" style={order(3)}>
            Minecraft {project.minecraft.version}
          </span>
          <span className="a-chip a-glass a-in" style={order(4)}>
            {loaderName} {project.minecraft.loaderVersion}
          </span>
          <button
            className="a-chip a-glass a-btn a-in"
            style={order(5)}
            onClick={() => go("details")}
          >
            <Icon name="a-info" />
            รู้จักโลกใบนี้
          </button>
        </div>
      </section>
      <div className={`a-corner${away ? " is-away" : ""}`} inert={away}>
        {updateVisible && (
          <button
            className="a-update a-glass-dark"
            onClick={() => void updateAction()}
            disabled={update.status !== "downloaded" || busy}
            title={busy ? "ปิดเกมและรอให้งานไฟล์เสร็จก่อนอัปเดต" : undefined}
          >
            <span className="a-update-text">
              {update.status === "downloaded"
                ? busy
                  ? "รอให้เกมและงานไฟล์เสร็จ"
                  : "อัปเดต Launcher พร้อมแล้ว"
                : `กำลังดาวน์โหลดอัปเดต · ${Math.round(update.percent ?? 0)}%`}
            </span>
            {update.status === "downloaded" && (
              <span className="a-update-action">Restart to update</span>
            )}
          </button>
        )}
        <div className={`a-dock a-glass-dark${running ? " is-running" : ""}`} hidden={nothingToPlay}>
          <div className="a-dock-status">
            <span className="a-dock-title" role="status">
              <span className="a-dot" aria-hidden="true" />
              {game.status}
            </span>
            <span className="a-dock-sub">
              {game.state?.state === "ready"
                ? "ไฟล์ทุกไฟล์เป็นเวอร์ชันล่าสุด"
                : game.state?.state === "install"
                  ? "ดาวน์โหลดไฟล์เพื่อเริ่มเล่น"
                  : "ตรวจสอบและเตรียมไฟล์เกม"}
            </span>
            {game.progress && (
              <div
                className={`a-progress${game.progress.percent === undefined ? " is-indeterminate" : ""}`}
                role="progressbar"
                aria-label="ความคืบหน้าการเตรียมเกม"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={
                  game.progress.percent === undefined ? undefined : Math.round(game.progress.percent)
                }
              >
                <i
                  style={
                    game.progress.percent === undefined
                      ? undefined
                      : {
                          transform: `scaleX(${Math.max(0, Math.min(100, game.progress.percent)) / 100})`,
                        }
                  }
                />
              </div>
            )}
            {game.error && (
              <p className="a-dock-error" role="alert">
                {game.error}
              </p>
            )}
          </div>
          <button
            className="a-dock-folder a-glass a-btn"
            aria-label="จัดการม็อดและคอนเทนต์"
            title="คอนเทนต์และม็อด"
            onClick={() => go("content")}
          >
            <Icon name="a-folder" />
          </button>
          <button
            className={`a-play${running ? " is-stop" : ""}`}
            onClick={() => void game.act()}
            disabled={game.disabled}
          >
            <Icon name={running ? "a-stop" : "play"} />
            <span>{game.label}</span>
          </button>
        </div>
      </div>
      <div className="a-pages">
        {pages.map((name) => (
          <section
            key={name}
            className={`a-page a-page-${name}${name !== page ? " is-leaving" : ""}`}
            aria-label={pageTitles[name]}
            inert={name !== page}
          >
            {renderPage(name)}
          </section>
        ))}
      </div>
      {notice && (
        <div className="a-toast a-glass-dark" role="status">
          {notice}
        </div>
      )}
    </div>
  );
}

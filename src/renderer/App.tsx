import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { LauncherSettings, SafeMinecraftProfile } from "../shared/types";
import {
  fallbackManifest,
  getLauncherApi,
  type LauncherApi,
} from "./launcherApi";
import { resolveRendererAssetUrl } from "./assets";
import { Icon, IconDefinitions, Starfield } from "./Visuals";
import { move, resetMotion, rise } from "./motion";
import { MainView } from "./MainView";
import { DevScenarios } from "./DevScenarios";
import { operationError } from "./operation-error";
import "./styles.css";

const MANIFEST_POLL_MS = 120_000;

type Route = "start" | "login" | "main";
export const initialSettings: LauncherSettings = {
  appDirectory: "",
  width: 1280,
  height: 720,
  fullscreen: false,
  memoryMb: 0,
  selectedProject: "sainam",
  starMotion: true,
};
export const socialLinks = [
  { name: "discord", label: "Discord", url: "https://discord.gg/V5KaAfDpzw" },
  {
    name: "tiktok",
    label: "TikTok",
    url: "https://www.tiktok.com/@beforebedtimeproject",
  },
  {
    name: "youtube",
    label: "YouTube",
    url: "https://www.youtube.com/@BeforeBedtimeProject",
  },
];
export function Socials({
  api,
  className = "social-links",
}: {
  api: LauncherApi;
  className?: string;
}) {
  return (
    <nav className={className} aria-label="โซเชียล BeforeBedtime">
      {socialLinks.map((link) => (
        <a
          key={link.name}
          href={link.url}
          onClick={(event) => {
            event.preventDefault();
            void api.shell.openExternal(link.url);
          }}
          aria-label={link.label}
        >
          <Icon name={link.name} />
          <span>{link.label}</span>
        </a>
      ))}
    </nav>
  );
}

async function prepareArtwork() {
  await Promise.all([
    document.fonts?.load('700 80px "Barlow Condensed"'),
    document.fonts?.load('400 28px "Inter Tight"'),
    document.fonts?.load("400 14px Plex"),
    document.fonts?.load("500 14px Plex"),
    document.fonts?.ready,
  ]);
  const image = new Image();
  image.src = resolveRendererAssetUrl("/assets/launcher/sainam-forest.png");
  if (image.decode) await image.decode();
}
const logo = resolveRendererAssetUrl("/assets/launcher/bbt-logo.png");

export function App({ api = getLauncherApi() }: { api?: LauncherApi }) {
  const [route, setRoute] = useState<Route>("start");
  const [profile, setProfile] = useState<SafeMinecraftProfile | null>(null);
  const [settings, setSettings] = useState(initialSettings);
  const [manifest, setManifest] = useState(fallbackManifest);
  const [waiting, setWaiting] = useState(false);
  const [bootError, setBootError] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [loggingIn, setLoggingIn] = useState(false);
  const [loginError, setLoginError] = useState("");
  const [maximized, setMaximized] = useState(false);
  const [backgroundPaused, setBackgroundPaused] = useState(document.hidden);
  const authRevision = useRef(0),
    navigationRevision = useRef(0);
  const sessionProfile = useRef<SafeMinecraftProfile | null>(null);
  const start = useRef<HTMLElement>(null),
    login = useRef<HTMLElement>(null),
    main = useRef<HTMLDivElement>(null),
    entry = useRef<HTMLElement>(null),
    footer = useRef<HTMLElement>(null);
  const previousRoute = useRef<Route | null>(null),
    motionRevision = useRef(0);
  const artwork = useMemo(
    () =>
      prepareArtwork().then(
        () => true,
        () => false,
      ),
    [],
  );
  const restored = useMemo(() => api.auth.getState().catch(() => null), [api]);
  const settingsLoaded = useMemo(() => api.settings.load(), [api]);

  useEffect(() => {
    let active = true;
    const authAtStart = authRevision.current;
    void restored.then((result) => {
      if (active && authRevision.current === authAtStart && result?.ok) {
        sessionProfile.current = result.value.profile;
        setProfile(result.value.profile);
      }
    });
    void settingsLoaded
      .then((next) => {
        if (active)
          setSettings({
            ...next,
            selectedProject: next.selectedProject || "sainam",
            starMotion: next.starMotion ?? true,
          });
      })
      .catch((error) => {
        if (active) setBootError(operationError(error, "อ่านการตั้งค่าไม่ได้"));
      });
    void api.manifest
      .refresh()
      .then((next) => {
        if (active) setManifest(next);
      })
      .catch(() => undefined);
    // Read physical memory once at startup; the settings drawer reads it again when opened.
    void api.system?.getMemoryInfo();
    const visibility = () => setBackgroundPaused(document.hidden);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      active = false;
      authRevision.current++;
      navigationRevision.current++;
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [api, restored, settingsLoaded]);
  // Pick up dashboard publishes without a restart: poll every 2 minutes while visible and
  // re-check when the window regains focus. The server answers 304 while nothing changed.
  useEffect(() => {
    let live = true;
    let lastCheck = 0;
    const check = () => {
      if (document.hidden || Date.now() - lastCheck < 15_000) return;
      lastCheck = Date.now();
      void api.manifest
        .refresh()
        .then((next) => {
          if (live) setManifest((current) => (current.generatedAt === next.generatedAt ? current : next));
        })
        .catch(() => undefined);
    };
    const timer = window.setInterval(check, MANIFEST_POLL_MS);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      live = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [api]);

  useLayoutEffect(() => {
    const refs = {
      start: start.current!,
      login: login.current!,
      main: main.current!,
    };
    const prev = previousRoute.current,
      next = refs[route],
      rev = ++motionRevision.current;
    if (prev === route) return;
    const old = prev ? refs[prev] : null;
    const from = old
      ?.querySelector<HTMLElement>(".entry-wordmark")
      ?.getBoundingClientRect();
    previousRoute.current = route;
    document.title = `BeforeBedtime — ${route === "start" ? "Click to start" : route === "login" ? "Login Microsoft" : "Launcher"}`;
    if (!prev) {
      for (const key of ["start", "login", "main"] as Route[])
        refs[key].hidden = key !== route;
      return;
    }
    const brand = next.querySelector<HTMLElement>(".entry-wordmark");
    const nextWasHidden = next.hidden;
    const selector =
      ".a-start-tagline,.start-button,.start-switch-account,.login-content,.entry-back";
    // The falling stars sit under the opaque main artwork: stop them there so they cost nothing.
    const sky = document.getElementById("entry-stars");
    if (sky) sky.hidden = false;
    next.hidden = false;
    next
      .querySelectorAll<HTMLElement>(".entry-wordmark")
      .forEach((el) => (el.style.visibility = ""));
    const finish = (work: Promise<unknown>[]) =>
      void Promise.all(work).then(() => {
        if (motionRevision.current !== rev) return;
        for (const key of ["start", "login", "main"] as Route[])
          if (key !== route) refs[key].hidden = true;
        if (sky) sky.hidden = route === "main";
      });
    if (route === "main") {
      void move(entry.current!, { opacity: 0 }, 220);
      void move(footer.current!, { opacity: 0 }, 220);
      // Glass loses its blur inside a fading parent, so each piece animates on its own.
      resetMotion(next);
      const pieces = [".a-rail", ".a-hero .a-in", ".a-corner > *"].flatMap((part) =>
        Array.from(next.querySelectorAll<HTMLElement>(part)),
      );
      finish(
        nextWasHidden
          ? [
              rise(next.querySelector(".a-bg"), { opacity: 0 }, 560, 0),
              ...pieces.map((piece, i) =>
                rise(
                  piece,
                  {
                    opacity: 0,
                    transform: i ? "translateY(14px)" : "translateX(-16px)",
                  },
                  640,
                  140 + i * 45,
                ),
              ),
            ]
          : [],
      );
    } else if (prev === "main") {
      next.querySelectorAll<HTMLElement>(selector).forEach(resetMotion);
      if (brand) resetMotion(brand);
      void move(refs.main, { opacity: 0 }, 220);
      void move(entry.current!, { opacity: 1 }, 320);
      void move(footer.current!, { opacity: 1 }, 320);
      finish([
        move(next, { opacity: 1, transform: "none" }, 480, {
          opacity: 0,
          transform: "translateY(12px)",
        }),
      ]);
    } else {
      // The incoming wordmark starts at the previous brand's currently painted bounds.
      refs.start.querySelector<HTMLElement>(
        ".entry-wordmark",
      )!.style.visibility = "";
      refs.login.querySelector<HTMLElement>(
        ".entry-wordmark",
      )!.style.visibility = "";
      resetMotion(next);
      resetMotion(brand!);
      const to = brand!.getBoundingClientRect();
      const oldBrand = old!.querySelector<HTMLElement>(".entry-wordmark")!;
      oldBrand.style.visibility = "hidden";
      brand!.style.transformOrigin = "0 0";
      const jobs: Promise<unknown>[] = [];
      if (from && to.width && to.height)
        jobs.push(
          move(brand!, { transform: "none", opacity: 1 }, 680, {
            opacity: 1,
            transform: `translate(${from.left - to.left}px,${from.top - to.top}px) scale(${from.width / to.width},${from.height / to.height})`,
          }),
        );
      old!.querySelectorAll<HTMLElement>(selector).forEach((el) => {
        jobs.push(
          move(el, { opacity: 0, transform: "translateY(-12px)" }, 200),
        );
      });
      next.querySelectorAll<HTMLElement>(selector).forEach((el, i) => {
        jobs.push(
          move(
            el,
            { opacity: 1, transform: "none" },
            480,
            nextWasHidden
              ? { opacity: 0, transform: "translateY(12px)" }
              : undefined,
            nextWasHidden ? 100 + i * 35 : 0,
          ),
        );
      });
      finish(jobs);
    }
  }, [route]);

  async function navigate(next: Route) {
    const id = ++navigationRevision.current;
    if (next !== "start") {
      setWaiting(true);
      setBootError("");
      try {
        if (next === "main") await settingsLoaded;
        if (!(await artwork))
          throw new Error(
            "โหลดภาพหรือฟอนต์ไม่สำเร็จ ลองเปิด Launcher อีกครั้ง",
          );
      } catch (error) {
        if (navigationRevision.current === id) {
          setBootError(
            operationError(error, "เตรียม Launcher ไม่สำเร็จ กรุณาลองเปิดใหม่"),
          );
          setWaiting(false);
        }
        return;
      }
    }
    if (navigationRevision.current !== id) return;
    setWaiting(false);
    setRoute(next);
  }
  async function begin() {
    if (waiting) return;
    setWaiting(true);
    await restored;
    setWaiting(false);
    void navigate(sessionProfile.current ? "main" : "login");
  }
  async function cancelLogin(goBack = false) {
    authRevision.current++;
    navigationRevision.current++;
    setWaiting(false);
    setLoggingIn(false);
    setLoginError("");
    if (goBack) setRoute("start");
    const result = await api.auth.cancelLogin();
    if (!result.ok && !goBack) setLoginError(result.error.message);
  }
  async function signIn() {
    if (!accepted || loggingIn) return;
    const id = ++authRevision.current;
    setLoggingIn(true);
    setLoginError("");
    try {
      const result = await api.auth.loginMicrosoft();
      if (authRevision.current !== id) return;
      if (!result.ok) {
        if (result.error.code !== "AUTH_CANCELLED")
          setLoginError(result.error.message);
        return;
      }
      sessionProfile.current = result.value;
      setProfile(result.value);
      await navigate("main");
    } catch (error) {
      if (authRevision.current === id) setLoginError(operationError(error));
    } finally {
      if (authRevision.current === id) setLoggingIn(false);
    }
  }
  async function logout() {
    authRevision.current++;
    navigationRevision.current++;
    const result = await api.auth.logout();
    if (!result.ok) throw new Error(result.error.message);
    sessionProfile.current = null;
    setProfile(null);
    setAccepted(false);
    setLoginError("");
    setRoute("login");
  }
  async function toggleStars() {
    const next = !settings.starMotion;
    setSettings((current) => ({ ...current, starMotion: next }));
    try {
      await api.settings.save({ starMotion: next });
    } catch (error) {
      setBootError(operationError(error));
    }
  }
  return (
    <div
      className={`entry-page ${!settings.starMotion || backgroundPaused ? "entry-background-paused" : ""}`}
      data-entry-route={route}
      onDragStart={(event) => {
        if (
          !(event.target instanceof HTMLElement) ||
          !event.target.closest('input,textarea,[contenteditable="true"]')
        )
          event.preventDefault();
      }}
    >
      <IconDefinitions />
      <div className="entry-shell">
        <Starfield />
        <header className="titlebar a-titlebar">
          <span className="a-tb-brand" aria-hidden={route !== "main"}>
            <img src={logo} alt="" draggable={false} />
            <span>BeforeBedtime Launcher</span>
          </span>
          <span className="a-tb-space" />
          <div className="window-controls a-caps" aria-label="Window controls">
            <button
              className="a-cap a-cap-star"
              aria-label="ดาวเคลื่อนไหว"
              aria-pressed={settings.starMotion}
              title={settings.starMotion ? "หยุดดาว" : "เปิดดาว"}
              onClick={() => void toggleStars()}
            >
              <Icon name="a-sparkle" />
            </button>
            <button
              className="a-cap"
              aria-label="Minimize"
              onClick={() => void api.window?.minimize()}
            >
              <Icon name="a-cap-min" />
            </button>
            <button
              className="a-cap"
              aria-label={maximized ? "Restore" : "Maximize"}
              onClick={() =>
                void api.window?.toggleMaximize().then(setMaximized)
              }
            >
              <Icon name={maximized ? "a-cap-restore" : "a-cap-max"} />
            </button>
            <button
              className="a-cap a-capx"
              aria-label="Close"
              onClick={() => void api.window?.close()}
            >
              <Icon name="a-cap-close" />
            </button>
          </div>
        </header>
        <main
          className="entry-main"
          ref={entry}
          inert={route === "main"}
          aria-hidden={route === "main"}
        >
          <section
            className="entry-screen welcome-screen"
            ref={start}
            inert={route !== "start"}
            aria-hidden={route !== "start"}
          >
            <div className="welcome-content">
              <div className="entry-wordmark">
                <h1>
                  <img
                    className="entry-logo"
                    src={logo}
                    alt="BEFOREBEDTIME"
                    width={1005}
                    height={532}
                  />
                </h1>
              </div>
              <p className="a-start-tagline">อีกหนึ่งเรื่องราว ก่อนถึงเวลาเข้านอน</p>
              <button
                className="start-button"
                onClick={() => void begin()}
                disabled={waiting}
              >
                <span>{waiting ? "กำลังเตรียม…" : "Click to start"}</span>
              </button>
            </div>
            {profile && (
              <button
                className="start-switch-account"
                onClick={() => void navigate("login")}
              >
                <Icon name="microsoft" />
                เข้าสู่ระบบด้วยบัญชีอื่น
              </button>
            )}
          </section>
          <section
            className="entry-screen login-screen"
            ref={login}
            inert={route !== "login"}
            aria-hidden={route !== "login"}
          >
            <button
              className="entry-back"
              onClick={() => void cancelLogin(true)}
            >
              <Icon name="arrow" />
              กลับหน้าเริ่มต้น
            </button>
            <div className="login-layout">
              <div className="login-brand">
                <div className="entry-wordmark">
                  <img
                    className="entry-logo"
                    src={logo}
                    alt="BEFOREBEDTIME"
                    width={1005}
                    height={532}
                  />
                </div>
              </div>
              <div className="login-content a-glass-dark">
                <p className="a-login-eyebrow">
                  <Icon name="a-sparkle" />
                  โลกอีกใบ กำลังรออยู่ · แล้วเจอกันก่อนเข้านอน
                </p>
                <h1>เข้ามาเล่นด้วยกัน</h1>
                <p className="login-description">
                  เข้าสู่ระบบด้วยบัญชี Microsoft
                  <br />
                  ที่ใช้เล่น Minecraft Java Edition
                </p>
                <button
                  className={`microsoft-login ${loggingIn ? "is-busy" : ""}`}
                  disabled={!accepted || loggingIn || waiting}
                  onClick={() => void signIn()}
                >
                  <Icon name="microsoft" />
                  <span>
                    {loggingIn ? "กำลังเข้าสู่ระบบ…" : "Login with Microsoft"}
                  </span>
                  <Icon className="login-arrow" name="arrow" />
                </button>
                <div className="login-consent">
                  <input
                    id="terms"
                    aria-label="ยอมรับข้อกำหนดและนโยบายความเป็นส่วนตัว"
                    type="checkbox"
                    checked={accepted}
                    disabled={loggingIn}
                    onChange={(event) => setAccepted(event.target.checked)}
                  />
                  <div>
                    <label htmlFor="terms">ยอมรับ </label>
                    <a
                      href="https://beforebedtime.net/launcher/terms"
                      onClick={(event) => {
                        event.preventDefault();
                        void api.shell.openExternal(event.currentTarget.href);
                      }}
                    >
                      ข้อกำหนดการใช้งาน
                    </a>
                    <label htmlFor="terms"> และ</label>
                    <br />
                    <a
                      href="https://beforebedtime.net/launcher/privacy"
                      onClick={(event) => {
                        event.preventDefault();
                        void api.shell.openExternal(event.currentTarget.href);
                      }}
                    >
                      นโยบายความเป็นส่วนตัว
                    </a>
                    <label htmlFor="terms"> เพื่อเข้าสู่ระบบ</label>
                  </div>
                </div>
                <div className="login-status-slot">
                  {(loggingIn || loginError || waiting) && (
                    <div className="login-feedback" role="status">
                      <span
                        className={`login-feedback-icon ${loggingIn ? "is-loading" : ""}`}
                      >
                        {!loggingIn && <Icon name="star" />}
                      </span>
                      <div>
                        <strong>
                          {loginError
                            ? "เข้าสู่ระบบไม่สำเร็จ"
                            : waiting
                              ? "กำลังเตรียมการเดินทาง"
                              : "รอการเข้าสู่ระบบ Microsoft"}
                        </strong>
                        <p>
                          {loginError || "ดำเนินการต่อในหน้าต่างที่เปิดขึ้น"}
                        </p>
                        {loggingIn && (
                          <button
                            className="login-cancel"
                            onClick={() => void cancelLogin()}
                          >
                            ยกเลิก
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </section>
        </main>
        <footer
          className="entry-footer"
          ref={footer}
          inert={route === "main"}
          aria-hidden={route === "main"}
        >
          <Socials api={api} className="entry-socials" />
        </footer>
        <div
          ref={main}
          className="a-main embedded-main"
          inert={route !== "main"}
          aria-hidden={route !== "main"}
        >
          <MainView
            api={api}
            active={route === "main"}
            profile={profile}
            settings={settings}
            setSettings={setSettings}
            manifest={manifest}
            onLogout={logout}
            onSwitchAccount={() => void navigate("login")}
          />
        </div>
        {import.meta.env.DEV && !window.bbtLauncher && <DevScenarios />}
        {bootError && (
          <div className="toast" role="alert">
            {bootError}
            <button onClick={() => setBootError("")} aria-label="ปิดข้อความ">
              <Icon name="close" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

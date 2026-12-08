import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { StrictMode } from "react";
import { fallbackApi, fallbackManifest, type LauncherApi } from "./launcherApi";
import type { InstanceListResult, LauncherManifest } from "../shared/types";

const profile = {
  id: "player-uuid",
  name: "Player",
  avatarInitial: "P",
  provider: "microsoft" as const,
};
function apiFor(signedIn = true): LauncherApi {
  return {
    ...fallbackApi,
    auth: {
      ...fallbackApi.auth,
      getState: vi.fn(async () => ({
        ok: true,
        value: {
          status: signedIn ? "signed-in" : "signed-out",
          profile: signedIn ? profile : null,
        },
      })),
      loginMicrosoft: vi.fn(async () => ({ ok: true, value: profile })),
    },
    settings: {
      ...fallbackApi.settings,
      load: vi.fn(async () => ({
        appDirectory: "D:/Games",
        width: 1280,
        height: 720,
        fullscreen: false,
        memoryMb: 8192,
        selectedProject: "northvale",
        starMotion: true,
      })),
    },
    window: {
      ...fallbackApi.window,
      setContentDrawerOpen: vi.fn(),
      onContentDrawerLayout: vi.fn(() => () => undefined),
    },
  } as LauncherApi;
}

describe("0.3.8 production navigation", () => {
  it("enters the main page and opens panels without scripted motion when reduced motion is preferred", async () => {
    const previous = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "animate",
    );
    const animate = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "animate", {
      configurable: true,
      value: animate,
    });
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({ matches: true })),
    );
    try {
      render(<App api={apiFor()} />);
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Click to start" }));
      });
      await act(async () => {
        fireEvent.click(
          screen.getByRole("button", { name: "ตั้งค่า Launcher" }),
        );
      });
      expect(
        screen.getByRole("region", { name: "ตั้งค่า Launcher" }),
      ).toBeVisible();
      expect(animate).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      if (previous)
        Object.defineProperty(HTMLElement.prototype, "animate", previous);
      else delete (HTMLElement.prototype as Partial<HTMLElement>).animate;
    }
  });
  it("keeps the wordmark visible when React replays mounting effects", async () => {
    render(
      <StrictMode>
        <App api={apiFor(false)} />
      </StrictMode>,
    );
    await act(async () => {});
    expect(
      screen.getByRole("heading", { name: "BEFOREBEDTIME" }),
    ).toBeVisible();
  });
  it("keeps the same sky mounted and locks Northvale when a saved session enters SaiNam", async () => {
    const api = apiFor();
    const { container } = render(<App api={api} />);
    const sky = container.querySelector("#entry-stars");
    expect(sky?.children.length).toBe(56);
    fireEvent.click(screen.getByRole("button", { name: "Click to start" }));
    fireEvent.click(await screen.findByRole("button", { name: "โลกทั้งหมด" }));
    expect(
      await screen.findByRole("button", { name: /Northvale.*ยังไม่เปิด/ }),
    ).toBeDisabled();
    expect(container.querySelector("#entry-stars")).toBe(sky);
    expect(api.auth.loginMicrosoft).not.toHaveBeenCalled();
  });

  it("opens settings over the main page without changing the window size", async () => {
    const api = apiFor();
    render(<App api={api} />);
    fireEvent.click(screen.getByRole("button", { name: "Click to start" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "ตั้งค่า Launcher" }),
    );
    expect(
      await screen.findByRole("region", { name: "ตั้งค่า Launcher" }),
    ).toBeVisible();
    expect(api.window?.setContentDrawerOpen).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "หน้าหลัก" }));
    await waitFor(() =>
      expect(
        screen.queryByRole("region", { name: "ตั้งค่า Launcher" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("returns from Login to Start using the same sky", async () => {
    const { container } = render(<App api={apiFor(false)} />);
    const sky = container.querySelector("#entry-stars");
    fireEvent.click(screen.getByRole("button", { name: "Click to start" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "กลับหน้าเริ่มต้น" }),
    );
    expect(
      await screen.findByRole("button", { name: "Click to start" }),
    ).toBeVisible();
    expect(container.querySelector("#entry-stars")).toBe(sky);
  });
});

const instance = {
  id: "i_create0001",
  name: "Create ทดสอบ",
  minecraft: { version: "1.21.1", loader: "fabric" as const, loaderVersion: "0.16.9" },
  createdAt: "2026-12-08T00:00:00.000Z",
};
const closedProject = {
  projectId: "season-0",
  title: "Season 0",
  minecraft: { version: "1.20.1", loader: "forge" as const, loaderVersion: "47.4.20" },
};
function apiWithInstances(options: { selected?: string; manifest?: LauncherManifest; list?: InstanceListResult } = {}): LauncherApi {
  const base = apiFor();
  return {
    ...base,
    settings: {
      ...base.settings,
      load: vi.fn(async () => ({
        appDirectory: "D:/Games",
        width: 1280,
        height: 720,
        fullscreen: false,
        memoryMb: 8192,
        selectedProject: options.selected ?? "sainam",
        starMotion: true,
      })),
    },
    manifest: { refresh: vi.fn(async () => options.manifest ?? fallbackManifest) },
    instances: {
      ...base.instances,
      list: vi.fn(async () => options.list ?? { instances: [instance], closed: [closedProject] }),
    },
  } as LauncherApi;
}

describe("custom instances", () => {
  it("worlds page lists Featured projects, then the player's instances and closed projects", async () => {
    render(<App api={apiWithInstances()} />);
    fireEvent.click(screen.getByRole("button", { name: "Click to start" }));
    fireEvent.click(await screen.findByRole("button", { name: "โลกทั้งหมด" }));
    const page = await screen.findByRole("region", { name: "โลกทั้งหมด" });
    await within(page).findByRole("button", { name: /^Create ทดสอบ/ });
    expect(within(page).getByRole("button", { name: "เก็บไว้เล่นต่อ" })).toBeEnabled();
    expect(within(page).getByRole("button", { name: "ลบ Season 0" })).toBeEnabled();
    expect(within(page).queryByRole("button", { name: /^Season 0/ })).toBeNull();
    const text = page.textContent ?? "";
    expect(text.indexOf("Featured")).toBeGreaterThan(-1);
    expect(text.indexOf("Featured")).toBeLessThan(text.indexOf("Create ทดสอบ"));
    expect(text.indexOf("Create ทดสอบ")).toBeLessThan(text.indexOf("Season 0"));
  });

  it("hides the log report for an instance", async () => {
    render(<App api={apiWithInstances({ selected: "i_create0001" })} />);
    fireEvent.click(screen.getByRole("button", { name: "Click to start" }));
    expect(await screen.findByRole("heading", { name: "Create ทดสอบ", level: 1 })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "ตั้งค่า Launcher" }));
    const settingsPage = await screen.findByRole("region", { name: "ตั้งค่า Launcher" });
    expect(within(settingsPage).queryByRole("heading", { name: /แจ้งปัญหา/ })).toBeNull();
  });

  it("shows the create button and no Featured heading when the manifest has no projects", async () => {
    render(<App api={apiWithInstances({ manifest: { schemaVersion: 1, generatedAt: "2026-12-08T00:00:00.000Z", projects: [] } })} />);
    fireEvent.click(screen.getByRole("button", { name: "Click to start" }));
    fireEvent.click(await screen.findByRole("button", { name: "โลกทั้งหมด" }));
    const page = await screen.findByRole("region", { name: "โลกทั้งหมด" });
    await within(page).findByRole("button", { name: /^Create ทดสอบ/ });
    expect(within(page).getByRole("button", { name: "สร้าง Instance" })).toBeEnabled();
    await waitFor(() => expect(within(page).queryByText("Featured")).toBeNull());
  });

  it("home sends the player to the worlds page when nothing is playable", async () => {
    const manifest = { schemaVersion: 1 as const, generatedAt: "2026-12-08T00:00:00.000Z", projects: [] };
    render(<App api={apiWithInstances({ manifest, list: { instances: [], closed: [closedProject] } })} />);
    fireEvent.click(screen.getByRole("button", { name: "Click to start" }));
    expect(await screen.findByRole("heading", { name: "ยังไม่มีโลกให้เล่น" })).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "SAINAM สาย-น้ำ" })).toBeNull();
    // The dock (Play and the content button) belongs to a world, so it is hidden too.
    expect(screen.queryByRole("button", { name: "จัดการม็อดและคอนเทนต์" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "เลือกโลก" }));
    const page = await screen.findByRole("region", { name: "โลกทั้งหมด" });
    expect(await within(page).findByRole("button", { name: "เก็บไว้เล่นต่อ" })).toBeEnabled();
  });
});

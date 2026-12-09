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
import type { CreateInstanceInput, InstanceListResult, LauncherManifest, ModrinthSearchResult } from "../shared/types";

// Canvas is not in jsdom: the picker's JPEG step stands in as fixed bytes and a preview URL.
vi.mock("./background-image", () => ({
  backgroundJpeg: vi.fn(async () => ({ bytes: new Uint8Array([1, 2, 3]), url: "blob:preview" })),
}));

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

  it("switching content kinds never shows another kind's Modrinth results, and switching back is instant", async () => {
    const hit = (projectId: string, title: string) => ({ projectId, title, author: "dev", description: "", downloads: 1, installed: false });
    let resolveShaders: (result: ModrinthSearchResult) => void = () => undefined;
    const search = vi.fn((_instanceId: string, kind: string) =>
      kind === "shaderpacks"
        ? new Promise<ModrinthSearchResult>((resolve) => {
            resolveShaders = resolve;
          })
        : Promise.resolve({ hits: [kind === "mods" ? hit("AANobbMI", "Sodium") : hit("packs001", "Faithful")], total: 1 }),
    );
    const base = apiWithInstances({ selected: "i_create0001" });
    render(<App api={{ ...base, modrinth: { ...base.modrinth, search } } as LauncherApi} />);
    fireEvent.click(screen.getByRole("button", { name: "Click to start" }));
    fireEvent.click(await screen.findByRole("button", { name: "จัดการม็อดและคอนเทนต์" }));
    fireEvent.click(await screen.findByRole("tab", { name: "ค้นหา Modrinth" }));
    expect(await screen.findByText("Sodium")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: /SHADERS/ }));
    expect(screen.queryByText("Sodium")).toBeNull();
    expect(screen.getByText("กำลังค้นหา…")).toBeInTheDocument();
    await act(async () => resolveShaders({ hits: [hit("shader01", "Complementary")], total: 1 }));
    expect(await screen.findByText("Complementary")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: /MODS/ }));
    expect(screen.getByText("Sodium")).toBeInTheDocument();
    // Resource packs loaded ahead while the player looked at mods.
    fireEvent.click(screen.getByRole("tab", { name: /RESOURCE PACKS/ }));
    expect(screen.getByText("Faithful")).toBeInTheDocument();
    expect(search.mock.calls.filter(([, kind]) => kind === "mods")).toHaveLength(1);
  });

  it("category tabs narrow the Modrinth search and the pager jumps between pages", async () => {
    const hit = (projectId: string, title: string) => ({ projectId, title, author: "dev", description: "", downloads: 1, installed: false });
    const search = vi.fn(async (_instanceId: string, kind: string, _query: string, offset: number, category?: string) =>
      kind !== "mods"
        ? { hits: [], total: 0 }
        : category
          ? { hits: [hit("optim001", `Fast ${category} ${offset}`)], total: 2 }
          : { hits: [hit(`p${String(offset).padStart(7, "0")}`, `Mod at ${offset}`)], total: 20900 },
    );
    const base = apiWithInstances({ selected: "i_create0001" });
    render(<App api={{ ...base, modrinth: { ...base.modrinth, search } } as LauncherApi} />);
    fireEvent.click(screen.getByRole("button", { name: "Click to start" }));
    fireEvent.click(await screen.findByRole("button", { name: "จัดการม็อดและคอนเทนต์" }));
    fireEvent.click(await screen.findByRole("tab", { name: "ค้นหา Modrinth" }));
    expect(await screen.findByText("Mod at 0")).toBeInTheDocument();
    const pager = () => screen.getByRole("navigation", { name: "หน้าผลค้นหา" });
    expect(within(pager()).getByRole("button", { name: "1" })).toHaveAttribute("aria-current", "page");
    for (const shown of ["2", "3", "1045"]) expect(within(pager()).getByRole("button", { name: shown })).toBeEnabled();
    expect(within(pager()).queryByRole("button", { name: "4" })).toBeNull();
    expect(within(pager()).getByRole("button", { name: "หน้าก่อนหน้า" })).toBeDisabled();

    fireEvent.click(within(pager()).getByRole("button", { name: "1045" }));
    expect(screen.queryByText("Mod at 0")).toBeNull();
    expect(await screen.findByText("Mod at 20880")).toBeInTheDocument();
    expect(search).toHaveBeenCalledWith("i_create0001", "mods", "", 20880, undefined);
    expect(within(pager()).getByRole("button", { name: "1045" })).toHaveAttribute("aria-current", "page");
    for (const shown of ["1", "1043", "1044"]) expect(within(pager()).getByRole("button", { name: shown })).toBeEnabled();
    expect(within(pager()).getByRole("button", { name: "หน้าถัดไป" })).toBeDisabled();

    const categories = screen.getByRole("tablist", { name: "หมวดหมู่" });
    fireEvent.click(within(categories).getByRole("tab", { name: "เพิ่มประสิทธิภาพ" }));
    expect(screen.queryByText("Mod at 20880")).toBeNull();
    expect(await screen.findByText("Fast optimization 0")).toBeInTheDocument();
    expect(search).toHaveBeenCalledWith("i_create0001", "mods", "", 0, "optimization");
    // Two results fit on one page: no pager.
    expect(screen.queryByRole("navigation", { name: "หน้าผลค้นหา" })).toBeNull();
    fireEvent.click(within(categories).getByRole("tab", { name: "ทั้งหมด" }));
    expect(screen.getByText("Mod at 0")).toBeInTheDocument();
  });
  it("the create dialog sends the picked background with the new instance", async () => {
    const base = apiWithInstances();
    const create = vi.fn(async (input: CreateInstanceInput) => ({ ...instance, id: "i_create0002", name: input.name }));
    const versions = vi.fn(async () => ({ minecraft: ["1.21.1"], loaderVersions: { "1.21.1": { versions: ["0.16.9"], recommended: "0.16.9" } } }));
    render(<App api={{ ...base, instances: { ...base.instances, create, versions } } as LauncherApi} />);
    fireEvent.click(screen.getByRole("button", { name: "Click to start" }));
    fireEvent.click(await screen.findByRole("button", { name: "โลกทั้งหมด" }));
    const page = await screen.findByRole("region", { name: "โลกทั้งหมด" });
    fireEvent.click(await within(page).findByRole("button", { name: "สร้าง Instance" }));
    const dialog = await screen.findByRole("dialog", { name: "สร้างโลกของคุณเอง" });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "ชื่อ" }), { target: { value: "ภาพ" } });
    fireEvent.change(within(dialog).getByLabelText("ไฟล์รูปพื้นหลัง"), { target: { files: [new File(["x"], "sky.png", { type: "image/png" })] } });
    expect(await within(dialog).findByRole("img", { name: "ตัวอย่างรูปพื้นหลัง" })).toHaveAttribute("src", "blob:preview");
    const submit = within(dialog).getByRole("button", { name: "สร้าง Instance" });
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);
    await waitFor(() => expect(create).toHaveBeenCalledWith(expect.objectContaining({ name: "ภาพ", background: new Uint8Array([1, 2, 3]) })));
  });

  it("an instance's own background replaces the sky on home and on its card", async () => {
    const stamped = { ...instance, background: "2026-12-09T00:00:00.000Z" };
    const base = apiWithInstances({ selected: "i_create0001", list: { instances: [stamped], closed: [] } });
    const background = vi.fn(async () => "data:image/jpeg;base64,AAAA");
    const { container } = render(<App api={{ ...base, instances: { ...base.instances, background } } as LauncherApi} />);
    fireEvent.click(screen.getByRole("button", { name: "Click to start" }));
    await waitFor(() => expect(container.querySelector(".a-bg img.a-art")).toHaveAttribute("src", "data:image/jpeg;base64,AAAA"));
    expect(container.querySelector(".a-bg img.a-art-blur")).toHaveAttribute("src", "data:image/jpeg;base64,AAAA");
    fireEvent.click(screen.getByRole("button", { name: "โลกทั้งหมด" }));
    const page = await screen.findByRole("region", { name: "โลกทั้งหมด" });
    const card = (await within(page).findByRole("button", { name: /^Create ทดสอบ/ })).closest(".i-card");
    expect(card?.querySelector("img.a-world-art")).toHaveAttribute("src", "data:image/jpeg;base64,AAAA");
    expect(background).toHaveBeenCalledTimes(1);
  });

  it("the details page changes or removes an instance's background", async () => {
    const stamped = { ...instance, background: "2026-12-09T00:00:00.000Z" };
    const base = apiWithInstances({ selected: "i_create0001", list: { instances: [stamped], closed: [] } });
    const setBackground = vi.fn(async (_id: string, bytes: Uint8Array | null) => (bytes ? { ...stamped, background: "2026-12-09T01:00:00.000Z" } : instance));
    const background = vi.fn(async () => "data:image/jpeg;base64,AAAA");
    render(<App api={{ ...base, instances: { ...base.instances, background, setBackground } } as LauncherApi} />);
    fireEvent.click(screen.getByRole("button", { name: "Click to start" }));
    fireEvent.click(await screen.findByRole("button", { name: "รู้จักโลกใบนี้" }));
    expect(await screen.findByRole("button", { name: "เปลี่ยนรูป" })).toBeEnabled();
    fireEvent.change(screen.getByLabelText("ไฟล์รูปพื้นหลัง"), { target: { files: [new File(["x"], "sky.webp", { type: "image/webp" })] } });
    await waitFor(() => expect(setBackground).toHaveBeenCalledWith("i_create0001", new Uint8Array([1, 2, 3])));
    // The new stamp makes home fetch the picture again.
    await waitFor(() => expect(background).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole("button", { name: "เอาออก" }));
    await waitFor(() => expect(setBackground).toHaveBeenLastCalledWith("i_create0001", null));
    await waitFor(() => expect(screen.queryByRole("button", { name: "เอาออก" })).toBeNull());
  });
});

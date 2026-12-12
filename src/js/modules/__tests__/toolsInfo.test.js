import {
  __resetToolsInfoForTests,
  deactivateToolsInfo,
  destroyToolsInfo,
  installAllTools,
  refreshToolsInfoState,
  renderToolsInfo,
} from "../toolsInfo";

jest.mock("../tooltipInitializer.js", () => ({
  initTooltips: jest.fn(),
}));

jest.mock("../modals.js", () => ({
  showConfirmationDialog: jest.fn(),
}));

const versionPayload = {
  ffprobe: { ok: true, path: "/bin/ffprobe", version: "ffprobe version 7.1" },
  ytDlp: { ok: true, path: "/bin/yt-dlp", version: "2024.01.01" },
  ffmpeg: { ok: true, path: "/bin/ffmpeg", version: "ffmpeg version 7.1" },
  deno: { ok: true, path: "/bin/deno", version: "deno 1.42.0" },
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const row = (id) => document.querySelector(`[data-tool="${id}"]`);
const menuTrigger = (id) =>
  document.querySelector(`[data-tool-menu-trigger="${id}"]`);

describe("tools dependency manager", () => {
  beforeEach(() => {
    __resetToolsInfoForTests();
    localStorage.clear();
    sessionStorage.clear();
    document.body.innerHTML = '<section id="tools-info"></section>';
    Object.defineProperty(window.navigator, "onLine", {
      value: true,
      configurable: true,
    });
    Object.defineProperty(window.navigator, "clipboard", {
      value: { writeText: jest.fn().mockResolvedValue(undefined) },
      configurable: true,
    });
    window.requestAnimationFrame = (callback) => callback();
    window.electron = {
      getPlatformInfo: jest.fn().mockResolvedValue({ platform: "darwin" }),
      invoke: jest.fn().mockResolvedValue(undefined),
      openExternal: jest.fn(),
      tools: {
        getLocation: jest.fn().mockResolvedValue({
          success: true,
          path: "/tmp/tools folder",
          isDefault: false,
          defaultPath: "/opt/tools",
        }),
        getVersions: jest.fn().mockResolvedValue(versionPayload),
        installAll: jest.fn().mockResolvedValue({ success: true }),
        checkUpdates: jest.fn().mockResolvedValue({
          ytDlp: { current: "2024.01.01", latest: "2024.01.01" },
          ffmpeg: { current: "7.1", latest: "7.1" },
          deno: { current: "1.42.0", latest: "1.42.0" },
        }),
        runDependencyAction: jest.fn().mockResolvedValue({
          success: true,
          toolId: "ytDlp",
          version: "2024.02.01",
        }),
        openLocation: jest.fn().mockResolvedValue({ success: true }),
        showInFolder: jest.fn().mockResolvedValue({ success: true }),
        setLocation: jest.fn().mockResolvedValue({ success: true }),
        resetLocation: jest.fn().mockResolvedValue({ success: true }),
      },
    };
  });

  afterEach(() => {
    destroyToolsInfo();
    document.body.innerHTML = "";
    delete window.electron;
    jest.clearAllMocks();
  });

  it("renders all dependencies as one structured list with real versions", async () => {
    await renderToolsInfo();

    expect(document.querySelectorAll(".dependency-row")).toHaveLength(4);
    expect(row("ytDlp")?.textContent).toContain("2024.01.01");
    expect(row("ffmpeg")?.textContent).toContain("7.1");
    expect(row("deno")?.textContent).toContain("1.42.0");
    expect(document.getElementById("tools-panel")?.dataset.summaryState).toBe(
      "ready",
    );
  });

  it("shows missing, unknown-version and error states without marking ready", async () => {
    window.electron.tools.getVersions.mockResolvedValueOnce({
      ytDlp: { ok: false, error: "missing" },
      ffmpeg: { ok: true, path: "/bin/ffmpeg", version: "" },
      deno: { ok: false, error: "<img src=x onerror=alert(1)>" },
    });

    await renderToolsInfo();

    expect(row("ytDlp")?.dataset.status).toBe("missing");
    expect(row("ffmpeg")?.dataset.status).toBe("unknown_version");
    expect(row("deno")?.dataset.status).toBe("error");
    expect(document.getElementById("tools-panel")?.dataset.summaryState).toBe(
      "error",
    );
    expect(document.querySelector("img[src='x']")).toBeNull();
  });

  it("does not install, update, or perform a network update check on open", async () => {
    await renderToolsInfo();

    expect(window.electron.tools.getVersions).toHaveBeenCalledTimes(1);
    expect(window.electron.tools.checkUpdates).not.toHaveBeenCalled();
    expect(window.electron.tools.installAll).not.toHaveBeenCalled();
    expect(window.electron.tools.runDependencyAction).not.toHaveBeenCalled();
  });

  it("shows cached state first and refreshes existing row nodes in place", async () => {
    localStorage.setItem(
      "toolsDependenciesSnapshotV2",
      JSON.stringify({
        tools: [
          {
            id: "ytDlp",
            installed: true,
            currentVersion: "cached",
            status: "installed",
            lastCheckedAt: 1,
          },
        ],
      }),
    );
    let resolveVersions;
    window.electron.tools.getVersions.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveVersions = resolve;
        }),
    );

    const renderPromise = renderToolsInfo();
    await flush();
    const before = row("ytDlp");
    expect(before?.textContent).toContain("cached");
    resolveVersions(versionPayload);
    await renderPromise;

    expect(row("ytDlp")).toBe(before);
    expect(before?.textContent).toContain("2024.01.01");
  });

  it("checks updates once, blocks repeated clicks, and shows an update", async () => {
    let resolveCheck;
    window.electron.tools.checkUpdates.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveCheck = resolve;
        }),
    );
    await renderToolsInfo();
    const button = document.getElementById("tools-check-btn");

    button.click();
    button.click();
    expect(button.disabled).toBe(true);
    expect(window.electron.tools.checkUpdates).toHaveBeenCalledTimes(1);

    resolveCheck({
      ytDlp: { current: "2024.01.01", latest: "2024.02.01" },
      ffmpeg: { current: "7.1", latest: "7.1" },
      deno: { current: "1.42.0", latest: "1.42.0" },
    });
    await flush();

    expect(row("ytDlp")?.dataset.status).toBe("update_available");
    expect(document.getElementById("tools-panel")?.dataset.summaryState).toBe(
      "updates_available",
    );
  });

  it("clears obsolete background updates and ignores checks for replaced versions", async () => {
    await renderToolsInfo();
    const publish = (current, latest) =>
      window.dispatchEvent(
        new CustomEvent("tools:updates", {
          detail: { ytDlp: { current, latest, skipUpdates: false } },
        }),
      );
    publish("2024.01.01", "2024.03.01");
    expect(row("ytDlp").dataset.status).toBe("update_available");
    publish("2024.01.01", "2024.01.01");
    expect(row("ytDlp").dataset.status).toBe("installed");
    publish("2023.12.01", "2024.02.01");
    expect(row("ytDlp").dataset.status).toBe("installed");
  });

  it("preserves local readiness when update check fails", async () => {
    window.electron.tools.checkUpdates.mockRejectedValueOnce(
      new Error("network failed"),
    );
    await renderToolsInfo();

    document.getElementById("tools-check-btn").click();
    await flush();

    expect(document.getElementById("tools-panel")?.dataset.summaryState).toBe(
      "ready",
    );
    expect(row("ytDlp")?.dataset.status).toBe("installed");
    expect(document.getElementById("tools-notice").hidden).toBe(false);
    expect(localStorage.getItem("toolsLastRemoteCheck")).toBeNull();
  });

  it("shows an explicit offline state without discarding local versions", async () => {
    Object.defineProperty(window.navigator, "onLine", {
      value: false,
      configurable: true,
    });

    await renderToolsInfo();

    expect(document.getElementById("tools-panel")?.dataset.summaryState).toBe(
      "ready",
    );
    expect(document.getElementById("tools-notice").hidden).toBe(false);
    expect(row("ytDlp")?.textContent).toContain("2024.01.01");
    expect(document.getElementById("tools-check-btn")?.disabled).toBe(true);
  });

  it("runs an individual update and reads the factual version again", async () => {
    const { showConfirmationDialog } = require("../modals.js");
    showConfirmationDialog.mockResolvedValue(true);
    window.electron.tools.checkUpdates.mockResolvedValueOnce({
      ytDlp: { current: "2024.01.01", latest: "2024.02.01" },
      ffmpeg: { current: "7.1", latest: "7.1" },
      deno: { current: "1.42.0", latest: "1.42.0" },
    });
    await renderToolsInfo();
    document.getElementById("tools-check-btn").click();
    await flush();

    menuTrigger("ytDlp").click();
    row("ytDlp").querySelector('[data-tool-action="update"]').click();
    await flush();

    expect(window.electron.tools.runDependencyAction).toHaveBeenCalledWith({
      id: "ytDlp",
      action: "update",
    });
    expect(window.electron.tools.getVersions).toHaveBeenCalledTimes(2);
  });

  it("installs a missing probe through the FFmpeg bundle and leaves unrelated tools alone", async () => {
    window.electron.tools.getVersions.mockResolvedValueOnce({
      ...versionPayload,
      ffprobe: { ok: false, error: "missing" },
    });
    await renderToolsInfo();
    expect(document.getElementById("tools-panel").dataset.summaryState).toBe(
      "limited",
    );
    document.getElementById("tools-batch-install").click();
    await flush();
    expect(window.electron.tools.runDependencyAction.mock.calls).toEqual([
      [{ id: "ffmpeg", action: "install" }],
    ]);
    expect(row("ffprobe").dataset.status).toBe("installed");
  });

  it("limits opt-in automatic checks to one per day", async () => {
    await renderToolsInfo();
    document.getElementById("tools-auto-check").click();
    await flush();
    await refreshToolsInfoState({ force: true });
    expect(window.electron.tools.checkUpdates).toHaveBeenCalledTimes(1);
  });

  it("deduplicates a missing bundle and records one history item", async () => {
    window.electron.tools.getVersions.mockResolvedValueOnce({
      ...versionPayload,
      ffmpeg: { ok: false, error: "missing" },
      ffprobe: { ok: false, error: "missing" },
    });
    await renderToolsInfo();
    document.getElementById("tools-batch-install").click();
    await flush();
    expect(window.electron.tools.runDependencyAction).toHaveBeenCalledTimes(1);
    expect(document.querySelectorAll(".dependency-history li")).toHaveLength(1);
    document.getElementById("tools-report").click();
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      expect.stringContaining("/bin/ffprobe"),
    );
  });

  it("refreshes the selected source and prevents system updates", async () => {
    window.electron.tools.setSource = jest
      .fn()
      .mockResolvedValue({ success: true });
    await renderToolsInfo();
    const select = row("deno").querySelector("select");
    window.electron.tools.getVersions.mockResolvedValue({
      ...versionPayload,
      deno: { ...versionPayload.deno, sourceMode: "system", skipUpdates: true },
    });
    select.value = "system";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await flush();
    expect(window.electron.tools.setSource).toHaveBeenCalledWith({
      id: "deno",
      mode: "system",
    });
    expect(select.value).toBe("system");
    expect(row("deno").querySelector(".dependency-row__primary").hidden).toBe(
      true,
    );
    expect(
      row("deno").querySelector('[data-tool-action="reinstall"]'),
    ).toBeNull();
    expect(row("ffprobe").querySelector("select")).toBeNull();
  });

  it("requires confirmation for offline rollback and disables auto-update only after success", async () => {
    localStorage.setItem("toolsAutoUpdate.deno", "1");
    const { showConfirmationDialog } = require("../modals.js");
    showConfirmationDialog
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    Object.defineProperty(navigator, "onLine", {
      value: false,
      configurable: true,
    });
    window.electron.tools.getVersions.mockResolvedValueOnce({
      ...versionPayload,
      deno: { ...versionPayload.deno, previousVersion: "deno 1.41.0" },
    });
    await renderToolsInfo();
    const button = row("deno").querySelector('[data-tool-action="rollback"]');
    expect(button.hidden).toBe(false);
    button.click();
    await flush();
    expect(window.electron.tools.runDependencyAction).not.toHaveBeenCalled();
    expect(localStorage.getItem("toolsAutoUpdate.deno")).toBe("1");
    button.click();
    await flush();
    expect(window.electron.tools.runDependencyAction).toHaveBeenCalledWith({
      id: "deno",
      action: "rollback",
    });
    expect(localStorage.getItem("toolsAutoUpdate.deno")).toBeNull();
  });

  it("runs local checks, reports space, and refreshes after cleanup", async () => {
    const api = window.electron.tools;
    api.storage = jest.fn().mockResolvedValue({
      success: true,
      writable: true,
      platform: "darwin",
      arch: "arm64",
      installed: 1048576,
      temporary: 4096,
    });
    api.cleanCache = jest.fn().mockResolvedValue({ success: true });
    await renderToolsInfo();
    document.getElementById("tools-diagnose").click();
    await flush();
    expect(
      document.querySelector(".dependency-diagnostics__results").textContent,
    ).toContain("arm64");
    expect(api.checkUpdates).toHaveBeenCalledTimes(1);
    const clean = document.getElementById("tools-clean-cache");
    expect(clean.hidden).toBe(false);
    clean.click();
    await flush();
    expect(api.cleanCache).toHaveBeenCalledTimes(1);
    expect(api.storage).toHaveBeenCalledTimes(2);
  });

  it("stops a batch when active downloads prevent maintenance", async () => {
    window.electron.tools.runDependencyAction.mockResolvedValue({
      success: false,
      code: "dependenciesBusy",
    });
    window.electron.tools.getVersions.mockResolvedValue({
      ...versionPayload,
      ytDlp: { ok: false },
      deno: { ok: false },
    });
    await renderToolsInfo();
    document.getElementById("tools-batch-install").click();
    await flush();
    expect(window.electron.tools.runDependencyAction).toHaveBeenCalledTimes(1);
    expect(document.getElementById("tools-notice").textContent).toMatch(
      /заняты|in use/,
    );
  });

  it("offers install only for a missing dependency", async () => {
    window.electron.tools.getVersions.mockResolvedValueOnce({
      ...versionPayload,
      deno: { ok: false, error: "missing" },
    });
    await renderToolsInfo();

    menuTrigger("deno").click();
    const menu = row("deno").querySelector('[data-tool-menu="deno"]');
    expect(
      row("deno").querySelectorAll('[data-tool-action="install"]'),
    ).toHaveLength(1);
    expect(menu.querySelector('[data-tool-action="install"]')).toBeNull();
    expect(menu.querySelector('[data-tool-action="reinstall"]')).toBeNull();
  });

  it("closes context menu on Escape and restores trigger focus", async () => {
    await renderToolsInfo();
    const trigger = menuTrigger("ytDlp");
    trigger.click();
    expect(trigger.getAttribute("aria-expanded")).toBe("true");

    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );

    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(trigger);
  });

  it("moves through context-menu actions with arrow keys", async () => {
    await renderToolsInfo();
    menuTrigger("ytDlp").click();
    const items = Array.from(
      row("ytDlp").querySelectorAll('[role="menuitem"]:not(:disabled)'),
    );
    expect(document.activeElement).toBe(items[0]);

    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
    );
    expect(document.activeElement).toBe(items[1]);
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "End", bubbles: true }),
    );
    expect(document.activeElement).toBe(items.at(-1));
  });

  it("copies the tool path and exposes the full value as a tooltip", async () => {
    await renderToolsInfo();
    const path = document.getElementById("ti-tools-location-path");

    expect(path.title).toBe("/tmp/tools folder");
    document.getElementById("ti-tools-location-copy").click();
    await flush();

    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      "/tmp/tools folder",
    );
  });

  it.each([
    ["darwin", "Finder"],
    ["win32", "Проводнике"],
    ["linux", "файловом менеджере"],
  ])("uses the platform reveal label for %s", async (platform, label) => {
    window.electron.getPlatformInfo.mockResolvedValueOnce({ platform });
    await renderToolsInfo();

    expect(
      document.getElementById("ti-tools-location-reveal")?.textContent,
    ).toContain(label);
  });

  it("persists the advanced disclosure within the session with ARIA", async () => {
    await renderToolsInfo();
    const toggle = document.getElementById("tools-advanced-toggle");
    const panel = document.getElementById("tools-advanced-panel");

    expect(toggle.getAttribute("aria-controls")).toBe("tools-advanced-panel");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(panel.hidden).toBe(true);
    toggle.click();
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(panel.hidden).toBe(false);

    destroyToolsInfo();
    await renderToolsInfo();
    expect(
      document
        .getElementById("tools-advanced-toggle")
        ?.getAttribute("aria-expanded"),
    ).toBe("true");
  });

  it("uses button and menu semantics for keyboard-accessible actions", async () => {
    await renderToolsInfo();

    expect(document.getElementById("tools-check-btn")?.tagName).toBe("BUTTON");
    expect(menuTrigger("ffmpeg")?.getAttribute("aria-haspopup")).toBe("menu");
    menuTrigger("ffmpeg").click();
    expect(
      row("ffmpeg")
        ?.querySelector('[data-tool-menu="ffmpeg"]')
        ?.getAttribute("role"),
    ).toBe("menu");
    expect(
      row("ffmpeg")
        ?.querySelector('[role="menu"] [data-tool-action="copy-path"]')
        ?.getAttribute("role"),
    ).toBe("menuitem");
  });

  it("removes handlers and ignores late async responses after deactivation", async () => {
    let resolveCheck;
    window.electron.tools.checkUpdates.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveCheck = resolve;
        }),
    );
    await renderToolsInfo();
    document.getElementById("tools-check-btn").click();
    deactivateToolsInfo();
    resolveCheck({
      ytDlp: { current: "2024.01.01", latest: "2025.01.01" },
    });
    await flush();

    expect(row("ytDlp")?.dataset.status).toBe("installed");
    await refreshToolsInfoState({ force: true });
    expect(window.electron.tools.getVersions).toHaveBeenCalledTimes(2);
    destroyToolsInfo();
    const oldButton = document.getElementById("tools-check-btn");
    oldButton.click();
    expect(window.electron.tools.checkUpdates).toHaveBeenCalledTimes(1);
  });

  it("does not recreate the root during an explicit local refresh", async () => {
    await renderToolsInfo();
    const root = document.getElementById("tools-panel");
    await refreshToolsInfoState({ force: true });
    expect(document.getElementById("tools-panel")).toBe(root);
  });

  it("keeps the legacy installAll export and reports a missing bridge", async () => {
    await expect(installAllTools()).resolves.toEqual({ success: true });
    delete window.electron.tools.installAll;
    await expect(installAllTools()).rejects.toThrow(/недоступна|unavailable/i);
  });
});

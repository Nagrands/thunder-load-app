import {
  startUpdateScheduler,
  BACKGROUND_KEY,
  autoKey,
} from "../dependencies/updateScheduler.js";

describe("dependency scheduler", () => {
  let stop;
  beforeEach(() => {
    jest.useFakeTimers();
    localStorage.clear();
    const raw = {
      ytDlp: {
        source: "preferred",
        ok: true,
        path: "/yt",
        version: "2026.01.01",
      },
      deno: {
        source: "path",
        sourceMode: "system",
        ok: true,
        path: "/deno",
        version: "deno 1.0.0",
      },
      ffmpeg: {
        source: "preferred",
        ok: true,
        path: "/ff",
        version: "ffmpeg version 7",
      },
    };
    window.electron = {
      invoke: jest.fn(),
      tools: {
        getVersions: jest.fn().mockResolvedValue(raw),
        checkUpdates: jest.fn().mockResolvedValue({
          ytDlp: { current: "2026.01.01", latest: "2026.01.02" },
          deno: { current: "1.0.0", latest: "1.1.0" },
          ffmpeg: { current: "7", canUpdate: true, latest: null },
        }),
        runDependencyAction: jest.fn().mockResolvedValue({ success: true }),
      },
    };
  });
  afterEach(() => {
    stop?.();
    jest.useRealTimers();
    localStorage.clear();
    delete window.electron;
  });

  test("does not fetch until enabled and stops when disabled", async () => {
    stop = startUpdateScheduler();
    await jest.advanceTimersByTimeAsync(5000);
    expect(window.electron.tools.checkUpdates).not.toHaveBeenCalled();
    localStorage.setItem(BACKGROUND_KEY, "1");
    window.dispatchEvent(new Event("tools:schedule"));
    await jest.advanceTimersByTimeAsync(2000);
    expect(window.electron.tools.checkUpdates).toHaveBeenCalledTimes(1);
    expect(window.electron.tools.runDependencyAction).not.toHaveBeenCalled();
    localStorage.setItem(BACKGROUND_KEY, "0");
    window.dispatchEvent(new Event("tools:schedule"));
    await jest.advanceTimersByTimeAsync(90000000);
    expect(window.electron.tools.checkUpdates).toHaveBeenCalledTimes(1);
  });

  test("only updates selected managed binaries with a known newer release", async () => {
    localStorage.setItem(BACKGROUND_KEY, "1");
    for (const id of ["ytDlp", "deno", "ffmpeg"])
      localStorage.setItem(autoKey(id), "1");
    stop = startUpdateScheduler();
    await jest.advanceTimersByTimeAsync(2000);
    expect(window.electron.tools.runDependencyAction.mock.calls).toEqual([
      [{ id: "ytDlp", action: "update" }],
    ]);
    await jest.advanceTimersByTimeAsync(86000000);
    expect(window.electron.tools.checkUpdates).toHaveBeenCalledTimes(1);
  });

  test("stops the queue when background updates are disabled", async () => {
    localStorage.setItem(BACKGROUND_KEY, "1");
    for (const id of ["ytDlp", "ffmpeg"])
      localStorage.setItem(autoKey(id), "1");
    const tools = window.electron.tools;
    tools.checkUpdates.mockResolvedValue({
      ytDlp: { current: "2026.01.01", latest: "2026.01.02" },
      ffmpeg: { current: "7", latest: "8" },
    });
    tools.runDependencyAction.mockImplementationOnce(async () => {
      localStorage.setItem(BACKGROUND_KEY, "0");
      return { success: true };
    });
    stop = startUpdateScheduler();
    await jest.advanceTimersByTimeAsync(2000);
    expect(tools.runDependencyAction).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem("toolsLastRemoteCheck")).toBeNull();
  });

  test("retries after five minutes when a download blocks replacement", async () => {
    localStorage.setItem(BACKGROUND_KEY, "1");
    localStorage.setItem(autoKey("ytDlp"), "1");
    const tools = window.electron.tools;
    tools.runDependencyAction.mockResolvedValueOnce({
      success: false,
      code: "dependenciesBusy",
    });
    stop = startUpdateScheduler();
    await jest.advanceTimersByTimeAsync(2000);
    expect(tools.runDependencyAction).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem("toolsLastRemoteCheck")).toBeNull();
    await jest.advanceTimersByTimeAsync(300000);
    expect(tools.runDependencyAction).toHaveBeenCalledTimes(2);
  });

  test("matches Deno versions with build metadata", async () => {
    localStorage.setItem(BACKGROUND_KEY, "1");
    localStorage.setItem(autoKey("deno"), "1");
    const tools = window.electron.tools;
    const raw = await tools.getVersions();
    raw.deno = {
      ok: true,
      source: "preferred",
      version: "deno 1.0.0 (stable, release, aarch64-apple-darwin)",
    };
    stop = startUpdateScheduler();
    await jest.advanceTimersByTimeAsync(2000);
    expect(tools.runDependencyAction).toHaveBeenCalledWith({
      id: "deno",
      action: "update",
    });
  });
});

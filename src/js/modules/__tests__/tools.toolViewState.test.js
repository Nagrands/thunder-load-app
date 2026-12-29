import { createToolViewState } from "../views/tools/toolViewState.js";

describe("createToolViewState", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  test("always starts from the launcher and ignores legacy remembered state", () => {
    const state = createToolViewState();

    localStorage.setItem("toolsRememberLastView", "true");
    localStorage.setItem("toolsLastView", "hash");
    state.setPlatformInfo({ isWindows: true, platform: "win32" });
    expect(state.isToolAvailable("hash")).toBe(true);
    expect(state.resolveInitialToolView()).toBe("launcher");
  });

  test("keeps Backup available despite legacy disabled state", () => {
    const state = createToolViewState();

    localStorage.setItem("toolsRememberLastView", "true");
    localStorage.setItem("toolsLastView", "backup");
    state.setPlatformInfo({ isWindows: true, platform: "win32" });

    expect(state.isToolAvailable("backup")).toBe(true);
    localStorage.setItem("backupDisabled", "true");
    expect(state.isToolAvailable("backup")).toBe(true);
    expect(state.resolveInitialToolView()).toBe("launcher");
  });
});

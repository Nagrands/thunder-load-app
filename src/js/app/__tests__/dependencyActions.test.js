const fs = require("fs");
const os = require("os");
const path = require("path");

let mockToolsDir;

jest.mock("../toolsPaths", () => ({
  getEffectiveToolsDir: jest.fn(() => mockToolsDir),
  getExecName: jest.fn((name) => name),
}));

const {
  createDependencyActions,
  normalizeDependencyActionPayload,
} = require("../dependencyActions");

describe("dependencyActions", () => {
  let installers;
  let getToolsVersions;
  let service;

  const toolPath = (name) => path.join(mockToolsDir, name);

  beforeEach(() => {
    mockToolsDir = fs.mkdtempSync(path.join(os.tmpdir(), "thunder-deps-"));
    installers = {
      installYtDlp: jest.fn(async ({ targetPath }) => {
        fs.writeFileSync(targetPath, "new-yt");
      }),
      installFfmpeg: jest.fn(async () => {
        fs.writeFileSync(toolPath("ffmpeg"), "new-ffmpeg");
        fs.writeFileSync(toolPath("ffprobe"), "new-ffprobe");
      }),
      installDeno: jest.fn(async () => {
        fs.writeFileSync(toolPath("deno"), "new-deno");
      }),
    };
    getToolsVersions = jest.fn().mockResolvedValue({
      ytDlp: {
        ok: fs.existsSync(toolPath("yt-dlp")),
        path: toolPath("yt-dlp"),
        version: "2026.07.29",
      },
      ffmpeg: {
        ok: fs.existsSync(toolPath("ffmpeg")),
        path: toolPath("ffmpeg"),
        version: "ffmpeg version 8.0",
      },
      deno: {
        ok: fs.existsSync(toolPath("deno")),
        path: toolPath("deno"),
        version: "deno 2.4.0",
      },
    });
    service = createDependencyActions({
      store: {},
      ...installers,
      getToolsVersions,
      log: { error: jest.fn() },
    });
  });

  afterEach(() => {
    fs.rmSync(mockToolsDir, { recursive: true, force: true });
  });

  test("accepts only supported ids and actions", () => {
    expect(
      normalizeDependencyActionPayload({ id: "deno", action: "update" }),
    ).toEqual({ id: "deno", action: "update" });
    expect(
      normalizeDependencyActionPayload({ id: "../deno", action: "update" }),
    ).toBeNull();
    expect(
      normalizeDependencyActionPayload({ id: "deno", action: "remove" }),
    ).toBeNull();
    expect(normalizeDependencyActionPayload("deno")).toBeNull();
  });

  test.each([
    ["ytDlp", "yt-dlp", "installYtDlp"],
    ["ffmpeg", "ffmpeg", "installFfmpeg"],
    ["deno", "deno", "installDeno"],
  ])("installs and verifies %s", async (id, executable, installer) => {
    getToolsVersions.mockImplementation(async () => ({
      ffprobe: {
        ok: true,
        path: toolPath("ffprobe"),
        version: "ffprobe version 8.0",
      },
      [id]: {
        ok: fs.existsSync(toolPath(executable)),
        path: toolPath(executable),
        version: id === "ffmpeg" ? "ffmpeg version 8.0" : "2026.07.29",
      },
    }));

    const result = await service.run({ id, action: "install" });

    expect(result).toMatchObject({ success: true, toolId: id });
    expect(installers[installer]).toHaveBeenCalledTimes(1);
    expect(fs.existsSync(toolPath(executable))).toBe(true);
  });

  test.each([
    ["ytDlp", ["yt-dlp"]],
    ["ffmpeg", ["ffmpeg", "ffprobe"]],
    ["deno", ["deno"]],
  ])("restores every %s binary when verification fails", async (id, names) => {
    names.forEach((name) => fs.writeFileSync(toolPath(name), `old-${name}`));
    getToolsVersions.mockResolvedValueOnce({
      [id]: { ok: false, error: "broken" },
    });

    const result = await service.run({ id, action: "reinstall" });

    expect(result).toMatchObject({ success: false, toolId: id });
    names.forEach((name) => {
      expect(fs.readFileSync(toolPath(name), "utf8")).toBe(`old-${name}`);
    });
  });

  test("restores both files when only the new ffprobe fails verification", async () => {
    for (const id of ["ffmpeg", "ffprobe"])
      fs.writeFileSync(toolPath(id), "original");
    getToolsVersions.mockResolvedValue({
      ffmpeg: { ok: true, path: toolPath("ffmpeg"), version: "8" },
      ffprobe: { ok: false },
    });
    expect(
      await service.run({ id: "ffmpeg", action: "reinstall" }),
    ).toMatchObject({ success: false });
    for (const id of ["ffmpeg", "ffprobe"])
      expect(fs.readFileSync(toolPath(id), "utf8")).toBe("original");
  });

  test("cancels the active token and rolls back a partial install", async () => {
    fs.writeFileSync(toolPath("deno"), "original");
    const onProgress = jest.fn();
    const actions = createDependencyActions({
      ...installers,
      getToolsVersions,
      onProgress,
      log: { error: jest.fn() },
      createDownloadToken: () => ({ cancelled: false }),
      stopDownload: async (token) => {
        token.cancelled = true;
      },
    });
    installers.installDeno.mockImplementationOnce(async (token) => {
      token.onToolProgress({ phase: "download", bytesWritten: 128 });
      fs.writeFileSync(toolPath("deno"), "partial");
      await actions.cancel("deno");
    });
    const result = await actions.run({ id: "deno", action: "reinstall" });
    expect(result).toMatchObject({ success: false, cancelled: true });
    expect(onProgress).toHaveBeenLastCalledWith({
      id: "deno",
      phase: "rollback",
    });
    expect(fs.readFileSync(toolPath("deno"), "utf8")).toBe("original");
    expect(await actions.cancel("deno")).toEqual({ success: false });
  });

  test("keeps the original pair when the second backup fails", async () => {
    for (const id of ["ffmpeg", "ffprobe"])
      fs.writeFileSync(toolPath(id), "original");
    const rename = fs.promises.rename;
    const spy = jest
      .spyOn(fs.promises, "rename")
      .mockImplementation(async (from, to) => {
        if (from === toolPath("ffprobe")) throw new Error("locked");
        return rename(from, to);
      });
    try {
      expect(
        await service.run({ id: "ffmpeg", action: "reinstall" }),
      ).toMatchObject({ success: false });
      for (const id of ["ffmpeg", "ffprobe"])
        expect(fs.readFileSync(toolPath(id), "utf8")).toBe("original");
    } finally {
      spy.mockRestore();
    }
  });

  function versionedService(store) {
    return createDependencyActions({
      store,
      ...installers,
      log: { error: jest.fn() },
      getToolsVersions: async () =>
        Object.fromEntries(
          ["ffmpeg", "ffprobe", "deno"].map((id) => {
            const file = toolPath(id);
            const version = fs.existsSync(file)
              ? fs.readFileSync(file, "utf8")
              : null;
            return [id, { path: file, version, ok: !!version }];
          }),
        ),
    });
  }

  test("restores a saved FFmpeg pair after restart and keeps the replacement", async () => {
    const store = new Map();
    for (const id of ["ffmpeg", "ffprobe"])
      fs.writeFileSync(toolPath(id), "old-" + id);
    const service = versionedService(store);
    expect(
      await service.run({ id: "ffmpeg", action: "reinstall" }),
    ).toMatchObject({ success: true });
    const restarted = versionedService(store);
    expect(restarted.previousVersion("ffmpeg")).toBe("old-ffmpeg");
    expect(
      await restarted.run({ id: "ffmpeg", action: "rollback" }),
    ).toMatchObject({ success: true });
    for (const id of ["ffmpeg", "ffprobe"])
      expect(fs.readFileSync(toolPath(id), "utf8")).toBe("old-" + id);
    expect(restarted.previousVersion("ffmpeg")).toBe("new-ffmpeg");
    expect(installers.installFfmpeg).toHaveBeenCalledTimes(1);
  });

  test.each(["deno 2.3.0", "deno 2.2.9", "unrecognized"])(
    "rejects update to %s and preserves both the current and previous versions",
    async (candidate) => {
      const clock = jest.spyOn(Date, "now").mockReturnValue(1700000000000);
      const store = new Map();
      const actions = versionedService(store);
      const file = toolPath("deno");
      fs.writeFileSync(file, "deno 2.2.0");
      installers.installDeno.mockImplementationOnce(async () =>
        fs.writeFileSync(file, "deno 2.3.0"),
      );
      expect(await actions.run({ id: "deno", action: "update" })).toMatchObject(
        { success: true },
      );
      installers.installDeno.mockImplementationOnce(async () =>
        fs.writeFileSync(file, candidate),
      );
      expect(await actions.run({ id: "deno", action: "update" })).toMatchObject(
        { success: false, code: "notNewer" },
      );
      expect(fs.readFileSync(file, "utf8")).toBe("deno 2.3.0");
      clock.mockRestore();
      expect(actions.previousVersion("deno")).toBe("deno 2.2.0");
    },
  );

  test("keeps backups made before random IDs readable", () => {
    const file = toolPath("deno") + ".backup-1700000000000-0";
    fs.writeFileSync(file, "deno 2.2.0");
    const store = new Map([
      [
        "tools.previous.deno",
        { version: "deno 2.2.0", files: [{ path: file }] },
      ],
    ]);
    expect(versionedService(store).previousVersion("deno")).toBe("deno 2.2.0");
  });

  test("rejects a modified backup without losing the current executable", async () => {
    const store = new Map();
    const actions = versionedService(store);
    fs.writeFileSync(toolPath("deno"), "old");
    await actions.run({ id: "deno", action: "reinstall" });
    fs.writeFileSync(store.get("tools.previous.deno").files[0].path, "changed");
    expect(await actions.run({ id: "deno", action: "rollback" })).toMatchObject(
      { success: false },
    );
    expect(fs.readFileSync(toolPath("deno"), "utf8")).toBe("new-deno");
  });

  test("never installs over an explicit system choice", async () => {
    const actions = versionedService(
      new Map([["tools.sources.deno", "system"]]),
    );
    expect(
      await actions.run({ id: "deno", action: "reinstall" }),
    ).toMatchObject({ success: false });
    expect(installers.installDeno).not.toHaveBeenCalled();
  });

  test("deduplicates simultaneous operations for the same tool", async () => {
    let release;
    installers.installDeno.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => {
            fs.writeFileSync(toolPath("deno"), "new-deno");
            resolve();
          };
        }),
    );

    const first = service.run({ id: "deno", action: "install" });
    const second = service.run({ id: "deno", action: "install" });
    release();
    await Promise.all([first, second]);

    expect(installers.installDeno).toHaveBeenCalledTimes(1);
  });

  test("rejects malformed payloads without running an installer", async () => {
    await expect(
      service.run({ id: "ytDlp", action: "delete" }),
    ).resolves.toEqual({
      success: false,
      error: "Invalid dependency action payload",
    });
    expect(installers.installYtDlp).not.toHaveBeenCalled();
  });

  test("keeps ffmpeg update disabled on macOS while allowing reinstall", async () => {
    if (process.platform !== "darwin") return;
    fs.writeFileSync(toolPath("ffmpeg"), "old-ffmpeg");
    fs.writeFileSync(toolPath("ffprobe"), "old-ffprobe");
    getToolsVersions.mockResolvedValue({
      ffprobe: {
        ok: true,
        path: toolPath("ffprobe"),
        version: "ffprobe version 8.0",
      },
      ffmpeg: {
        ok: true,
        path: toolPath("ffmpeg"),
        version: "ffmpeg version 8.0",
      },
    });

    await expect(
      service.run({ id: "ffmpeg", action: "update" }),
    ).resolves.toMatchObject({
      success: false,
      toolId: "ffmpeg",
      error: expect.stringContaining("unavailable on macOS"),
    });
    await expect(
      service.run({ id: "ffmpeg", action: "reinstall" }),
    ).resolves.toMatchObject({ success: true, toolId: "ffmpeg" });
  });
});

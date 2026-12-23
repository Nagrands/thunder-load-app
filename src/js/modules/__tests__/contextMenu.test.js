import { jest } from "@jest/globals";

const mockShowConfirmationDialog = jest.fn();
const mockShowToast = jest.fn();

const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
};

jest.mock("../modals.js", () => ({
  showConfirmationDialog: mockShowConfirmationDialog,
}));

jest.mock("../toast.js", () => ({
  showToast: mockShowToast,
}));

jest.mock("../history.js", () => ({
  rememberDeletedEntries: jest.fn(),
  sortHistory: jest.fn(),
}));

jest.mock("../historyFilter.js", () => ({
  filterAndSortHistory: jest.fn(),
}));

jest.mock("../overlayManager.js", () => ({
  registerDismissibleOverlay: jest.fn(),
}));

jest.mock("../state.js", () => ({
  setHistoryData: jest.fn(),
  getHistoryData: jest.fn(() => []),
  state: {
    currentSearchQuery: "",
    currentSortOrder: "desc",
  },
  updateButtonState: jest.fn(),
}));

jest.mock("../i18n.js", () => ({
  t: jest.fn((key) => key),
}));

const setupDom = () => {
  document.body.innerHTML = `
    <div class="input-container">
      <div class="url-input-wrapper" id="url-input-wrapper">
        <input id="url" />
      </div>
    </div>
    <button id="download-button"><span class="button-text"></span></button>
    <button id="download-cancel"></button>
    <button id="open-history"></button>
    <div id="history-container">
      <div class="history-controls"></div>
      <div class="history-filters-row"></div>
      <div class="history-search-wrapper"></div>
      <i id="icon-filter-search"></i>
      <div id="history-bulk-bar" class="history-bulk-bar hidden"></div>
      <span id="history-selected-count"></span>
      <button id="history-clear-selection"></button>
      <button id="toggle-all-details"></button>
      <div id="history">
        <div class="log-entry" data-id="42" data-filepath="/tmp/test.mp4">
          <button class="history-row__menu-button"></button>
          <div class="text" data-filename="Test file" data-url="https://example.com/video"></div>
        </div>
      </div>
      <div id="history-empty"></div>
    </div>
    <input id="filter-input" />
    <button id="history-density-compact"></button>
    <button id="history-density-comfort"></button>
    <nav id="context-menu" style="display:none; position:fixed;">
      <ul role="menu">
        <li role="none">
          <button id="open-video" type="button" role="menuitem">Open video</button>
        </li>
        <li role="none">
          <button id="open-folder" type="button" role="menuitem">Open folder</button>
        </li>
        <li role="none">
          <button id="open-site" type="button" role="menuitem">Open site</button>
        </li>
        <li role="none">
          <button id="retry-download" type="button" role="menuitem">Retry</button>
        </li>
        <li role="none">
          <button id="delete-entry" type="button" role="menuitem">Delete entry</button>
        </li>
        <li role="none">
          <button id="delete-file" type="button" role="menuitem">Delete file</button>
        </li>
      </ul>
    </nav>
  `;

  global.window.electron = {
    invoke: jest.fn(async (channel) => {
      if (channel === "check-file-exists") return true;
      return null;
    }),
  };
  global.window.scrollTo = jest.fn();

  const retryTarget = document.getElementById("url-input-wrapper");
  retryTarget.getBoundingClientRect = jest.fn(() => ({
    top: 540,
    left: 0,
    width: 100,
    height: 40,
    right: 100,
    bottom: 580,
  }));
};

const openContextMenuOnEntry = async () => {
  const logEntry = document.querySelector(".log-entry");
  logEntry.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      pageX: 160,
      pageY: 120,
    }),
  );
  await flush();
};

describe("context menu UI", () => {
  beforeAll(() => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    jest.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterAll(() => {
    console.error.mockRestore();
    console.warn.mockRestore();
  });

  beforeEach(() => {
    jest.resetModules();
    setupDom();
    mockShowConfirmationDialog.mockReset();
    mockShowToast.mockReset();
  });

  test("opens and focuses first enabled menu item", async () => {
    const { initContextMenu } = await import("../contextMenu.js");
    initContextMenu();

    await openContextMenuOnEntry();

    expect(document.getElementById("context-menu").style.display).toBe("block");
    expect(document.activeElement).toBe(document.getElementById("open-video"));
  });

  test("ellipsis opens the same menu and preserves selection after closing", async () => {
    const { initContextMenu } = await import("../contextMenu.js");
    initContextMenu();
    const row = document.querySelector(".log-entry");
    row.classList.add("selected", "missing");
    const trigger = row.querySelector(".history-row__menu-button");
    trigger.click();
    await flush();
    expect(document.getElementById("open-video").hidden).toBe(true);
    expect(document.getElementById("retry-download").hidden).toBe(false);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    trigger.click();
    expect(row.classList.contains("selected")).toBe(true);
    expect(document.activeElement).toBe(trigger);
  });

  test("positions the menu from viewport coordinates when body is scrolled", async () => {
    const menu = document.getElementById("context-menu");
    menu.getBoundingClientRect = jest.fn(() => ({
      width: 230,
      height: 300,
    }));
    const { initContextMenu } = await import("../contextMenu.js");
    initContextMenu();

    const event = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: 600,
      clientY: 200,
    });
    Object.defineProperties(event, {
      pageX: { value: 1000 },
      pageY: { value: 800 },
    });
    document.querySelector(".log-entry").dispatchEvent(event);
    await flush();

    expect(menu.style.left).toBe("600px");
    expect(menu.style.top).toBe("200px");
  });

  test("supports ArrowUp/ArrowDown/Home/End keyboard navigation", async () => {
    const { initContextMenu } = await import("../contextMenu.js");
    initContextMenu();

    await openContextMenuOnEntry();
    const menu = document.getElementById("context-menu");

    menu.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
    );
    expect(document.activeElement).toBe(document.getElementById("open-folder"));

    menu.dispatchEvent(
      new KeyboardEvent("keydown", { key: "End", bubbles: true }),
    );
    expect(document.activeElement).toBe(document.getElementById("delete-file"));

    menu.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }),
    );
    expect(document.activeElement).toBe(
      document.getElementById("delete-entry"),
    );

    menu.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Home", bubbles: true }),
    );
    expect(document.activeElement).toBe(document.getElementById("open-video"));
  });

  test("runs action on Enter", async () => {
    const { initContextMenu } = await import("../contextMenu.js");
    initContextMenu();

    await openContextMenuOnEntry();
    const menu = document.getElementById("context-menu");
    const openSite = document.getElementById("open-site");
    openSite.focus();

    menu.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
    await flush();

    expect(window.electron.invoke).toHaveBeenCalledWith(
      "open-external-link",
      "https://example.com/video",
    );
  });

  test("closes menu on Escape", async () => {
    const { initContextMenu } = await import("../contextMenu.js");
    initContextMenu();

    await openContextMenuOnEntry();

    const menu = document.getElementById("context-menu");
    menu.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );

    expect(menu.style.display).toBe("none");
  });

  test("hides and does not execute unavailable menu items", async () => {
    window.electron.invoke.mockImplementation(async (channel) => {
      if (channel === "check-file-exists") return false;
      return null;
    });

    const { initContextMenu } = await import("../contextMenu.js");
    initContextMenu();

    await openContextMenuOnEntry();

    const openVideo = document.getElementById("open-video");
    expect(openVideo.hidden).toBe(true);
    expect(document.getElementById("delete-file").hidden).toBe(true);
    expect(document.getElementById("delete-entry").hidden).toBe(false);

    openVideo.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flush();

    expect(window.electron.invoke).not.toHaveBeenCalledWith(
      "open-last-video",
      "/tmp/test.mp4",
    );
  });

  test("removes a history entry without a confirmation modal", async () => {
    window.electron.invoke.mockImplementation(async (channel) => {
      if (channel === "check-file-exists") return true;
      if (channel === "load-history") return [];
      return true;
    });
    const { initContextMenu } = await import("../contextMenu.js");
    initContextMenu();

    await openContextMenuOnEntry();

    const menu = document.getElementById("context-menu");
    expect(menu.style.display).toBe("block");

    document
      .getElementById("delete-entry")
      .dispatchEvent(new MouseEvent("click", { bubbles: true }));

    await flush();
    expect(mockShowConfirmationDialog).not.toHaveBeenCalled();
    expect(menu.style.display).toBe("none");
  });

  test("retry scrolls to URL input and focuses it", async () => {
    jest.useFakeTimers();
    const { initContextMenu } = await import("../contextMenu.js");
    initContextMenu();

    await openContextMenuOnEntry();
    const forcePreviewEvents = [];
    document
      .getElementById("url")
      .addEventListener("force-preview", (event) =>
        forcePreviewEvents.push(event),
      );
    document
      .getElementById("retry-download")
      .dispatchEvent(new MouseEvent("click", { bubbles: true }));

    const url = document.getElementById("url");

    expect(url.value).toBe("https://example.com/video");
    expect(forcePreviewEvents[0]).toBeInstanceOf(CustomEvent);
    expect(forcePreviewEvents[0].detail).toEqual({ autoOpenQuality: true });
    expect(window.scrollTo).toHaveBeenCalledWith(
      expect.objectContaining({
        behavior: "smooth",
      }),
    );

    jest.runAllTimers();
    await flush();

    expect(document.activeElement).toBe(url);
    expect(url.selectionStart).toBe(0);
    expect(url.selectionEnd).toBe(url.value.length);
    jest.useRealTimers();
  });

  test("uses html-enabled toast after entry deletion", async () => {
    mockShowConfirmationDialog.mockResolvedValue(true);
    window.electron.invoke.mockImplementation(async (channel) => {
      if (channel === "check-file-exists") return true;
      if (channel === "load-history") {
        return [
          {
            id: 42,
            fileName: "Test file",
            filePath: "/tmp/test.mp4",
            sourceUrl: "https://example.com/video",
          },
        ];
      }
      if (channel === "save-history") return true;
      return null;
    });

    const { handleDeleteEntry } = await import("../contextMenu.js");
    const entry = document.querySelector(".log-entry");

    await handleDeleteEntry(entry);

    expect(mockShowToast).toHaveBeenCalledWith(
      expect.stringContaining(
        "history.toast.deletedEntry<br><strong>Test file</strong>.",
      ),
      "info",
      8000,
      null,
      expect.any(Function),
      true,
      { allowHtml: true },
    );
    const undo = mockShowToast.mock.calls.at(-1)[4];
    await undo();
    expect(window.electron.invoke).toHaveBeenCalledWith("save-history", [
      expect.objectContaining({ id: 42 }),
    ]);
  });

  test("deletes history entry when stored id is a string", async () => {
    mockShowConfirmationDialog.mockResolvedValue(true);
    const failedEntry = {
      id: "42",
      fileName: "Failed file",
      filePath: "",
      sourceUrl: "https://example.com/failed",
      downloadStatus: "failed",
    };
    window.electron.invoke.mockImplementation(async (channel, payload) => {
      if (channel === "check-file-exists") return false;
      if (channel === "load-history") return [failedEntry];
      if (channel === "save-history") {
        expect(payload).toEqual([]);
        return true;
      }
      return null;
    });

    const { handleDeleteEntry } = await import("../contextMenu.js");
    const entry = document.querySelector(".log-entry");

    await handleDeleteEntry(entry);

    expect(window.electron.invoke).toHaveBeenCalledWith("save-history", []);
    expect(mockShowToast).toHaveBeenCalledWith(
      expect.stringContaining("history.toast.deletedEntry"),
      "info",
      8000,
      null,
      expect.any(Function),
      true,
      { allowHtml: true },
    );
  });
});

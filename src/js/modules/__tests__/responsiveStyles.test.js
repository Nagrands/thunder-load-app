import fs from "node:fs";
import path from "node:path";

describe("application responsive contract", () => {
  const root = process.cwd();
  const variables = fs.readFileSync(
    path.join(root, "src/scss/abstracts/_variables.scss"),
    "utf8",
  );
  const adaptive = fs.readFileSync(
    path.join(root, "src/scss/responsive/_adaptive.scss"),
    "utf8",
  );
  const sidebar = fs.readFileSync(
    path.join(root, "src/scss/layout/_sidebar.scss"),
    "utf8",
  );
  const toolsStyles = fs.readFileSync(
    path.join(root, "src/scss/tab/_tools.scss"),
    "utf8",
  );
  const topBarTemplate = fs.readFileSync(
    path.join(root, "templates/partials/top-bar.njk"),
    "utf8",
  );
  const topBarStyles = fs.readFileSync(
    path.join(root, "src/scss/components/_topbar.scss"),
    "utf8",
  );
  const sidebarTemplate = fs.readFileSync(
    path.join(root, "templates/partials/sidebar.njk"),
    "utf8",
  );
  const layout = fs.readFileSync(
    path.join(root, "src/scss/components/_layout-ui.scss"),
    "utf8",
  );
  const history = fs.readFileSync(
    path.join(root, "src/scss/components/_history.scss"),
    "utf8",
  );
  const historyTemplate = fs.readFileSync(
    path.join(root, "templates/partials/main-view/history.njk"),
    "utf8",
  );
  const webControl = fs.readFileSync(
    path.join(root, "src/web-control/web-control.css"),
    "utf8",
  );

  test("defines the supported desktop viewport tiers", () => {
    expect(variables).toContain("$breakpoint-app-wide: 1180px");
    expect(variables).toContain("$breakpoint-app-compact: 1179px");
    expect(variables).toContain("$breakpoint-app-narrow: 960px");
    expect(variables).toContain("$breakpoint-app-dense: 840px");
    expect(variables).toContain("$breakpoint-app-zoom: 720px");
    expect(variables).toContain("$breakpoint-app-short: 620px");
    expect(variables).toContain("$breakpoint-app-low-height: 540px");
  });

  test("keeps one scroll owner and protects fixed shell space", () => {
    expect(adaptive).toContain("height: 100dvh");
    expect(adaptive).toContain("overflow-y: auto");
    expect(adaptive).toContain("overflow-x: hidden");
    expect(adaptive).toContain("--sidebar-safe-space");
  });

  test("preserves the original desktop content density", () => {
    const baseContract = adaptive.slice(
      0,
      adaptive.indexOf("@media (max-width: variables.$breakpoint-app-compact)"),
    );
    const compactContract = adaptive.slice(
      adaptive.indexOf("@media (max-width: variables.$breakpoint-app-compact)"),
      adaptive.indexOf("@media (max-width: variables.$breakpoint-app-narrow)"),
    );

    expect(baseContract).not.toContain("padding-inline");
    expect(baseContract).not.toContain("width: min(100%, 940px)");
    expect(compactContract).not.toContain(".tab-hero__content");
    expect(compactContract).not.toContain("width: min(100%, 960px)");
    expect(adaptive).toContain(
      "@media (max-width: variables.$breakpoint-app-dense)",
    );
    expect(adaptive).toContain("body:not(.is-mac) .window-controls button");
  });

  test("keeps the tab list and app actions in the draggable top bar", () => {
    expect(topBarTemplate).toContain("partials/sidebar.njk");
    expect(sidebarTemplate).toContain('id="sidebar-tab-nav"');
    expect(sidebarTemplate).toContain('id="sidebar-open-settings"');
    expect(sidebarTemplate).toContain('id="dl-tools-action"');
    expect(sidebarTemplate).not.toContain('id="app-sidebar-toggle"');
    expect(sidebar).toContain("-webkit-app-region:");
    expect(topBarStyles).toContain("-webkit-app-region: drag");
    expect(layout).not.toContain("var(--app-sidebar-width");
    expect(toolsStyles).toContain(".tools-sidebar__navigation.is-open");
  });

  test("uses compact downloader spacing while keeping quick actions available", () => {
    expect(adaptive).toContain("@media (max-width: 900px)");
    expect(adaptive).toContain("--topbar-safe-space: 76px;");

    expect(adaptive).toContain(".downloader-view .url-input-main");
    expect(adaptive).toContain(".downloader-view .downloads-toolbar__actions");
    expect(adaptive).toContain(".downloader-view #open-history");
    expect(adaptive).toContain("@media (max-width: 560px)");
  });

  test("keeps the History bulk toolbar compact and icon-only", () => {
    expect(history).toContain(".history-bulk-bar {");
    // expect(history).toContain("padding: 5px 6px");
    expect(history).toContain("width: 30px");
    expect(history).toContain("height: 30px");
    expect(history).toContain("flex-wrap: nowrap");
    expect(history).toContain(".history-bulk-icon-button {");
    expect(history).toContain(".history-bulk-action__label {");
    expect(history).toContain("white-space: nowrap");

    [
      "history-clear-selection",
      "history-export-selected-json",
      "history-export-selected-csv",
      "delete-selected",
    ].forEach((id) => {
      const buttonStart = historyTemplate.indexOf(`id="${id}"`);
      const buttonEnd = historyTemplate.indexOf("</button>", buttonStart);
      const buttonMarkup = historyTemplate.slice(buttonStart, buttonEnd);

      expect(buttonStart).toBeGreaterThan(-1);
      expect(buttonEnd).toBeGreaterThan(buttonStart);
      expect(buttonMarkup).toMatch(/data-bs-toggle="tooltip"|data-hint=/);
      expect(buttonMarkup).toMatch(/data-i18n-title=|data-i18n-hint=/);
      expect(buttonMarkup).toContain("data-i18n-aria=");
      expect(buttonMarkup).toContain("history-bulk-action__label");
    });
  });

  test("preserves two-column Web Control fields until phone width", () => {
    expect(webControl).toContain("@media (max-width: 720px)");
    expect(webControl).toContain(
      ".compact-quality-panel {\n    grid-template-columns: repeat(2, minmax(0, 1fr));",
    );
    expect(webControl).toContain("@media (max-width: 420px)");
    expect(webControl).toContain("padding-bottom: env(safe-area-inset-bottom");
    expect(webControl).toContain("width: max(100%, 44px)");
    expect(webControl).toContain("height: max(100%, 44px)");
  });
});

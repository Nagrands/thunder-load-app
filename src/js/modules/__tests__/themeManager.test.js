describe("themeManager", () => {
  beforeEach(() => {
    jest.resetModules();
    localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
    document.documentElement.removeAttribute("data-holiday-theme");
  });

  afterEach(() => {
    require("../holidaySnowfall.js").stopHolidaySnowfall();
  });

  test("falls back from removed light theme to dark", () => {
    localStorage.setItem("theme", "light");
    const { getTheme, initializeTheme } = require("../themeManager.js");

    expect(getTheme()).toBe("dark");
    expect(localStorage.getItem("theme")).toBe("dark");

    initializeTheme();
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
  });

  test("activates automatically from December 1 through January 14", () => {
    const {
      applyHolidayTheme,
      getHolidaySeasonId,
    } = require("../themeManager.js");
    const date = (year, month, day) => new Date(year, month - 1, day, 12);

    expect(getHolidaySeasonId(date(2026, 11, 30))).toBe("");
    expect(getHolidaySeasonId(date(2026, 12, 1))).toBe("2026");
    expect(getHolidaySeasonId(date(2027, 1, 14))).toBe("2026");
    expect(getHolidaySeasonId(date(2027, 1, 15))).toBe("");
    expect(applyHolidayTheme(date(2026, 12, 15))).toBe(true);
    expect(document.documentElement.getAttribute("data-holiday-theme")).toBe(
      "active",
    );
  });

  test("remembers a manual theme choice for the remainder of the season", () => {
    const {
      applyHolidayTheme,
      dismissHolidayTheme,
    } = require("../themeManager.js");
    const date = new Date(2026, 11, 15, 12);

    expect(dismissHolidayTheme(date)).toBe(true);
    expect(applyHolidayTheme(date)).toBe(false);
    expect(document.documentElement.hasAttribute("data-holiday-theme")).toBe(
      false,
    );
  });

  test("does not replace the saved theme with the seasonal overlay", () => {
    localStorage.setItem("theme", "emerald");
    const {
      initializeTheme,
      stopHolidayThemeRefresh,
    } = require("../themeManager.js");

    initializeTheme(new Date(2026, 11, 15, 12));

    expect(document.documentElement.getAttribute("data-theme")).toBe("emerald");
    expect(document.documentElement.getAttribute("data-holiday-theme")).toBe(
      "active",
    );
    stopHolidayThemeRefresh();
  });
});

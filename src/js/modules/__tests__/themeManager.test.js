describe("themeManager", () => {
  beforeEach(() => {
    jest.resetModules();
    localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
  });

  test("falls back from removed light theme to dark", () => {
    localStorage.setItem("theme", "light");
    const { getTheme, initializeTheme } = require("../themeManager.js");

    expect(getTheme()).toBe("dark");
    expect(localStorage.getItem("theme")).toBe("dark");

    initializeTheme();
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
  });

  test("keeps the saved theme across New Year without scheduling a refresh", () => {
    jest.useFakeTimers();
    try {
      jest.setSystemTime(new Date(2026, 11, 31, 23, 59));
      localStorage.setItem("theme", "emerald");
      const { initializeTheme } = require("../themeManager.js");
      initializeTheme();
      expect(jest.getTimerCount()).toBe(0);
      jest.advanceTimersByTime(120_000);
      expect(document.documentElement.dataset.theme).toBe("emerald");
      expect(localStorage.getItem("theme")).toBe("emerald");
    } finally {
      jest.useRealTimers();
    }
  });
});

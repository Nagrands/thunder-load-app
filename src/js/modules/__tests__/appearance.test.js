import { initAppearance } from "../appearance.js";

jest.mock("../i18n.js", () => ({ t: (key) => key }));
jest.mock("../themeManager.js", () => ({ dismissHolidayTheme: jest.fn() }));

const root = document.documentElement;
const originalMatchMedia = window.matchMedia;
const system = { matches: true, addEventListener: jest.fn() };
const choice = (value) =>
  document.querySelector(`[data-key][value="${value}"]`);

beforeAll(() => {
  localStorage.clear();
  localStorage.setItem("appearanceMode", "system");
  localStorage.setItem("appearanceAccent", "teal");
  window.matchMedia = () => system;
  document.body.innerHTML =
    '<div data-appearance></div><button id="reset-theme"></button>';
  root.dataset.theme = "midnight";
  require("../../appearanceBoot.js");
  expect(root.dataset.mode).toBe("light");
  expect(root.dataset.accent).toBe("teal");
  initAppearance();
});

afterAll(() => {
  window.matchMedia = originalMatchMedia;
  localStorage.clear();
});

test.each(["purple", "blue", "teal", "amber", "pink"])(
  "preserves %s across system changes without leaking inline colors",
  (accent) => {
    const [, sync] = system.addEventListener.mock.calls[0];
    choice("system").click();
    choice(accent).click();
    system.matches = false;
    sync();
    expect(root.dataset.mode).toBe("dark");
    expect(root.dataset.accent).toBeUndefined();
    expect(root.style.getPropertyValue("--color-accent-rgb")).toBe(
      choice(accent).style.getPropertyValue("--sample"),
    );
    system.matches = true;
    sync();
    expect(root.dataset.mode).toBe("light");
    expect(root.dataset.accent).toBe(accent);
    expect(root.style.getPropertyValue("--color-accent")).toBe("");
    expect(root.style.getPropertyValue("--color-accent-rgb")).toBe("");
    expect(choice(accent).getAttribute("aria-pressed")).toBe("true");
    expect(choice("system").getAttribute("aria-pressed")).toBe("true");
    expect(localStorage.getItem("appearanceAccent")).toBe(accent);
  },
);

test("reset restores the underlying palette and light has its own default", () => {
  choice("amber").click();
  document.querySelector("#reset-theme").click();
  expect(root.dataset.mode).toBe("dark");
  expect(root.style.getPropertyValue("--color-accent")).toBe("");
  expect(choice("amber").getAttribute("aria-pressed")).toBe("false");
  choice("light").click();
  expect(root.dataset.accent).toBe("purple");
  expect(choice("purple").getAttribute("aria-pressed")).toBe("true");
  expect(localStorage.getItem("appearanceAccent")).toBeNull();
});

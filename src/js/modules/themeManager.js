import { syncHolidaySnowfall } from "./holidaySnowfall.js";

// src/js/modules/themeManager.js

const THEME_KEY = "theme";
const THEME_CYCLE = ["dark", "midnight", "emerald", "sunset", "violet"];
const FALLBACK_THEME = THEME_CYCLE[0];
const HOLIDAY_DISMISSED_SEASON_KEY = "holidayThemeDismissedSeason";
const HOLIDAY_ATTRIBUTE = "data-holiday-theme";
const HOLIDAY_REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000;
let holidayRefreshTimer = null;

function normalizeTheme(theme) {
  return THEME_CYCLE.includes(theme) ? theme : FALLBACK_THEME;
}

function getHolidaySeasonId(date = new Date()) {
  const month = date.getMonth();
  const day = date.getDate();
  if (month === 11 && day >= 1) return String(date.getFullYear());
  if (month === 0 && day <= 14) return String(date.getFullYear() - 1);
  return "";
}

function applyHolidayTheme(date = new Date()) {
  const root = document.documentElement;
  const seasonId = getHolidaySeasonId(date);
  const dismissedSeason = localStorage.getItem(HOLIDAY_DISMISSED_SEASON_KEY);
  const active = Boolean(seasonId && dismissedSeason !== seasonId);
  if (active) root.setAttribute(HOLIDAY_ATTRIBUTE, "active");
  else root.removeAttribute(HOLIDAY_ATTRIBUTE);
  syncHolidaySnowfall();
  return active;
}

function dismissHolidayTheme(date = new Date()) {
  const seasonId = getHolidaySeasonId(date);
  if (!seasonId) return false;
  localStorage.setItem(HOLIDAY_DISMISSED_SEASON_KEY, seasonId);
  document.documentElement.removeAttribute(HOLIDAY_ATTRIBUTE);
  syncHolidaySnowfall();
  return true;
}

function scheduleHolidayThemeRefresh() {
  if (holidayRefreshTimer !== null) clearTimeout(holidayRefreshTimer);
  const now = new Date();
  const nextMidnight = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
  );
  const delay = Math.min(
    HOLIDAY_REFRESH_INTERVAL_MS,
    Math.max(1000, nextMidnight.getTime() - now.getTime()),
  );
  holidayRefreshTimer = setTimeout(() => {
    applyHolidayTheme();
    scheduleHolidayThemeRefresh();
  }, delay);
}

/** Sets a theme manually or cycles through the available themes. */
function toggleTheme(theme) {
  const newTheme =
    normalizeTheme(theme) ||
    (() => {
      const current = normalizeTheme(localStorage.getItem(THEME_KEY));
      const index = THEME_CYCLE.indexOf(current);
      const nextIndex = index === -1 ? 0 : (index + 1) % THEME_CYCLE.length;
      return THEME_CYCLE[nextIndex];
    })();
  document.documentElement.setAttribute("data-theme", newTheme);
  localStorage.setItem(THEME_KEY, newTheme);
  dismissHolidayTheme();
  return newTheme;
}

/** Gets the user's saved color theme. */
function getTheme() {
  const theme = normalizeTheme(localStorage.getItem(THEME_KEY));
  localStorage.setItem(THEME_KEY, theme);
  return theme;
}

/** Applies the saved color theme and the current seasonal overlay. */
function initializeTheme(date = new Date()) {
  const savedTheme = getTheme();
  document.documentElement.setAttribute("data-theme", savedTheme);
  applyHolidayTheme(date);
  scheduleHolidayThemeRefresh();
}

function stopHolidayThemeRefresh() {
  if (holidayRefreshTimer !== null) clearTimeout(holidayRefreshTimer);
  holidayRefreshTimer = null;
}

export {
  applyHolidayTheme,
  dismissHolidayTheme,
  getHolidaySeasonId,
  toggleTheme,
  getTheme,
  initializeTheme,
  stopHolidayThemeRefresh,
};

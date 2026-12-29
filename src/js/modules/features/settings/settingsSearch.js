import { t } from "../../i18n.js";

const ITEM_SELECTOR = [
  "[data-settings-search-item]",
  ".settings-card",
  "[data-appearance] > div",
  ".settings-control",
  ".shortcut-editor__row",
].join(",");

const TITLE_SELECTOR = [
  "summary > span[data-i18n]",
  ".settings-advanced__copy strong",
  "label[data-settings-search-item] > span",
  "label[for='settings-sidebar-history-count']",
  "[data-appearance] > div > strong",
  ".settings-card__title",
  ".settings-control__meta strong",
  ".settings-choice__meta strong",
  ".shortcut-editor__name",
  ".settings-control-group__title",
  ".settings-control label > span:not(.settings-control__meta, .settings-choice__meta)",
  "h3",
  "h4",
].join(",");

const DESCRIPTION_SELECTOR = [
  ".settings-card__desc",
  ".settings-control__meta small",
  ".settings-choice__meta small",
  ".shortcut-editor__description",
  "p",
].join(",");

function normalizeSearchText(value) {
  return String(value || "")
    .normalize("NFKD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function getDirectMatch(root, selector) {
  if (!(root instanceof HTMLElement)) return null;
  if (root.matches(selector)) return root;
  return root.querySelector(selector);
}

function getCategoryLabel(pane) {
  const tabId = pane?.getAttribute("aria-labelledby");
  const tab = tabId ? document.getElementById(tabId) : null;
  return String(tab?.textContent || "").trim();
}

function createSearchEntry(node, index) {
  const pane = node.closest(".tab-pane");
  // Container cards must not shadow the first control inside them.
  if (node.matches(".settings-card--downloader, .settings-card--web-control"))
    return null;
  const titleNode = getDirectMatch(node, TITLE_SELECTOR);
  const descriptionNode = getDirectMatch(node, DESCRIPTION_SELECTOR);
  const title = String(titleNode?.textContent || "")
    .replace(/\s+/g, " ")
    .trim();
  const description = String(descriptionNode?.textContent || "")
    .replace(/\s+/g, " ")
    .trim();
  const category = getCategoryLabel(pane);
  if (!pane?.id || !title) return null;

  const explicitId = node.dataset.settingsSearchId || node.id;
  const id = explicitId || `${pane.id}-${index + 1}`;
  node.dataset.settingsSearchId = id;
  return {
    id,
    node,
    paneId: pane.id,
    title,
    description: description === title ? "" : description,
    category,
    searchable: normalizeSearchText([title, description, category].join(" ")),
  };
}

function appendHighlightedText(root, value, query) {
  const source = String(value || "");
  const normalizedQuery = normalizeSearchText(query);
  if (!normalizedQuery) {
    root.append(document.createTextNode(source));
    return;
  }

  const normalizedSource = normalizeSearchText(source);
  const matchIndex = normalizedSource.indexOf(normalizedQuery);
  if (matchIndex < 0) {
    root.append(document.createTextNode(source));
    return;
  }

  const before = source.slice(0, matchIndex);
  const match = source.slice(matchIndex, matchIndex + normalizedQuery.length);
  const after = source.slice(matchIndex + normalizedQuery.length);
  root.append(document.createTextNode(before));
  const mark = document.createElement("mark");
  mark.textContent = match;
  root.append(mark, document.createTextNode(after));
}

function focusSearchTarget(target) {
  const focusable = target.matches(
    "summary, button, input, select, textarea, [tabindex]:not([tabindex='-1'])",
  )
    ? target
    : target.querySelector(
        "summary, button, input, select, textarea, [tabindex]:not([tabindex='-1'])",
      );
  if (focusable instanceof HTMLElement) {
    focusable.focus({ preventScroll: true });
    return;
  }
  target.setAttribute("tabindex", "-1");
  target.focus({ preventScroll: true });
  target.addEventListener(
    "blur",
    () => {
      if (target.getAttribute("tabindex") === "-1") {
        target.removeAttribute("tabindex");
      }
    },
    { once: true },
  );
}

export function initSettingsSearch({
  root,
  activateCategory,
  renderIcons = () => {},
} = {}) {
  const input = root?.querySelector("#settings-search-input");
  const clearButton = root?.querySelector("#settings-search-clear");
  const results = root?.querySelector("#settings-search-results");
  const live = root?.querySelector("#settings-search-live");
  if (!input || !clearButton || !results || !live) return null;

  const toggle = root.querySelector("#settings-search-toggle");
  const panel = root.querySelector("#settings-search");
  const isOpen = () => !!panel && !panel.hidden;
  const collapse = ({ restore = false } = {}) => {
    closeResults();
    if (!panel) return;
    panel.hidden = true;
    toggle?.setAttribute("aria-expanded", "false");
    clear();
    if (restore) toggle?.focus();
  };
  const open = () => {
    if (panel) panel.hidden = false;
    toggle?.setAttribute("aria-expanded", "true");
    rebuild();
    input.focus();
    input.select();
  };
  const toggleSearch = () => (isOpen() ? collapse({ restore: true }) : open());

  let entries = [];
  let matches = [];
  let activeIndex = -1;

  const closeResults = () => {
    results.hidden = true;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
    activeIndex = -1;
  };

  const announce = (message) => {
    live.textContent = "";
    queueMicrotask(() => {
      live.textContent = message;
    });
  };

  const rebuild = () => {
    const seen = new Set();
    entries = Array.from(root.querySelectorAll(ITEM_SELECTOR))
      .map(createSearchEntry)
      .filter(Boolean)
      .filter((entry) => {
        const key = `${entry.paneId}:${normalizeSearchText(entry.title)}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
  };

  const syncActiveOption = (nextIndex) => {
    if (!matches.length) return;
    activeIndex = Math.max(0, Math.min(matches.length - 1, nextIndex));
    Array.from(results.children).forEach((option, index) => {
      const active = index === activeIndex;
      option.classList.toggle("is-active", active);
      option.setAttribute("aria-selected", String(active));
      if (active) {
        input.setAttribute("aria-activedescendant", option.id);
        option.scrollIntoView?.({ block: "nearest" });
      }
    });
  };

  const selectEntry = (entry) => {
    if (!entry) return;
    collapse();
    activateCategory?.(entry.paneId);
    const group = entry.node.closest("details");
    if (group) group.open = true;
    // A cookie source is user-controlled. Searching must never change it.
    const unavailable = entry.node.matches(".settings-cookies-row[hidden]");
    const target = unavailable
      ? root.querySelector("#settings-ytdlp-cookies-mode-trigger") || entry.node
      : entry.node;
    // A closed <details> can still suppress focus during its first layout.
    // Wait for the revealed controls, without stealing focus after another action.
    const start = performance.now();
    const previous = document.activeElement;
    const reveal = () => {
      if (
        document.activeElement !== previous &&
        document.activeElement !== document.body
      )
        return;
      if (
        group &&
        target.checkVisibility?.() === false &&
        performance.now() - start < 400
      ) {
        requestAnimationFrame(reveal);
        return;
      }
      if ((group && !group.open) || target.closest("[hidden], [inert]")) return;
      target.scrollIntoView?.({ behavior: "instant", block: "center" });
      target.classList.remove("is-search-target");
      void target.offsetWidth;
      target.classList.add("is-search-target");
      setTimeout(() => target.classList.remove("is-search-target"), 950);
      focusSearchTarget(target);
    };
    requestAnimationFrame(reveal);
  };

  const render = () => {
    const query = normalizeSearchText(input.value);
    clearButton.hidden = !query;
    results.replaceChildren();
    if (!query) {
      matches = [];
      closeResults();
      live.textContent = "";
      return;
    }

    matches = entries
      .filter((entry) => entry.searchable.includes(query))
      .slice(0, 20);

    if (!matches.length) {
      input.removeAttribute("aria-activedescendant");
      const empty = document.createElement("div");
      empty.className = "settings-search-results__empty";
      empty.textContent = t("settings.search.empty");
      results.append(empty);
      results.hidden = false;
      input.setAttribute("aria-expanded", "true");
      announce(t("settings.search.count", { count: 0 }));
      return;
    }

    matches.forEach((entry, index) => {
      const option = document.createElement("div");
      option.id = `settings-search-result-${index}`;
      option.className = "settings-search-result";
      option.role = "option";
      option.setAttribute("aria-selected", "false");

      const icon = document.createElement("span");
      icon.className = "settings-search-result__icon";
      icon.setAttribute("aria-hidden", "true");
      const iconNode = document.createElement("i");
      iconNode.dataset.lucide = "corner-down-right";
      icon.append(iconNode);

      const copy = document.createElement("span");
      copy.className = "settings-search-result__copy";
      const title = document.createElement("strong");
      appendHighlightedText(title, entry.title, input.value);
      const meta = document.createElement("small");
      meta.textContent = entry.description
        ? `${entry.category} · ${entry.description}`
        : entry.category;
      copy.append(title, meta);
      option.append(icon, copy);
      option.addEventListener("pointerdown", (event) => event.preventDefault());
      option.addEventListener("click", () => selectEntry(entry));
      option.addEventListener("pointermove", () => syncActiveOption(index));
      results.append(option);
    });

    results.hidden = false;
    input.setAttribute("aria-expanded", "true");
    renderIcons(results);
    syncActiveOption(0);
    announce(t("settings.search.count", { count: matches.length }));
  };

  const clear = ({ focus = false } = {}) => {
    input.value = "";
    render();
    if (focus) input.focus();
  };

  const handleKeydown = (event) => {
    if (event.key === "Escape" && !results.hidden) {
      event.preventDefault();
      event.stopPropagation();
      closeResults();
      return;
    }
    if (!matches.length || results.hidden) return;
    const targets = {
      ArrowDown: activeIndex + 1 >= matches.length ? 0 : activeIndex + 1,
      ArrowUp: activeIndex <= 0 ? matches.length - 1 : activeIndex - 1,
      Home: 0,
      End: matches.length - 1,
    };
    if (event.key in targets) {
      event.preventDefault();
      syncActiveOption(targets[event.key]);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      selectEntry(matches[Math.max(0, activeIndex)]);
    }
  };

  const handleDocumentPointer = (event) => {
    if (event.target.closest(".settings-search, #settings-search-toggle"))
      return;
    if (isOpen()) collapse();
    else closeResults();
  };
  const handleI18nChanged = () => {
    rebuild();
    render();
  };
  const handleIndexInvalidated = () => {
    rebuild();
    if (input.value.trim()) render();
  };

  toggle?.addEventListener("click", toggleSearch);
  input.addEventListener("input", render);
  input.addEventListener("keydown", handleKeydown);
  clearButton.addEventListener("click", () => clear({ focus: true }));
  document.addEventListener("pointerdown", handleDocumentPointer);
  window.addEventListener("i18n:changed", handleI18nChanged);
  window.addEventListener(
    "settings:search-index-invalidated",
    handleIndexInvalidated,
  );
  rebuild();

  return {
    rebuild,
    open,
    collapse,
    isOpen,
    clear,
    closeResults,
    isResultsOpen: () => !results.hidden,
    dispose() {
      toggle?.removeEventListener("click", toggleSearch);
      input.removeEventListener("input", render);
      input.removeEventListener("keydown", handleKeydown);
      document.removeEventListener("pointerdown", handleDocumentPointer);
      window.removeEventListener("i18n:changed", handleI18nChanged);
      window.removeEventListener(
        "settings:search-index-invalidated",
        handleIndexInvalidated,
      );
    },
  };
}

export const __test = {
  appendHighlightedText,
  normalizeSearchText,
};

import { t } from "./i18n.js";

let menuInstanceCounter = 0;

function getFocusableItems(menu) {
  return Array.from(
    menu.querySelectorAll('[role="menuitem"]:not([hidden]):not([disabled])'),
  );
}

function positionMenu(menu, root, point = {}) {
  const bounds = root.getBoundingClientRect();
  const menuBounds = menu.getBoundingClientRect();
  const menuWidth = menu.offsetWidth || menuBounds.width;
  const menuHeight = menu.offsetHeight || menuBounds.height;
  const left = Math.max(
    8,
    Math.min(
      (point.x ?? bounds.left) - bounds.left,
      bounds.width - menuWidth - 8,
    ),
  );
  const top = Math.max(
    8,
    Math.min(
      (point.y ?? bounds.top) - bounds.top,
      bounds.height - menuHeight - 8,
    ),
  );
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
}

function positionViewportMenu(menu, trigger) {
  const anchor = trigger.getBoundingClientRect();
  const gap = 6;
  const edge = 8;
  const width = menu.offsetWidth;
  const height = menu.offsetHeight;
  const below = anchor.bottom + gap;
  const above = anchor.top - gap - height;
  const maxTop = window.innerHeight - height - edge;
  const top = below <= maxTop ? below : above;
  const left = Math.min(anchor.right - width, window.innerWidth - width - edge);
  menu.style.left = `${Math.max(edge, left)}px`;
  menu.style.top = `${Math.max(edge, Math.min(top, maxTop))}px`;
}

function createActionMenu({
  root,
  viewport = false,
  items = [],
  className = "action-menu",
  dataUi = "action-menu",
  headerKey = "",
  header = "",
  resolveHeader,
  onAction,
  resolveItemState,
  renderIcon,
} = {}) {
  if (!(root instanceof HTMLElement)) {
    throw new TypeError("createActionMenu requires an HTMLElement root");
  }
  const instanceId = `${String(dataUi || "action-menu").replace(
    /[^a-z0-9_-]+/gi,
    "-",
  )}-${++menuInstanceCounter}`;
  const menu = document.createElement("div");
  menu.className = className;
  menu.id = instanceId;
  menu.dataset.ui = dataUi;
  menu.setAttribute("role", "menu");
  menu.hidden = true;

  const headerText = headerKey ? t(headerKey) : header;
  let headerLabel = null;
  if (headerText) {
    const headerElement = document.createElement("div");
    headerElement.className = "action-menu__header";
    headerElement.id = `${instanceId}-title`;
    headerElement.setAttribute("role", "presentation");
    headerLabel = document.createElement("span");
    headerLabel.className = "action-menu__header-label";
    if (headerKey) headerLabel.dataset.i18n = headerKey;
    headerLabel.textContent = headerText;
    headerElement.appendChild(headerLabel);
    menu.appendChild(headerElement);
    menu.setAttribute("aria-labelledby", headerElement.id);
  }

  items.forEach((item) => {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.action = item.id;
    if (item.dataAttribute) button.setAttribute(item.dataAttribute, item.id);
    button.setAttribute("role", "menuitem");
    if (item.danger) button.classList.add("is-danger");
    button.innerHTML = renderIcon?.(item) || "";
    const labelElement = document.createElement("span");
    labelElement.className = "action-menu__label";
    if (item.labelKey) {
      labelElement.dataset.i18n = item.labelKey;
      labelElement.textContent = t(item.labelKey);
    } else {
      labelElement.textContent = item.label || item.id;
    }
    const descriptionText = item.descriptionKey
      ? t(item.descriptionKey)
      : item.description;
    if (descriptionText) {
      const descriptionElement = document.createElement("span");
      descriptionElement.className = "action-menu__description";
      descriptionElement.id = `${instanceId}-${item.id}-description`;
      if (item.descriptionKey) {
        descriptionElement.dataset.i18n = item.descriptionKey;
      }
      descriptionElement.textContent = descriptionText;
      button.setAttribute("aria-describedby", descriptionElement.id);
      const copy = document.createElement("span");
      copy.className = "action-menu__copy";
      copy.append(labelElement, descriptionElement);
      button.appendChild(copy);
    } else {
      button.appendChild(labelElement);
    }
    menu.appendChild(button);
  });
  if (viewport) {
    menu.setAttribute("popover", "manual");
    document.body.appendChild(menu);
  } else {
    root.appendChild(menu);
  }

  let context = null;
  let trigger = null;

  function handleViewportChange(event) {
    if (event.target === menu) return;
    close();
  }

  function close({ restoreFocus = false } = {}) {
    if (menu.hidden) return;
    if (viewport) {
      window.removeEventListener("scroll", handleViewportChange, true);
      window.removeEventListener("resize", handleViewportChange);
      menu.hidePopover?.();
    }
    menu.hidden = true;
    menu.removeAttribute("style");
    if (restoreFocus) trigger?.focus?.();
    trigger = null;
    context = null;
  }

  function open(nextContext, nextTrigger, point = {}) {
    close();
    context = nextContext;
    trigger = nextTrigger;
    if (headerLabel) {
      headerLabel.textContent = resolveHeader?.(context) || headerText;
      headerLabel.removeAttribute("data-i18n");
    }
    items.forEach((item) => {
      const button = menu.querySelector(`[data-action="${item.id}"]`);
      const state = resolveItemState?.(item, context) || {};
      button.hidden = Boolean(state.hidden);
      button.disabled = Boolean(state.disabled);
      button.setAttribute("aria-disabled", String(Boolean(state.disabled)));
      const labelKey = state.labelKey || item.labelKey;
      const label = labelKey
        ? t(labelKey)
        : state.label || item.label || item.id;
      const labelElement = button.querySelector(".action-menu__label");
      if (labelElement) {
        labelElement.textContent = label;
        if (labelKey) labelElement.dataset.i18n = labelKey;
      }
      button.setAttribute("aria-label", label);
    });
    menu.hidden = false;
    if (viewport) {
      menu.showPopover?.();
      positionViewportMenu(menu, trigger);
      window.addEventListener("scroll", handleViewportChange, true);
      window.addEventListener("resize", handleViewportChange);
    } else {
      positionMenu(menu, root, point);
    }
    getFocusableItems(menu)[0]?.focus({ preventScroll: true });
  }

  function handleDocumentClick(event) {
    const item = event.target.closest?.("[data-action]");
    if (item && menu.contains(item)) {
      if (item.hidden || item.disabled) return;
      const action = item.dataset.action;
      const actionContext = context;
      close();
      void onAction?.(action, actionContext);
      return;
    }
    const eventPath = event.composedPath?.() || [];
    const clickedTrigger =
      Boolean(trigger) &&
      (eventPath.includes(trigger) || trigger.contains?.(event.target));
    if (!menu.hidden && !menu.contains(event.target) && !clickedTrigger) {
      close();
    }
  }

  function handleKeydown(event) {
    if (menu.hidden) return;
    if (event.key === "Escape") {
      event.preventDefault();
      close({ restoreFocus: true });
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const available = getFocusableItems(menu);
    if (!available.length) return;
    const current = available.indexOf(document.activeElement);
    const index =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? available.length - 1
          : (current +
              (event.key === "ArrowDown" ? 1 : -1) +
              available.length) %
            available.length;
    available[index]?.focus();
  }

  document.addEventListener("click", handleDocumentClick);
  menu.addEventListener("keydown", handleKeydown);

  return {
    element: menu,
    open,
    close,
    dispose() {
      close();
      document.removeEventListener("click", handleDocumentClick);
      menu.removeEventListener("keydown", handleKeydown);
      menu.remove();
    },
  };
}

export { createActionMenu, getFocusableItems, positionMenu };

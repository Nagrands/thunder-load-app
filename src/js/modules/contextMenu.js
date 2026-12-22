/**
 * @file contextMenu.js
 * @description
 * Provides right-click context menu functionality for history log entries
 * in the Thunder application.
 *
 * Responsibilities:
 *  - Show and position a custom context menu near the mouse cursor
 *  - Enable or disable menu items based on file existence
 *  - Handle context menu actions:
 *      • Open video
 *      • Open containing folder
 *      • Open original site
 *      • Delete history entry (with confirmation)
 *      • Delete file from disk (with confirmation)
 *      • Retry download
 *  - Keep track of currently selected log entry
 *  - Synchronize UI state after modifications (history, counts, sorting, toasts)
 *  - Integrate with Electron main process through IPC invokes
 *
 * Exports:
 *  - initContextMenu — initializes menu and history event listeners
 *  - handleDeleteEntry — removes entry from DOM and history (with confirmation)
 */

// src/js/modules/contextMenu.js

import { setHistoryData, getHistoryData } from "./state.js";
import { filterAndSortHistory } from "./historyFilter.js";
import { urlInput, downloadButton } from "./domElements.js";
import { history, historyContainer, contextMenu } from "./domElements.js";
import { showToast } from "./toast.js";
import { showConfirmationDialog as showConfirmationModal } from "./modals.js";
import { rememberDeletedEntries, sortHistory } from "./history.js";
import { state, updateButtonState } from "./state.js";
import { t } from "./i18n.js";
import { registerDismissibleOverlay } from "./overlayManager.js";
import { focusUrlInputAfterRetry } from "./retryFocus.js";
import {
  loadHistoryEntries,
  saveHistoryEntries,
} from "./features/history/repositoryClient.js";
import {
  getHistoryCommandByContextId,
  isHistoryCommandAvailable,
} from "./features/history/commandRegistry.js";

/**
 * Текущий выбранный элемент истории
 */
let currentLogEntry = null;
let menuRequest = 0;
let contextMenuInitialized = false;
const HISTORY_ENTRY_UNDO_MS = 8000;
const HISTORY_PREVIEW_CLEANUP_MS = 8500;
const CONTEXT_MENU_VIEWPORT_MARGIN = 10;

const escapeHtml = (value = "") =>
  String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
let lastFocusedElement = null;

function getMenuItems() {
  if (!contextMenu) return [];
  return [...contextMenu.querySelectorAll("button[role='menuitem']")];
}

function getEnabledMenuItems() {
  return getMenuItems().filter((item) => !item.hidden && !item.disabled);
}

function setMenuItemAvailable(item, available) {
  if (!item) return;
  item.hidden = !available;
  item.disabled = false;
  item.setAttribute("aria-hidden", available ? "false" : "true");
  item.setAttribute("aria-disabled", "false");
}

function focusMenuItem(item) {
  if (!item || item.disabled) return;
  item.focus({ preventScroll: true });
}

function focusFirstEnabledMenuItem() {
  const first = getEnabledMenuItems()[0];
  focusMenuItem(first);
}

function getEntryData(logEntry) {
  if (!logEntry) return {};
  const textEl = logEntry.querySelector(".text");
  const data = logEntry.dataset || {};
  const textData = textEl?.dataset || {};
  const take = (key) => data[key] || textData[key] || "";
  const dateTime =
    take("datetime") ||
    textEl?.querySelector?.(".date-time")?.textContent?.trim() ||
    logEntry.querySelector(".date-time")?.textContent?.trim() ||
    "";
  const quality =
    take("quality") ||
    logEntry.querySelector(".quality")?.textContent?.trim() ||
    "";
  const resolution =
    take("resolution") ||
    logEntry
      .querySelector(".hist-badge.type-resolution")
      ?.textContent?.trim() ||
    "";
  const size =
    take("size") ||
    logEntry.querySelector(".file-size")?.textContent?.trim() ||
    "";
  return {
    filePath: take("filepath"),
    sourceUrl: take("url"),
    fileName: take("filename") || logEntry.textContent.trim(),
    dateTime,
    quality,
    resolution,
    size,
  };
}

/**
 * Функция для показа контекстного меню
 * @param {MouseEvent} event - Событие мыши
 * @param {HTMLElement} logEntry - Элемент лога
 */
async function showContextMenu(event, logEntry) {
  event.preventDefault();
  lastFocusedElement =
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;

  if (currentLogEntry && currentLogEntry !== logEntry) hideContextMenu(false);
  const request = ++menuRequest;
  currentLogEntry = logEntry;
  if (!logEntry.classList.contains("selected")) {
    logEntry.querySelector(".history-row__main")?.click();
  }
  const trigger = logEntry.querySelector(".history-row__menu-button");
  trigger?.setAttribute("aria-expanded", "true");
  const { filePath } = getEntryData(logEntry);
  let fileExists = false;
  if (filePath && !logEntry.matches(".missing, .history-row--error")) {
    try {
      fileExists = await window.electron.invoke("check-file-exists", filePath);
    } catch (error) {
      console.warn("History file check failed", error);
    }
  }
  if (request !== menuRequest || !logEntry.isConnected) return;
  const details = contextMenu.querySelector("#history-details .cm-title");
  if (details) {
    details.dataset.i18n = logEntry.classList.contains("is-open")
      ? "history.details.collapse"
      : "history.details.expand";
    details.textContent = t(details.dataset.i18n);
  }
  const entry = getEntryData(currentLogEntry);
  const titleElement = contextMenu.querySelector("#context-menu-title");
  if (titleElement) {
    titleElement.textContent = entry.fileName || t("context.menu");
    titleElement.title = entry.fileName || "";
  }
  for (const menuItem of getMenuItems()) {
    const commandId = getHistoryCommandByContextId(menuItem.id);
    if (!commandId) continue;
    setMenuItemAvailable(
      menuItem,
      isHistoryCommandAvailable(commandId, entry, { fileExists }),
    );
  }
  const separator = contextMenu.querySelector(".context-menu__separator");
  if (separator) {
    separator.hidden = !["open-video", "open-folder", "open-site"].some(
      (id) => !contextMenu.querySelector(`#${id}`)?.hidden,
    );
  }

  // Меню закреплено относительно viewport, поэтому используем client-координаты.
  // Это не позволяет прокрутке body повторно смещать меню.
  const rect = trigger?.getBoundingClientRect();
  const anchored =
    trigger && (event.type === "click" || !(event.clientX || event.clientY));
  const clickX = anchored ? rect.right : event.clientX;
  const clickY = anchored ? rect.bottom + 4 : event.clientY;

  // Получаем размеры и границы контекстного меню
  contextMenu.style.display = "block"; // Временно показываем, чтобы получить размеры
  const menuRect = contextMenu.getBoundingClientRect();
  const menuWidth = menuRect.width;
  const menuHeight = menuRect.height;
  const windowWidth = window.innerWidth;
  const windowHeight = window.innerHeight;
  const maxX = Math.max(
    CONTEXT_MENU_VIEWPORT_MARGIN,
    windowWidth - menuWidth - CONTEXT_MENU_VIEWPORT_MARGIN,
  );
  const maxY = Math.max(
    CONTEXT_MENU_VIEWPORT_MARGIN,
    windowHeight - menuHeight - CONTEXT_MENU_VIEWPORT_MARGIN,
  );
  const adjustedX = Math.min(
    Math.max(
      anchored ? clickX - menuWidth : clickX,
      CONTEXT_MENU_VIEWPORT_MARGIN,
    ),
    maxX,
  );
  const adjustedY = Math.min(
    Math.max(clickY, CONTEXT_MENU_VIEWPORT_MARGIN),
    maxY,
  );

  // Устанавливаем корректные координаты
  contextMenu.style.top = `${adjustedY}px`;
  contextMenu.style.left = `${adjustedX}px`;
  contextMenu.style.display = "block"; // Показываем меню
  focusFirstEnabledMenuItem();
}

/**
 * Функция для скрытия контекстного меню
 */
function hideContextMenu(restoreFocus = true) {
  if (!contextMenu) return;
  menuRequest++;
  contextMenu.style.display = "none";
  const trigger = currentLogEntry?.querySelector(".history-row__menu-button");
  trigger?.setAttribute("aria-expanded", "false");
  if (!restoreFocus) return;
  const focusTarget = currentLogEntry?.isConnected
    ? trigger || currentLogEntry
    : lastFocusedElement?.isConnected
      ? lastFocusedElement
      : null;
  if (focusTarget) {
    if (
      focusTarget === currentLogEntry &&
      !focusTarget.hasAttribute("tabindex")
    ) {
      focusTarget.setAttribute("tabindex", "-1");
    }
    focusTarget.focus?.({ preventScroll: true });
  }
}

/**
 * Обработчик клика по контекстному меню
 * @param {MouseEvent} event - Событие мыши
 */
async function handleContextMenuClick(event) {
  const targetElement = event.target;
  const menuItem = targetElement.closest("button[role='menuitem']");

  if (!menuItem || menuItem.hidden || menuItem.disabled || !currentLogEntry) {
    return;
  }

  const action = getHistoryCommandByContextId(menuItem.id);
  const { filePath } = getEntryData(currentLogEntry);
  let menuAlreadyHidden = false;

  try {
    switch (action) {
      case "details":
      case "inspect":
        hideContextMenu();
        menuAlreadyHidden = true;
        currentLogEntry.dispatchEvent(new Event("history:" + action));
        break;
      case "open-file":
        await handleOpenVideo(filePath);
        break;
      case "open-folder":
        await handleOpenFolder(filePath);
        break;
      case "open-source":
        await handleOpenSite(currentLogEntry);
        break;
      case "delete-entry":
        await handleDeleteEntry(currentLogEntry);
        break;
      case "delete-file":
        await handleDeleteFile(currentLogEntry);
        break;
      case "retry":
        // Closing the menu restores focus to the history row. Do that before
        // moving focus to the URL field so the menu cannot steal it back.
        hideContextMenu();
        menuAlreadyHidden = true;
        handleRetryDownload(currentLogEntry);
        break;
      default:
        break;
    }
  } catch (error) {
    console.error("Error handling context menu action:", error);
    showToast("Ошибка при выполнении действия.", "error");
  } finally {
    if (!menuAlreadyHidden) hideContextMenu();
  }
}

function handleContextMenuKeydown(event) {
  if (!contextMenu || contextMenu.style.display !== "block") return;

  const enabledItems = getEnabledMenuItems();
  const activeItem = document.activeElement?.closest?.(
    "button[role='menuitem']",
  );
  const currentIndex = enabledItems.findIndex((item) => item === activeItem);

  switch (event.key) {
    case "Escape":
      event.preventDefault();
      hideContextMenu();
      break;
    case "Tab":
      hideContextMenu();
      break;
    case "ArrowDown": {
      if (enabledItems.length === 0) break;
      event.preventDefault();
      const nextIndex =
        currentIndex < 0 ? 0 : (currentIndex + 1) % enabledItems.length;
      focusMenuItem(enabledItems[nextIndex]);
      break;
    }
    case "ArrowUp": {
      if (enabledItems.length === 0) break;
      event.preventDefault();
      const nextIndex =
        currentIndex < 0
          ? enabledItems.length - 1
          : (currentIndex - 1 + enabledItems.length) % enabledItems.length;
      focusMenuItem(enabledItems[nextIndex]);
      break;
    }
    case "Home":
      if (enabledItems.length === 0) break;
      event.preventDefault();
      focusMenuItem(enabledItems[0]);
      break;
    case "End":
      if (enabledItems.length === 0) break;
      event.preventDefault();
      focusMenuItem(enabledItems[enabledItems.length - 1]);
      break;
    case "Enter":
    case " ": {
      if (!activeItem || activeItem.disabled) break;
      event.preventDefault();
      activeItem.click();
      break;
    }
    default:
      break;
  }
}

/**
 * Функция для открытия видео
 * @param {string} filePath - Путь к файлу
 */
async function handleOpenVideo(filePath) {
  try {
    const fileExists = await window.electron.invoke(
      "check-file-exists",
      filePath,
    );
    if (!fileExists) {
      showToast("Файл не существует или был удалён.", "error");
      return;
    }
    await window.electron.invoke("open-last-video", filePath);
  } catch (error) {
    console.error("Ошибка при открытии видео:", error);
    showToast("Ошибка при открытии видео.", "error");
  }
}

/**
 * Функция для открытия папки
 * @param {string} filePath - Путь к файлу
 */
async function handleOpenFolder(filePath) {
  try {
    const fileExists = await window.electron.invoke(
      "check-file-exists",
      filePath,
    );
    if (!fileExists) {
      showToast("Файл не существует или был удалён.", "error");
      return;
    }
    await window.electron.invoke("open-download-folder", filePath);
    showToast("Папка открыта успешно.", "success");
  } catch (error) {
    console.error("Ошибка при открытии папки:", error);
    showToast("Ошибка при открытии папки.", "error");
  }
}

/**
 * Функция для открытия сайта
 * @param {HTMLElement} logEntry - Элемент лога
 */
async function handleOpenSite(logEntry) {
  const { sourceUrl } = getEntryData(logEntry);
  const url = sourceUrl;
  if (url) {
    try {
      await window.electron.invoke("open-external-link", url);
    } catch (error) {
      console.error("Error opening site:", error);
      showToast("Ошибка при открытии сайта.", "error");
    }
  }
}

/**
 * Функция для удаления записи из истории
 * @param {HTMLElement} logEntry - Элемент лога
 */
async function handleDeleteEntry(logEntry) {
  hideContextMenu();

  const entryId = logEntry.getAttribute("data-id");
  if (!entryId) {
    console.error("No ID found for the entry. Aborting deletion.");
    return;
  }

  const { fileName } = getEntryData(logEntry);
  const entryName = fileName || logEntry.textContent.trim();
  const formattedName = entryName.trim();
  const safeFormattedName = escapeHtml(formattedName);

  try {
    console.log(`Удаление элемента из DOM \n"${formattedName}"`);
    logEntry.remove(); // Удаление записи из DOM

    const { currentHistory, wasDeleted, deletedEntry, previewPath } =
      await deleteEntryFromHistory(entryId); // Удаление записи из истории
    setHistoryData(currentHistory);
    if (deletedEntry) {
      try {
        rememberDeletedEntries([deletedEntry]);
      } catch (err) {
        console.warn("Не удалось сохранить удалённую запись:", err);
      }
    }
    console.log("(ContextMenu) Обновлённая история:", getHistoryData());
    filterAndSortHistory(
      state.currentSearchQuery,
      state.currentSortOrder,
      true,
    );

    if (wasDeleted) {
      sortHistory(state.currentSortOrder);
      let cleanupTimer = previewPath
        ? setTimeout(() => {
            window.electron
              .invoke("delete-history-preview", previewPath)
              .catch((error) =>
                console.warn("Не удалось удалить превью записи:", error),
              );
          }, HISTORY_PREVIEW_CLEANUP_MS)
        : null;
      showToast(
        `${t("history.toast.deletedEntry")}<br><strong>${safeFormattedName}</strong>.`,
        "info",
        HISTORY_ENTRY_UNDO_MS,
        null,
        async () => {
          if (cleanupTimer) {
            clearTimeout(cleanupTimer);
            cleanupTimer = null;
          }
          const restored = [
            deletedEntry,
            ...(getHistoryData() || []).filter(
              (entry) => String(entry?.id) !== String(deletedEntry?.id),
            ),
          ];
          setHistoryData(restored);
          if (Array.isArray(state.deletedHistoryBuffer)) {
            state.deletedHistoryBuffer = state.deletedHistoryBuffer.filter(
              (entry) => String(entry?.id) !== String(deletedEntry?.id),
            );
          }
          await saveHistoryEntries(restored);
          filterAndSortHistory(
            state.currentSearchQuery,
            state.currentSortOrder,
            true,
          );
          showToast(t("history.toast.deleteCancelled"), "success");
        },
        true,
        { allowHtml: true },
      );
    } else {
      console.warn("No entry was removed. Possible ID mismatch.");
      showToast("Ошибка при удалении записи. Попробуйте еще раз.", "error");
    }
  } catch (error) {
    console.error("Ошибка при удалении записи:", error);
    showToast("Ошибка при удалении записи.", "error");
  }
}

/**
 * Функция для удаления записи из истории (файла)
 * @param {string} entryId - ID записи
 * @returns {Object} - Объект с текущей историей и флагом удаления
 */
async function deleteEntryFromHistory(entryId) {
  let currentHistory = await loadHistoryEntries();
  const initialHistoryLength = currentHistory.length;
  const normalizedEntryId = String(entryId);
  const entryToDelete = currentHistory.find(
    (entry) => String(entry?.id) === normalizedEntryId,
  );

  // Фильтрация истории
  currentHistory = currentHistory.filter(
    (entry) => String(entry?.id) !== normalizedEntryId,
  );

  // Сохранение обновленной истории
  await saveHistoryEntries(currentHistory);
  const wasDeleted = currentHistory.length < initialHistoryLength;
  return {
    currentHistory,
    wasDeleted,
    deletedEntry: entryToDelete,
    previewPath: entryToDelete?.thumbnailCacheFile || "",
  };
}

async function markDeletedFileAsMissing(logEntry, deletedPath) {
  const currentHistory = getHistoryData();
  if (!Array.isArray(currentHistory) || currentHistory.length === 0) return;
  const rawId = logEntry?.dataset?.id;
  const numericId = Number(rawId);
  let changed = false;
  const updatedHistory = currentHistory.map((entry) => {
    if (!entry) return entry;
    const idMatch = Number.isFinite(numericId) && entry.id === numericId;
    const pathMatch = deletedPath && entry.filePath === deletedPath;
    if (!idMatch && !pathMatch) return entry;
    changed = true;
    return { ...entry, isMissing: true };
  });
  if (!changed) return;
  setHistoryData(updatedHistory);
  try {
    await saveHistoryEntries(updatedHistory);
  } catch (error) {
    console.warn(
      "Не удалось сохранить статус удалённого файла в истории:",
      error,
    );
  }
}

/**
 * Функция для удаления файла с диска
 * @param {HTMLElement} logEntry - Элемент лога
 */
async function handleDeleteFile(logEntry) {
  hideContextMenu();

  const { filePath } = getEntryData(logEntry);
  if (!filePath) {
    showToast("Путь к файлу не найден.", "error");
    return;
  }

  // Проверяем наличие и доступность файла
  try {
    const fileExists = await window.electron.invoke(
      "check-file-exists",
      filePath,
    );
    if (!fileExists) {
      showToast("Файл не существует или уже был удалён.", "warning");
      return;
    }
  } catch (error) {
    console.error("Ошибка при проверке существования файла:", error);
    showToast("Ошибка при проверке файла.", "error");
    return;
  }

  const { fileName, dateTime, quality } = getEntryData(logEntry);
  const entryDateTime = escapeHtml(dateTime || "");
  const entryQuality = escapeHtml(quality || "");
  const safeFileName = escapeHtml(fileName || "");
  const confirmationMessage = `
    <div class="info-entry">
      <div class="info-delete">
        <p><i class="fa-solid fa-film"></i> ${safeFileName}</p>
      </div>
      <div class="date-time-quality">
        <span class="date-time">
          <i class="fa-solid fa-clock"></i> ${entryDateTime || "Без даты"}
        </span>
        <span class="quality">
          <i class="fa-regular fa-rectangle-list"></i> ${entryQuality || "—"}
        </span>
      </div>
    </div>
    `;

  const confirmed = await showConfirmationDialog({
    title: t("history.deleteFile.title"),
    subtitle: t("history.deleteFile.subtitle"),
    message: confirmationMessage,
    confirmText: t("history.deleteFile.confirm"),
    cancelText: t("history.deleteFile.cancel"),
    tone: "danger",
    allowHtml: true,
  });
  if (!confirmed) return;

  try {
    const deletionResult = await window.electron.invoke(
      "delete-file",
      filePath,
    );
    if (deletionResult) {
      // Обновляем интерфейс после удаления файла
      logEntry.dataset.filepath = "";
      logEntry.classList.add("file-deleted", "is-missing", "missing");
      const textEl = logEntry.querySelector(".text");
      if (textEl) {
        textEl.removeAttribute("data-filepath");
      }
      await markDeletedFileAsMissing(logEntry, filePath);
      sortHistory(state.currentSortOrder);
      showToast(`Файл успешно удалён: ${fileName}.`, "success");
    } else {
      // В случае, если delete-file вернул false или другую неудачную индикацию
      showToast("Не удалось удалить файл.", "error");
    }
  } catch (error) {
    console.error("Ошибка при удалении файла:", error);
    showToast("Ошибка при удалении файла.", "error");
  }
}

/**
 * Функция для отображения диалога подтверждения и возвращения результата
 * @param {string} message - Сообщение для подтверждения
 * @returns {Promise<boolean>} - Возвращает true, если пользователь подтвердил, иначе false
 */
async function showConfirmationDialog(options) {
  return showConfirmationModal(options);
}

/**
 * Функция для повторной загрузки видео
 * @param {HTMLElement} logEntry - Элемент лога
 */
function handleRetryDownload(logEntry) {
  const { sourceUrl: retryUrl, fileName } = getEntryData(logEntry);
  if (retryUrl) {
    urlInput.value = retryUrl; // Используем импортированный urlInput
    updateButtonState();

    // Синхронизируем UI кнопок вокруг поля и форсируем предпросмотр
    try {
      urlInput.dispatchEvent(new Event("input", { bubbles: true }));
      urlInput.dispatchEvent(
        new CustomEvent("force-preview", {
          detail: { autoOpenQuality: true },
        }),
      );
    } catch (_) {}

    downloadButton.classList.remove("disabled");
    downloadButton.classList.add("active");
    focusUrlInputAfterRetry();

    showToast(`Повторная загрузка: ${fileName}.`, "warning");
  }
}

/**
 * Инициализация обработчиков контекстного меню
 */
function initContextMenu() {
  if (contextMenuInitialized) return;
  contextMenuInitialized = true;
  if (!contextMenu) return;

  // Обработчик контекстного меню в строках истории
  const historyRoot = historyContainer || history || document.body;
  historyRoot.addEventListener(
    "contextmenu",
    async (event) => {
      const targetEntry = event.target.closest(".log-entry");
      if (targetEntry) {
        await showContextMenu(event, targetEntry);
      }
    },
    { capture: true },
  );

  historyRoot.addEventListener("click", (event) => {
    const button = event.target.closest(".history-row__menu-button");
    if (!button) return;
    if (button.getAttribute("aria-expanded") === "true") {
      hideContextMenu();
      return;
    }
    void showContextMenu(event, button.closest(".log-entry"));
  });

  registerDismissibleOverlay({
    id: "history-context-menu",
    panel: contextMenu,
    isOpen: () =>
      contextMenu.style.display === "block" ||
      Boolean(
        currentLogEntry?.querySelector(
          '.history-row__menu-button[aria-expanded="true"]',
        ),
      ),
    close: hideContextMenu,
    isInsideEvent: (target) =>
      contextMenu.contains(target) ||
      Boolean(target.closest(".history-row__menu-button")),
  });

  // Обработчик кликов по контекстному меню
  contextMenu.addEventListener("click", handleContextMenuClick);
  contextMenu.addEventListener("keydown", handleContextMenuKeydown);
}

export { initContextMenu, handleDeleteEntry };

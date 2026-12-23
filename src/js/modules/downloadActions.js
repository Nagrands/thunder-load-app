// src/js/modules/downloadActions.js

import {
  openFolderButton,
  openLastVideoButton,
  selectFolderButton,
} from "./domElements.js";
import { initTooltips } from "./tooltipInitializer.js";
import { initDownloadButton } from "./downloadManager.js";
import { showToast } from "./toast.js";
import { t } from "./i18n.js";

const destinationPath = document.getElementById("download-destination-path");

function syncDownloadDestination(path = "") {
  if (!destinationPath) return;
  const value = String(path || "").trim();
  destinationPath.textContent =
    value || t("downloader.destination.unavailable");
  destinationPath.title = value;
  destinationPath.removeAttribute("data-i18n");
  const free = document.getElementById("download-free");
  if (free) {
    free.textContent = "";
    void window.electron
      .invoke("download-free")
      .then((bytes) => {
        if (destinationPath.title === value && Number.isFinite(bytes)) {
          const size = new Intl.NumberFormat(
            document.documentElement.lang || "ru",
            {
              style: "unit",
              unit: "gigabyte",
              maximumFractionDigits: 1,
            },
          ).format(bytes / 1e9);
          free.textContent = t("mode.free") + " · " + size;
        }
      })
      .catch(() => {});
  }
}

/** Открывает текущую папку назначения загрузок. */
async function openDownloadFolderFromState() {
  try {
    const currentDir = await window.electron.invoke("get-download-path");
    if (!currentDir) {
      showToast(t("download.folder.resolveError"), "warning");
      return;
    }
    await window.electron.invoke("open-download-folder", currentDir);
  } catch (error) {
    console.error("Error opening download folder:", error);
    showToast(t("download.folder.openError"), "error");
  }
}

/**
 * Обработчик открытия папки загрузок
 */
async function handleOpenFolder() {
  await openDownloadFolderFromState();
}

/**
 * Обработчик открытия последнего видео
 */
async function handleOpenLastVideo() {
  const lastDownloadedFile = window.localStorage.getItem("lastDownloadedFile");
  if (lastDownloadedFile) {
    console.log(
      `Попытка открыть последнее загруженное видео: ${lastDownloadedFile}`,
    );
    try {
      const result = await window.electron.invoke(
        "open-last-video",
        lastDownloadedFile,
      );
      if (!result || !result.success) {
        console.error(
          "Failed to open last video:",
          result ? result.error : "Unknown error",
        );
        showToast(t("download.complete.openError"), "error");
      } else {
        console.log("Последнее видео успешно открыто.");
      }
    } catch (error) {
      console.error("Error opening last video:", error);
      showToast(t("download.complete.openError"), "error");
    }
  } else {
    console.warn("No last downloaded file path found.");
    showToast(t("download.lastFile.missing"), "warning");
  }
}

/**
 * Обработчик выбора папки для загрузок
 */
async function handleSelectDownloadFolder() {
  try {
    const result = await window.electron.invoke("select-download-folder");
    if (result.success) {
      // Тост приходит из события "download-path-changed"; здесь ничего не делаем
    } else {
      showToast(t("download.folder.selectCancelled"), "warning");
    }
  } catch (error) {
    console.error("Error selecting folder:", error);
    showToast(t("download.folder.selectError"), "error");
  }
}

/**
 * Функция для инициализации действий загрузки
 */
async function initDownloadActions() {
  console.log("Инициализация downloadActions");
  // Слушаем событие изменения пути загрузки
  window.electron.on("download-path-changed", (newPath) => {
    console.log(`Путь загрузки изменен: ${newPath}`);
    syncDownloadDestination(newPath);
    showToast(t("download.folder.changed", { path: newPath }), "success");
  });
  window.electron.on("download-complete", ({ filePath }) => {
    if (!filePath) return;
    window.localStorage.setItem("lastDownloadedFile", filePath);
    if (openLastVideoButton) openLastVideoButton.disabled = false;
  });
  initDownloadButton();
  openFolderButton?.addEventListener("click", handleOpenFolder);

  // Обработчик открытия последнего видео
  openLastVideoButton.addEventListener("click", async () => {
    await handleOpenLastVideo();
    initTooltips();
  });

  // Проверка наличия последнего скачанного файла при загрузке страницы
  const lastDownloadedFile = window.localStorage.getItem("lastDownloadedFile");
  if (lastDownloadedFile) {
    openLastVideoButton.disabled = false;
  }

  // Обработчик выбора папки для загрузок
  selectFolderButton?.addEventListener("click", (event) => {
    event.stopPropagation();
    handleSelectDownloadFolder();
  });

  // Получаем текущий путь загрузки из main process
  try {
    const path = await window.electron.invoke("get-download-path");
    if (path) {
      console.log(`Текущий путь загрузки: ${path}`);
    }
    syncDownloadDestination(path);
  } catch (error) {
    console.error("Error resolving download path:", error);
    syncDownloadDestination("");
  }
}

export { initDownloadActions };
export { openDownloadFolderFromState };

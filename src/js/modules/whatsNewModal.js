// src/js/modules/whatsNewModal.js

import {
  versionContainer,
  whatsNewModal,
  whatsNewContent,
  closeWhatsNewBtn,
  confirmationModal,
  settingsModal,
} from "./domElements.js";
import { closeAllModals } from "./modalManager.js";
import { getLanguage, t } from "./i18n.js";
import {
  acquireOverlayActive,
  releaseOverlayActive,
} from "./scrollLockManager.js";

const WHATSNEW_ALLOWED_TAGS = [
  "h1",
  "h2",
  "h3",
  "h4",
  "p",
  "ul",
  "ol",
  "li",
  "strong",
  "em",
  "code",
  "pre",
  "blockquote",
  "hr",
  "br",
  "small",
  "a",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
];
const WHATS_NEW_MODAL_OVERLAY_OWNER = "whats-new-modal";
const INITIAL_SLIDE_INDEX = 0;

const WHATSNEW_ALLOWED_ATTR = {
  "*": ["title"],
  a: ["href", "title", "target", "rel"],
  th: ["align"],
  td: ["align"],
};

const WHATSNEW_ALLOWED_URI = /^(https?:|mailto:)/i;

let slides = [];
let currentIndex = INITIAL_SLIDE_INDEX;

function sanitizeWhatsNewHtml(html) {
  const purifier = window?.DOMPurify || globalThis?.DOMPurify;
  if (!purifier || typeof purifier.sanitize !== "function") {
    console.warn(
      "[WhatsNew] DOMPurify is not available; rendering plain text.",
    );
    const fallback = document.createElement("span");
    fallback.textContent = html;
    return fallback.innerHTML;
  }
  return purifier.sanitize(html, {
    ALLOWED_TAGS: WHATSNEW_ALLOWED_TAGS,
    ALLOWED_ATTR: WHATSNEW_ALLOWED_ATTR,
    ADD_ATTR: ["align"],
    ALLOWED_URI_REGEXP: WHATSNEW_ALLOWED_URI,
  });
}

function getModalElement(selector) {
  return whatsNewModal?.querySelector(selector) || null;
}

function parseSafeDocument(htmlParts = []) {
  const root = document.createElement("div");
  htmlParts
    .map((part) => sanitizeWhatsNewHtml(part))
    .filter((part) => part.trim() !== "")
    .forEach((part) => {
      root.insertAdjacentHTML("beforeend", part);
    });
  return root;
}

function buildSlidesFromHtml(htmlParts = [], version = "") {
  const root = parseSafeDocument(htmlParts);
  const releaseTitle =
    root.querySelector("h1")?.textContent?.trim() ||
    t("whatsnew.version", { version });
  const tableRows = Array.from(root.querySelectorAll("table tbody tr"));
  const featureSlides = tableRows
    .map((row, index) => {
      const cells = Array.from(row.querySelectorAll("td"));
      const titleHtml = (cells[0]?.innerHTML || "").trim();
      const bodyHtml = (cells[1]?.innerHTML || "").trim();
      if (!titleHtml && !bodyHtml) return null;
      return {
        id: `feature-${index}`,
        type: "feature",
        titleHtml,
        bodyHtml,
      };
    })
    .filter(Boolean);

  if (featureSlides.length === 0) {
    return [
      {
        id: "fallback",
        type: "fallback",
        titleText: releaseTitle,
        bodyHtml: root.innerHTML,
        featureCount: 0,
      },
    ];
  }

  return featureSlides;
}

function stopVideo() {
  const video = whatsNewContent?.querySelector("video");
  if (!video) return;
  video.pause();
  video.removeAttribute("src");
  video.load();
}

function closeWhatsNewModal() {
  if (!whatsNewModal) return;
  stopVideo();
  whatsNewModal.close?.();
  whatsNewModal.style.display = "none";
  whatsNewModal.setAttribute("aria-hidden", "true");
  releaseOverlayActive(WHATS_NEW_MODAL_OVERLAY_OWNER);
}

function openWhatsNewModal() {
  if (!whatsNewModal) return;
  if (!whatsNewModal.open) whatsNewModal.showModal?.();
  whatsNewModal.style.display = "flex";
  whatsNewModal.style.flexWrap = "wrap";
  whatsNewModal.style.justifyContent = "center";
  whatsNewModal.style.alignItems = "center";
  whatsNewModal.setAttribute("aria-hidden", "false");
  acquireOverlayActive(WHATS_NEW_MODAL_OVERLAY_OWNER);
}

function mountMedia(article, media) {
  const frame = document.createElement("div");
  frame.className = "whats-media";
  const node = document.createElement(media.video ? "video" : "img");
  frame.append(node);
  article.prepend(frame);
  node.addEventListener("error", () => frame.remove(), { once: true });
  if (!media.video) {
    node.alt = media.alt;
    node.src = media.src;
    return;
  }
  node.setAttribute("aria-label", media.alt);
  node.muted = true;
  node.loop = true;
  node.playsInline = true;
  const toggle = document.createElement("button");
  toggle.className = "whats-toggle";
  function refresh() {
    toggle.setAttribute(
      "aria-label",
      t(node.paused ? "whatsnew.play" : "whatsnew.pause"),
    );
    toggle.innerHTML = node.paused
      ? '<i aria-hidden="true" class="fas fa-play"></i>'
      : '<i aria-hidden="true" class="fas fa-pause"></i>';
  }
  const play = () => node.play().catch(refresh);
  toggle.onclick = () => (node.paused ? play() : node.pause());
  node.onplay = node.onpause = refresh;
  frame.append(toggle);
  refresh();
  node.src = media.src;
  play();
}

function renderCurrentSlide() {
  if (!whatsNewContent || !slides.length) return;
  stopVideo();
  const slide = slides[currentIndex];
  const article = document.createElement("article");
  article.className = "whats-slide whats-slide--" + slide.type;
  const title = document.createElement("h2");
  title.id = "whats-slide-title-" + currentIndex;
  if (slide.titleHtml) title.innerHTML = slide.titleHtml;
  else title.textContent = slide.titleText;
  const body = document.createElement("div");
  body.className = "whats-feature-body";
  body.tabIndex = 0;
  body.setAttribute("role", "region");
  body.setAttribute("aria-labelledby", title.id);
  body.innerHTML = slide.bodyHtml;
  article.append(title, body);
  whatsNewContent.replaceChildren(article);
  whatsNewContent.scrollTop = 0;
  if (slide.media) mountMedia(article, slide.media);
}

function renderDots() {
  const dotsEl = getModalElement('[data-ui="whats-dots"]');
  if (!dotsEl) return;
  const focused = dotsEl.contains(document.activeElement);
  dotsEl.innerHTML = "";
  const footer = getModalElement(".whats-slide-footer");
  if (footer) footer.hidden = slides.length < 2;
  if (slides.length < 2) return;
  slides.forEach((slide, index) => {
    const dot = document.createElement("button");
    dot.type = "button";
    dot.className = "whats-slide-dot";
    dot.dataset.index = String(index);
    dot.setAttribute("role", "tab");
    dot.setAttribute(
      "aria-label",
      t("whatsnew.goToSlide", {
        current: index + 1,
        total: slides.length,
      }),
    );
    dot.setAttribute(
      "aria-selected",
      index === currentIndex ? "true" : "false",
    );
    dot.classList.toggle("is-active", index === currentIndex);
    dot.addEventListener("click", () => {
      setCurrentSlide(index);
    });
    dotsEl.appendChild(dot);
    if (focused && index === currentIndex) dot.focus();
  });
}

function updateControls() {
  const prevButton = getModalElement('[data-ui="whats-prev"]');
  const nextButton = getModalElement('[data-ui="whats-next"]');
  const continueButton = getModalElement('[data-ui="whats-continue"]');
  const isFirst = currentIndex === 0;
  const isLast = currentIndex === slides.length - 1;

  if (prevButton) prevButton.disabled = isFirst;
  if (nextButton) nextButton.disabled = isLast;
  if (continueButton) {
    continueButton.textContent = isLast
      ? t("whatsnew.close")
      : t("whatsnew.continue");
  }
}

function renderPresentation() {
  currentIndex = Math.min(currentIndex, Math.max(slides.length - 1, 0));
  renderCurrentSlide();
  renderDots();

  updateControls();
}

function setCurrentSlide(index) {
  const nextIndex = Math.max(0, Math.min(index, slides.length - 1));
  if (nextIndex === currentIndex) return;
  currentIndex = nextIndex;
  renderPresentation();
}

function goToNextSlide() {
  setCurrentSlide(currentIndex + 1);
}

function goToPreviousSlide() {
  setCurrentSlide(currentIndex - 1);
}

function handleKeydown(event) {
  if (!whatsNewModal || whatsNewModal.getAttribute("aria-hidden") === "true") {
    return;
  }
  if (event.key === "ArrowRight") {
    event.preventDefault();
    goToNextSlide();
  } else if (event.key === "ArrowLeft") {
    event.preventDefault();
    goToPreviousSlide();
  } else if (event.key === "Escape") {
    event.preventDefault();
    closeWhatsNewModal();
  }
}

async function showWhatsNew(version) {
  try {
    const data = await window.electron.invoke("get-whats-new", getLanguage());

    if (data.version !== version) {
      console.warn(
        `Версия в описании выпуска (${data.version}) не соответствует текущей версии приложения (${version}).`,
      );
      return;
    }

    const heading = getModalElement("#whats-new-title");
    if (heading) heading.textContent = t("modal.whatsNew");
    const versionEl = getModalElement(".whats-version");
    if (versionEl) versionEl.textContent = data.version;
    slides = data.cards?.length
      ? data.cards.map((card) => ({
          type: card.summary ? "summary" : "feature",
          titleText: card.title,
          bodyHtml: sanitizeWhatsNewHtml(card.bodyHtml),
          media: card.media,
        }))
      : buildSlidesFromHtml(data.changes || [], data.version);
    currentIndex = INITIAL_SLIDE_INDEX;
    openWhatsNewModal();
    renderPresentation();
    getModalElement('[data-ui="whats-continue"]')?.focus();

    try {
      await window.electron.invoke("whats-new:ack", data.version);
    } catch (ackError) {
      console.warn("[WhatsNew] Не удалось подтвердить отображение:", ackError);
    }
  } catch (error) {
    console.error(
      "Ошибка загрузки данных для модального окна 'Что нового?':",
      error,
    );
  }
}

function bindPresentationControls() {
  getModalElement('[data-ui="whats-prev"]')?.addEventListener(
    "click",
    goToPreviousSlide,
  );
  getModalElement('[data-ui="whats-next"]')?.addEventListener(
    "click",
    goToNextSlide,
  );
  getModalElement('[data-ui="whats-continue"]')?.addEventListener(
    "click",
    () => {
      if (currentIndex >= slides.length - 1) {
        closeWhatsNewModal();
        return;
      }
      goToNextSlide();
    },
  );
}

function initWhatsNewModal() {
  if (versionContainer) {
    versionContainer.addEventListener("click", async () => {
      const currentVersion = await window.electron.invoke("get-version");
      closeAllModals([whatsNewModal, confirmationModal, settingsModal]);
      showWhatsNew(currentVersion);
    });
  }

  if (closeWhatsNewBtn) {
    closeWhatsNewBtn.addEventListener("click", closeWhatsNewModal);
  }

  whatsNewModal?.addEventListener("modal:close-request", (event) => {
    event.preventDefault();
    closeWhatsNewModal();
  });
  whatsNewModal?.addEventListener("cancel", (event) => {
    event.preventDefault();
    closeWhatsNewModal();
  });
  bindPresentationControls();

  window.addEventListener("click", (event) => {
    if (event.target === whatsNewModal) {
      closeWhatsNewModal();
    }
  });
  window.addEventListener("keydown", handleKeydown);

  window.electron.onShowWhatsNew((version) => {
    closeAllModals([whatsNewModal, confirmationModal, settingsModal]);
    showWhatsNew(version);
  });

  try {
    window.electron.invoke("whats-new:ready");
  } catch (error) {
    console.warn("[WhatsNew] Не удалось отправить сигнал готовности:", error);
  }
}

export const __test_sanitizeWhatsNewHtml = sanitizeWhatsNewHtml;
export const __test_buildSlidesFromHtml = buildSlidesFromHtml;

export { initWhatsNewModal };

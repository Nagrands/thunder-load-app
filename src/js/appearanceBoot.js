// Set the initial color scheme before the first paint. The renderer takes
// over when settings and the system appearance listener are ready.
(() => {
  const mode = localStorage.getItem("appearanceMode");
  if (
    mode === "light" ||
    (mode === "system" &&
      window.matchMedia("(prefers-color-scheme: light)").matches)
  ) {
    const root = document.documentElement;
    root.dataset.mode = "light";
    root.dataset.accent = localStorage.getItem("appearanceAccent") || "purple";
  }
})();

"use strict";

function applyTheme(theme) {
  document.documentElement.dataset.theme =
    theme === "light" || theme === "dark" ? theme : "system";
}

chrome.storage.sync.get("theme").then(({ theme }) => applyTheme(theme));

// External SVG <use> references can keep a hidden Chrome popup waiting for
// load. Draw each icon directly so the toolbar can show the popup immediately.
const iconPaths = {
  setupTab:
    "M3 6h3.5m5 0H21M3 18h9.5m5 0H21M6.5 6a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0M12.5 18a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0",
  pathCopy: "M8 8h13v13H8ZM16 5V3H3v13h2",
  conversion: "M3 7h18l-4-4m4 14H3l4 4",
  badge: "M3 3h9l10 10-9 9L3 12ZM6.5 8a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0",
  diff: "M3 4h18v16H3ZM12 4v16m-7-8h5m5 0h4m-2-2v4",
  appearance: "M2 4h20v13H2ZM12 17v4m-5 0h10",
  transfer: "M7 18V3L3 7m4-4 4 4m6-1v15l4-4m-4 4-4-4",
  debug: "M5 7l5 5-5 5m8 0h6M1 3h22v18H1Z",
  folder: "M2 19V5h8l2 3h9v3M2 19l3-8h18l-3 8Z",
  file: "M14 3H4v18h15v-9m-8 1L21 3m-6 0h6v6",
};

function addIcon(element, name) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.classList.add("icon");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", iconPaths[name]);
  svg.append(path);
  element.prepend(svg);
}

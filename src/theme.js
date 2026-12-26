"use strict";

function applyTheme(theme) {
  document.documentElement.dataset.theme =
    theme === "light" || theme === "dark" ? theme : "system";
}

chrome.storage.sync.get("theme").then(({ theme }) => applyTheme(theme));

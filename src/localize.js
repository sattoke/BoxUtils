"use strict";

// テンプレートも複製前に翻訳する。翻訳文字列は HTML として解釈しない。
function localize(root) {
  for (const element of root.querySelectorAll("[data-i18n]")) {
    element.textContent = chrome.i18n.getMessage(element.dataset.i18n);
  }
  for (const attribute of ["title", "alt", "placeholder"]) {
    const key = "data-i18n-" + attribute;
    for (const element of root.querySelectorAll("[" + key + "]")) {
      element.setAttribute(
        attribute,
        chrome.i18n.getMessage(element.getAttribute(key)),
      );
    }
  }
  for (const template of root.querySelectorAll("template")) {
    localize(template.content);
  }
}
document.documentElement.lang = chrome.i18n.getMessage("language");
localize(document);

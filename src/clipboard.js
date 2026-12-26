"use strict";
function copyText(text, html) {
  // navigator.clipboard.writeText() はフォーカスが当たっていないと
  // DOMException: Document is not focused. が発生する。
  // そのため deprecated だが document.execCommand() を用いる。
  const copyFrom = document.createElement("textarea");
  copyFrom.textContent = text;

  const body = document.getElementsByTagName("body")[0];
  body.appendChild(copyFrom);

  // このコピー操作だけに両形式を設定する。通常のコピーには介入しない。
  let written = false;
  function onCopy(event) {
    event.preventDefault();
    event.stopPropagation();
    try {
      event.clipboardData.setData("text/plain", text);
      event.clipboardData.setData("text/html", html);
      written = true;
    } catch {
      event.clipboardData.clearData();
    }
  }
  if (html) copyFrom.addEventListener("copy", onCopy);
  copyFrom.select();
  try {
    return document.execCommand("copy") && (!html || written);
  } finally {
    copyFrom.removeEventListener("copy", onCopy);
    copyFrom.remove();
  }
}

function copyItems(items, separator) {
  const sheets = items[0].rich?.sheet
    ? items.map((item) => item.rich.sheet)
    : null;
  const tabs = !sheets && separator === "tabs";
  const text = items
    .map((item, i) => (sheets && i ? sheets[i].cells.join("\t") : item.message))
    .join(tabs ? "\t" : "\n");
  let html;
  if (sheets) html = renderSheet(sheets).outerHTML;
  else if (items[0].rich) {
    try {
      const parts = items.map((item) => renderRichText(item.rich).innerHTML);
      html = tabs
        ? "<table><tr><td>" + parts.join("</td><td>") + "</td></tr></table>"
        : parts.join("<br>");
    } catch {
      return chrome.i18n.getMessage("htmlError");
    }
  }
  let ok = false;
  try {
    ok = copyText(text, html);
  } catch {}
  return ok ? null : chrome.i18n.getMessage("copyError");
}

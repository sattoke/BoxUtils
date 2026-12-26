"use strict";

function createBatchCopy() {
  const msg = chrome.i18n.getMessage;
  const host = document.createElement("div");
  host.dataset.boxutilsActions = "batch";
  // Keep Box from treating a toolbar click as a click outside its selection.
  for (const name of [
    "pointerdown",
    "pointerup",
    "mousedown",
    "mouseup",
    "click",
    "dblclick",
    "keydown",
    "keyup",
  ])
    host.addEventListener(name, (event) => event.stopPropagation());
  const root = host.attachShadow({ mode: "open" });
  const css = new CSSStyleSheet();
  css.replaceSync(`
 :host{position:fixed;bottom:76px;left:50%;transform:translateX(-50%);z-index:2147483646;width:max-content;max-width:96vw;color-scheme:light dark}
 div{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:8px;background:Canvas;color:CanvasText;box-shadow:0 4px 20px #14274530;border:1px solid #8195b56b;border-radius:12px;padding:10px 14px;font:14px/1.4 system-ui}
 select,button{max-width:min(220px,80vw);border-radius:7px;border:1px solid #8195b590;font:inherit;padding:6px 8px}
 button{display:flex;align-items:center;gap:6px;background:#1163c7;color:white;cursor:pointer;font-weight:600}
 button:hover{background:#084b9c}button:disabled{opacity:.7;cursor:progress}
 `);
  root.adoptedStyleSheets = [css];
  const group = document.createElement("div");
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", "BoxUtils");
  root.append(group);
  const count = document.createElement("span");
  group.append(count);
  function choice(key) {
    const el = document.createElement("select");
    el.setAttribute("aria-label", msg(key));
    el.title = msg(key);
    group.append(el);
    return el;
  }
  const format = choice("batchFormat");
  const separator = choice("batchSeparator");
  separator.add(new Option(msg("batchLines"), "lines"));
  separator.add(new Option(msg("batchTabs"), "tabs"));
  format.onchange = () => {
    separator.hidden = !!settings?.formats.find(
      (item) => item.index === Number(format.value),
    )?.sheet;
  };
  const button = document.createElement("button");
  button.type = "button";
  const label = document.createElement("span");
  label.setAttribute("aria-live", "polite");
  button.append(label);
  addIcon(button, "pathCopy", 17);
  group.append(button);
  const compare = document.createElement("button");
  compare.type = "button";
  compare.textContent = msg("showDiff");
  addIcon(compare, "diff", 17);
  compare.onclick = async (event) => {
    const urls = selection();
    if (
      !event.isTrusted ||
      job ||
      compare.disabled ||
      !sameItems(urls, displayed) ||
      urls.length !== 2
    )
      return;
    compare.disabled = true;
    showLinkFeedback({ message: msg("diffStarting"), started: Date.now() });
    const result = await chrome.runtime
      .sendMessage({ method: "compareFiles", urls })
      .catch(() => null);
    compare.disabled = false;
    showLinkFeedback({
      message: result?.ok
        ? msg("success")
        : result?.error || msg("operationError"),
      error: !result?.ok,
    });
  };
  let settings,
    job,
    displayed = [];
  function selection() {
    if (!location.pathname.startsWith("/folder/")) return [];
    const urls = new Set();
    for (const row of document.querySelectorAll(
      ".files-list .table-row, [role=row][data-resin-file_id], [role=row][data-resin-folder_id]",
    )) {
      if (
        !row.matches(
          "[aria-selected=true],.is-selected,.selected,[data-selected=true]",
        ) &&
        !row.querySelector(
          "input[type=checkbox]:checked,[role=checkbox][aria-checked=true]",
        )
      )
        continue;
      const url = boxRowMenu.rowURL(row);
      if (url) urls.add(url);
    }
    return [...urls];
  }
  function sameItems(urls, expected) {
    return (
      urls.length === expected.length &&
      urls.every((url, i) => url === expected[i])
    );
  }
  function progress(n) {
    button.disabled = format.disabled = separator.disabled = !!job;
    label.textContent = job ? n + " / " + job.urls.length : msg("batchCopy");
  }
  function finish(error) {
    const total = job.urls.length;
    job.port.disconnect();
    job = null;
    progress();
    showLinkFeedback({
      message: error || msg("batchDone", String(total)),
      error: !!error,
    });
  }
  button.onclick = (event) => {
    if (!event.isTrusted || job || !host.isConnected) return;
    const urls = selection();
    if (urls.length < 2 || !sameItems(urls, displayed)) return;
    const port = chrome.runtime.connect({ name: "batchCopy" });
    job = { port, urls, page: location.href };
    progress(0);
    port.onDisconnect.addListener(() => {
      if (job?.port === port) finish(msg("operationError"));
    });
    port.onMessage.addListener((result) => {
      if (job?.port !== port) return;
      if (result.error) return finish(result.error);
      if (result.items) {
        if (job.page !== location.href || !sameItems(selection(), job.urls))
          return finish(msg("batchChanged"));
        finish(copyItems(result.items, separator.value));
      } else progress(result.completed);
    });
    port.postMessage({ urls, index: Number(format.value) });
  };
  return function update(prefs) {
    if (settings !== prefs) {
      if (job) finish(msg("batchChanged"));
      settings = prefs;
      format.replaceChildren();
      if (settings?.mode !== "off" && settings?.copy) {
        for (const item of settings.formats)
          format.add(new Option(item.name, String(item.index)));
        format.value = String(settings.defaultIndex);
        format.onchange();
      }
      progress();
    }
    const urls = format.length ? selection() : [];
    displayed = urls;
    if (job && (job.page !== location.href || !sameItems(urls, job.urls)))
      finish(msg("batchChanged"));
    if (urls.length < 2) {
      host.remove();
      return;
    }
    if (
      urls.length === 2 &&
      urls.every((url) => new URL(url).pathname.startsWith("/file/"))
    ) {
      if (!compare.isConnected) group.append(compare);
    } else compare.remove();
    const title = msg("batchCount", String(urls.length));
    if (count.textContent !== title) count.textContent = title;
    if (!host.isConnected) document.body.append(host);
  };
}

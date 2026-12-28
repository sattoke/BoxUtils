"use strict";

const progress = document.getElementById("progress");
const actions = document.getElementById("actions");
const statusText = document.getElementById("status");
const failure = document.getElementById("failure");
const historyList = document.getElementById("history");
const total = document.getElementById("total");
const elapsed = document.getElementById("elapsed");

document.getElementById("open-options").addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
});

addIcon(document.getElementById("open-options"), "settings");
for (const button of document.querySelectorAll(".open_type"))
  addIcon(
    button,
    button.dataset.icon ??
      (button.id.startsWith("open_folder") ? "folder" : "file"),
  );
const review = document.getElementById("review-setup");
review.onclick = () => {
  // Select Setup in an already open options page without reloading its edits.
  const channel = new BroadcastChannel("boxutils-settings");
  channel.postMessage("setup");
  channel.close();
  chrome.runtime.openOptionsPage();
};

function duration(ms) {
  return ms < 1000
    ? Math.round(ms) + " ms"
    : chrome.i18n.getMessage("seconds", (ms / 1000).toFixed(1));
}

function startProgress(copy) {
  const start = performance.now();
  let current;
  review.hidden = true;
  actions.inert = true;
  progress.hidden = false;
  progress.className = "running";
  failure.textContent = "";
  historyList.replaceChildren();
  progress.scrollTop = 0;
  progress.querySelector("details").open = false;

  function update(now, state = chrome.i18n.getMessage("running")) {
    total.textContent = duration(now - start);
    elapsed.textContent = duration(now - current.start);
    current.result.textContent = state + " · " + elapsed.textContent;
  }

  function step(label, previousError) {
    const now = performance.now();
    if (current)
      update(
        now,
        previousError
          ? chrome.i18n.getMessage("failed") + " " + previousError
          : chrome.i18n.getMessage("complete"),
      );
    const row = document.createElement("li");
    const result = document.createElement("span");
    row.append(label, result);
    historyList.append(row);
    current = { label, result, start: now };
    statusText.textContent = label;
    update(now);
    historyList.scrollTop = historyList.scrollHeight;
  }

  step(chrome.i18n.getMessage("starting"));
  const timer = setInterval(() => update(performance.now()), 100);
  function finish(error) {
    clearInterval(timer);
    update(
      performance.now(),
      error
        ? chrome.i18n.getMessage("failed")
        : chrome.i18n.getMessage("complete"),
    );
    progress.className = error ? "failed" : "done";
    statusText.textContent = error
      ? chrome.i18n.getMessage("failure")
      : chrome.i18n.getMessage(copy ? "copyDone" : "success");
    review.hidden = !error;
    if (error) {
      failure.textContent =
        chrome.i18n.getMessage("failedStep", current.label) + "\n" + error;
      actions.inert = false;
    } else {
      setTimeout(() => window.close(), 300);
    }
  }
  return { step, finish };
}

function readClipboard() {
  const field = document.createElement("textarea");
  document.body.appendChild(field);
  try {
    field.focus();
    if (!document.execCommand("paste") || !field.value.trim()) return null;
    return field.value;
  } finally {
    field.remove();
  }
}

const methods = {
  "version-list": "versionList",
  "note-convert": "noteConvert",
  copy_web_from_clipboard: "copyWebFromText",
  "folder-list": "folderList",
  open_folder: "openFolder",
  open_file: "openFile",
  open_folder_from_clipboard: "openFolderFromText",
  open_file_from_clipboard: "openFileFromText",
  open_web_from_clipboard: "openWebFromText",
};

actions.addEventListener("click", (event) => {
  const button = event.target.closest(".open_type, .copy-type");
  if (!button || button.disabled || actions.inert) return;
  const method = methods[button.id] ?? "sendCopyRequest";
  const request = { method, index: button.dataset.index };
  const { step, finish } = startProgress(["sendCopyRequest", "versionList", "copyWebFromText"].includes(method));
  if (method.endsWith("FromText")) {
    step(chrome.i18n.getMessage("readClipboard"));
    try {
      request.text = readClipboard();
    } catch {
      return finish(chrome.i18n.getMessage("pasteError"));
    }
    if (!request.text) return finish(chrome.i18n.getMessage("emptyClipboard"));
  }

  step(chrome.i18n.getMessage("connect"));
  try {
    const port = chrome.runtime.connect({ name: "popup" });
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      finish(chrome.i18n.getMessage("disconnected"));
    });
    port.onMessage.addListener(
      ({ label, previousError, error, status, done, clipboard }) => {
        if (label) return step(label, previousError);
        port.disconnect();
        if (clipboard) return finish(copyItems([clipboard]));
        finish(done ? null : error + (status ? " (HTTP " + status + ")" : ""));
      },
    );
    port.postMessage(request);
  } catch {
    finish(chrome.i18n.getMessage("connectionError"));
  }
});

function setAvailability(button, reason) {
  button.disabled = Boolean(reason);
  if (reason) button.title = reason;
}

async function setText() {
  const state = await chrome.runtime
    .sendMessage({ method: "getPopupState" })
    .catch(() => null);
  const notice = document.getElementById("notice");
  const reason = state?.reason ?? chrome.i18n.getMessage("pageError");
  notice.textContent = reason;
  notice.hidden = !reason;
  for (const id of ["open_folder", "open_file"]) {
    setAvailability(document.getElementById(id), reason);
  }
  if (!state) return;
  document.getElementById("version-list").hidden = !state.file;
  document.getElementById("note-convert").hidden = !(state.folder || state.file || state.note);
  document.getElementById("folder-list").hidden = !state.folder;

  const message = document.getElementById("message");
  if (state.needsSetup) {
    message.textContent = chrome.i18n.getMessage("setup");
    message.style.display = "block";
  }

  const template = document.getElementById("copy-setting-button-template");
  const buttons = document.getElementById("copy-settings-buttons");
  const visible = state.copies
    .map((setting, index) => ({ ...setting, index }))
    .filter((item) => !item.hidden);
  if (!visible.length) buttons.textContent = chrome.i18n.getMessage("noCopies");
  let secondColumn = false;
  visible.forEach(({ name, reason, icon, width, index }, position) => {
    const item = template.content.cloneNode(true);
    const button = item.querySelector(".copy-type");
    button.querySelector("span").textContent = name;
    addIcon(button, icon, 16);
    const next = visible[position + 1];
    const wide =
      width === "full" ||
      (width === "auto" && !secondColumn && (!next || next.width === "full"));
    button.classList.toggle("wide", wide);
    secondColumn = !wide && !secondColumn;
    const primary = index === state.defaultIndex;
    button.classList.toggle("primary-copy", primary);
    button.title = primary
      ? name + " · " + chrome.i18n.getMessage("copyDefaultLabel")
      : name;
    button.id = `name${index}`;
    button.dataset.index = index;
    setAvailability(button, reason);
    buttons.appendChild(item);
  });
  return state;
}

const popupReady = setText();
const shortcutTargets = new Map([
  ["copy-default", ".primary-copy"],
  ["open-folder", "#open_folder"],
  ["open-file", "#open_file"],
  ["clipboard-folder", "#open_folder_from_clipboard"],
]);

if (chrome.extension.getViews({ type: "popup" }).includes(window)) {
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (
      sender.tab ||
      message.method !== "popupShortcut" ||
      !shortcutTargets.has(message.command)
    )
      return;
    (async () => {
      await popupReady;
      const [tab] = await chrome.tabs.query({
        active: true,
        currentWindow: true,
      });
      if (tab?.id !== message.tabId) return;
      const button = document.querySelector(
        shortcutTargets.get(message.command),
      );
      if (!button) return;
      if (!button.disabled) button.click();
      else {
        const notice = document.getElementById("notice");
        notice.textContent = button.title;
        notice.hidden = false;
      }
    })().then(
      () => respond(true),
      () => respond(false),
    );
    return true;
  });
}

// Opening the popup must not trigger a Box request or start Helper.
async function showChecks() {
  const keys = ["apiCheck", "helperCheck"];
  const [cached, popupState] = await Promise.all([
    chrome.storage.session.get(keys),
    popupReady,
  ]);
  for (const key of keys) {
    const button = document.getElementById(key);
    const check = cached[key];
    const fresh = check && Date.now() - check.time < 15 * 60 * 1000;
    const state = fresh
      ? check.state
      : key === "apiCheck" && popupState?.apiConfigured === false
      ? "setupNeeded"
      : "unchecked";
    button.dataset.state = state;
    button.title =
      button.textContent +
      " · " +
      chrome.i18n.getMessage(state) +
      (fresh ? " · " + new Date(check.time).toLocaleTimeString() : "");
    button.setAttribute("aria-label", button.title);
    button.onclick = async () => {
      await chrome.storage.session.set({
        diagnosticTarget: { target: key, time: Date.now() },
      });
      await chrome.runtime.openOptionsPage();
    };
  }
}
showChecks();

async function showSource() {
  const { diffSource: source } = await chrome.storage.session.get("diffSource");
  const card = document.getElementById("source-card");
  card.hidden = !source;
  if (!source) return;
  const link = document.getElementById("source-open");
  link.href = source.url;
  link.title = link.textContent = source.name;
  const path = document.getElementById("source-path");
  path.title = path.textContent = source.path;
  const reverse = document.getElementById("source-reverse");
  reverse.checked = source.reverse;
  reverse.onchange = () =>
    chrome.storage.session.set({
      diffSource: { ...source, reverse: reverse.checked },
    });
  document.getElementById("source-clear").onclick = () =>
    chrome.storage.session.remove("diffSource");
  const compare = document.getElementById("source-compare");
  const [tab] = await chrome.tabs.query({
    active: true,
    lastFocusedWindow: true,
  });
  const id = tab?.url?.match(
    /^https:\/\/(?:[\w-]+\.)*app\.box\.com\/file\/(\d+)(?:[/?#]|$)/,
  )?.[1];
  compare.disabled = !id || id === source.id;
  compare.title = compare.disabled
    ? chrome.i18n.getMessage("diffFilesOnly")
    : "";
  compare.onclick = async () => {
    const { step, finish } = startProgress(false);
    step(chrome.i18n.getMessage("diffStarting"));
    const reply = await chrome.runtime
      .sendMessage({ method: "compareCurrent", url: tab.url })
      .catch(() => null);
    finish(
      reply?.ok ? null : reply?.error || chrome.i18n.getMessage("diffFailed"),
    );
  };
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "session" && changes.diffSource) showSource();
});
showSource();

async function showPreviewControls() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab?.id || !/^https:\/\/(?:[\w-]+\.)*app\.box\.com\//.test(tab.url)) return;
  const send = (method) =>
    chrome.tabs.sendMessage(tab.id, { method }).catch(() => null);
  const button = document.getElementById("preview-controls");
  const label = button.querySelector("span");
  function update(state) {
    button.hidden = !state;
    if (state) label.textContent = chrome.i18n.getMessage(
      state.hidden ? "restorePreviewControls" : "hidePreviewControls",
    );
  }
  const state = await send("previewControls");
  if (!state) return;
  addIcon(button, "appearance");
  update(state);
  button.onclick = async () => update(await send("togglePreviewControls"));
}
showPreviewControls();

async function showMarkdownTools() {
  const [tab] = await chrome.tabs.query({
    active: true,
    lastFocusedWindow: true,
  });
  if (chrome.sidePanel?.open && /^https:\/\/(?:[\w-]+\.)*app\.box\.com\//.test(tab?.url)) {
    const panel = document.getElementById("markdown-panel");
    panel.hidden = false;
    addIcon(panel, "dual");
    panel.onclick = async () => {
      try {
        await chrome.sidePanel.open({ windowId: tab.windowId });
        window.close();
      } catch {
        const notice = document.getElementById("notice");
        notice.textContent = chrome.i18n.getMessage("mdPanelError");
        notice.hidden = false;
      }
    };
  }
  if (
    !tab?.id ||
    !/^https:\/\/(?:[\w-]+\.)*app\.box\.com\/file\/\d+\/?(?:#.*)?$/.test(
      tab.url,
    )
  )
    return;
  const send = (method) =>
    chrome.tabs
      .sendMessage(
        tab.id,
        { method, path: new URL(tab.url).pathname },
        { frameId: 0 },
      )
      .catch(() => false);
  const tools = await send("markdownTools");
  if (!tools) return;
  function action(id, method, icon) {
    const button = document.getElementById(id);
    addIcon(button, icon);
    button.hidden = false;
    button.onclick = async () => {
      if (await send(method)) return window.close();
      const notice = document.getElementById("notice");
      notice.textContent = chrome.i18n.getMessage("mdNoPreview");
      notice.hidden = false;
    };
  }
  action("markdown-outline", "markdownOutline", "guide");
  if (tools.check) action("markdown-check", "markdownCheck", "link");
  document.getElementById("markdown-tools").hidden = false;
}
showMarkdownTools();

"use strict";

const progress = document.getElementById("progress");
const actions = document.getElementById("actions");
const statusText = document.getElementById("status");
const failure = document.getElementById("failure");
const historyList = document.getElementById("history");
const total = document.getElementById("total");
const elapsed = document.getElementById("elapsed");

function duration(ms) {
  return ms < 1000 ? Math.round(ms) + " ms" : (ms / 1000).toFixed(1) + " 秒";
}

function startProgress() {
  const start = performance.now();
  let current;
  actions.inert = true;
  progress.hidden = false;
  progress.className = "running";
  failure.textContent = "";
  historyList.replaceChildren();
  window.scrollTo(0, 0);

  function update(now, state = "実行中") {
    total.textContent = duration(now - start);
    elapsed.textContent = duration(now - current.start);
    current.result.textContent = state + " · " + elapsed.textContent;
  }

  function step(label, previousError) {
    const now = performance.now();
    if (current) update(now, previousError ? "失敗 " + previousError : "完了");
    const row = document.createElement("li");
    const result = document.createElement("span");
    row.append(label, result);
    historyList.append(row);
    current = { label, result, start: now };
    statusText.textContent = label;
    update(now);
    historyList.scrollTop = historyList.scrollHeight;
  }

  step("処理を開始しています");
  const timer = setInterval(() => update(performance.now()), 100);
  function finish(error) {
    clearInterval(timer);
    update(performance.now(), error ? "失敗" : "完了");
    progress.className = error ? "failed" : "done";
    statusText.textContent = error
      ? "処理に失敗しました"
      : "処理が完了しました";
    if (error) {
      failure.textContent = "失敗箇所「" + current.label + "」" + "\n" + error;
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
  open_folder: "openFolder",
  open_file: "openFile",
  open_folder_from_clipboard: "openFolderFromText",
  open_file_from_clipboard: "openFileFromText",
};

actions.addEventListener("click", (event) => {
  const button = event.target.closest(".open_type, .copy-type");
  if (!button || actions.inert) return;
  const method = methods[button.id] ?? "sendCopyRequest";
  const request = { method, index: button.dataset.index };
  const { step, finish } = startProgress();
  if (method.endsWith("FromText")) {
    step("クリップボードを読み取っています");
    try {
      request.text = readClipboard();
    } catch {
      return finish("クリップボードを読み取れませんでした。");
    }
    if (!request.text)
      return finish("パスをコピーしてから再実行してください。");
  }

  step("バックグラウンドに接続しています");
  try {
    const port = chrome.runtime.connect({ name: "popup" });
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      finish("バックグラウンドとの接続が切れました。");
    });
    port.onMessage.addListener(
      ({ label, previousError, error, status, done }) => {
        if (label) return step(label, previousError);
        port.disconnect();
        finish(done ? null : error + (status ? " (HTTP " + status + ")" : ""));
      },
    );
    port.postMessage(request);
  } catch {
    finish("バックグラウンドに接続できません。");
  }
});

async function setText() {
  const options = await chrome.storage.sync.get();

  const messageElement = document.getElementById("message");
  if (!options.clientId || !options.clientSecret) {
    messageElement.innerHTML =
      "clientId or clientSecret is missing. Set the Client ID and Client Secret in the options of this extension.";

    const optionLink = document.createElement("a");
    optionLink.href = chrome.runtime.getURL("src/options.html");
    optionLink.textContent = "[Extention Options]";
    optionLink.target = "_blank";

    messageElement.appendChild(document.createElement("br"));
    messageElement.appendChild(optionLink);

    messageElement.style.display = "block";
  } else {
    messageElement.innerHTML = "";
    messageElement.style.display = "none";
  }

  const copySettings = options.copySettings;
  const copySettingButtonTemplate = document.getElementById(
    "copy-setting-button-template",
  );
  const copySettingsButtonsElement = document.getElementById(
    "copy-settings-buttons",
  );

  if (copySettings && copySettings.length > 0) {
    for (let i = 0; i < copySettings.length; i++) {
      const setting = copySettingButtonTemplate.content.cloneNode(true);
      const settingButtonElement = setting.querySelector(".copy-type");
      settingButtonElement.textContent = copySettings[i]["name"];
      settingButtonElement.id = `name${i}`;
      copySettingsButtonsElement.appendChild(settingButtonElement);
      settingButtonElement.dataset.index = i;
    }
  }
}

document.addEventListener("DOMContentLoaded", setText);

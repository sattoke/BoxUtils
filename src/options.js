"use strict";

const STORAGE_VERSION = 2;

const guide = document.documentElement.lang === "ja" ? "README.ja.html" : "README.html";
for (const link of document.querySelectorAll("a[data-guide]")) {
  link.href = chrome.runtime.getURL(guide) + link.dataset.guide;
}

// Compare editable fields in display order, including dynamically added rows.
// Keep the baseline in this page only. Never persist it in exported settings.
const savedPanels = new Map();
let previousAuthStatus;

function panelValues(panel) {
  return Array.from(
    panel.querySelectorAll(
      "input:not([readonly]), textarea, #theme, #row-mode, .copy-width, .copy-menu, .diff-mode",
    ),
    (field) => (field.type === "checkbox" ? field.checked : field.value),
  );
}

function warnBeforeLeaving(event) {
  event.preventDefault();
  event.returnValue = true;
}

function updateUnsaved() {
  const tabs = document.querySelectorAll(".tab");
  let unsaved = false;
  let index = 0;
  for (const [panel, saved] of savedPanels) {
    const values = panelValues(panel);
    const changed =
      values.length !== saved.length ||
      values.some((value, i) => value !== saved[i]);
    tabs[index++].classList.toggle("modified", changed);
    if (panel.id === "setup" && credentialsEdited !== changed) {
      const status = byId("auth-status");
      if (changed) {
        previousAuthStatus = status.textContent;
        status.textContent = msg("saveHint");
      } else if (status.textContent === msg("saveHint")) {
        status.textContent = previousAuthStatus;
      }
      credentialsEdited = changed;
      byId("box-summary").classList.toggle("editing", changed);
    }
    unsaved ||= changed;
  }
  const indicator = byId("unsaved");
  if (indicator.hidden === !unsaved) return;
  indicator.hidden = !unsaved;
  if (unsaved) byId("status").textContent = "";
  document.title = (unsaved ? "● " : "") + msg("optionsTitle");
  if (unsaved) window.addEventListener("beforeunload", warnBeforeLeaving);
  else window.removeEventListener("beforeunload", warnBeforeLeaving);
}

function markSaved(panel) {
  for (const item of panel ? [panel] : document.querySelectorAll(".panel"))
    savedPanels.set(item, panelValues(item));
  updateUnsaved();
}

function trackChanges() {
  markSaved();
  document.addEventListener("input", updateUnsaved);
  document.addEventListener("change", updateUnsaved);
  const rows = new MutationObserver(updateUnsaved);
  for (const id of [
    "copy-settings-container",
    "search-replace-container",
    "badge-settings-container",
    "diff-rules",
  ])
    rows.observe(byId(id), { childList: true });
}

// Examples populate editable text only. The Helper supplies both file paths.
const diffExamples = new Map([
  ["WinMerge", '"C:\\Program Files\\WinMerge\\WinMergeU.exe" /e /maximize'],
  ["Beyond Compare 5", '"C:\\Program Files\\Beyond Compare 5\\BCompare.exe"'],
  ["Beyond Compare 4", '"C:\\Program Files\\Beyond Compare 4\\BCompare.exe"'],
  ["KDiff3", '"C:\\Program Files\\KDiff3\\kdiff3.exe"'],
]);

function commandExamples(input) {
  const select = document.createElement("select");
  select.className = "diff-examples";
  select.setAttribute("aria-label", msg("commandExample"));
  select.add(new Option(msg("diffExamples"), ""));
  select.options[0].disabled = true;
  for (const [tool, command] of diffExamples) {
    const option = new Option(tool, tool);
    option.title = command;
    select.add(option);
  }
  select.value = "";
  select.onchange = () => {
    const tool = select.value;
    const command = diffExamples.get(tool);
    select.value = "";
    if (!command || input.disabled || command === input.value) return;
    if (
      input.value.trim() &&
      !Array.from(diffExamples.values()).includes(input.value) &&
      !confirm(msg("diffReplace", tool))
    )
      return;
    input.value = command;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.focus();
    input.select();
  };
  return select;
}

const defaultCommand = byId("diff-command-options");
defaultCommand.after(commandExamples(defaultCommand));

let diffRowNumber = 0;
function diffField(control, key) {
  const field = document.createElement("div");
  const label = document.createElement("label");
  control.id = "diff-" + key + "-" + diffRowNumber;
  label.htmlFor = control.id;
  label.textContent = msg(key);
  field.append(label, control);
  return field;
}

function addDiffRule(rule) {
  diffRowNumber++;
  const row = document.createElement("div");
  const extensions = document.createElement("input");
  extensions.type = "text";
  extensions.placeholder = "doc, docx";
  extensions.className = "diff-extensions";
  extensions.value = rule?.extensions.join(", ") ?? "";
  const command = document.createElement("input");
  command.type = "text";
  command.className = "diff-command";
  const mode = document.createElement("select");
  mode.className = "diff-mode";
  const examples = commandExamples(command);
  for (const name of diffModes)
    mode.add(new Option(msg("diffMode_" + name), name));
  mode.value = rule?.preprocess ?? "none";
  mode.onchange = () => {
    examples.disabled = command.disabled = mode.value === "cells";
    command.placeholder = msg(command.disabled ? "diffBrowser" : "diffInherit");
  };
  mode.onchange();
  command.setAttribute("aria-describedby", "diff-rule-help");
  command.value = rule?.command ?? "";
  const remove = document.createElement("button");
  remove.type = "button";
  remove.textContent = msg("remove");
  remove.onclick = () => row.remove();
  const commandField = diffField(command, "command");
  commandField.className = "diff-command-group";
  commandField.append(examples);
  row.append(
    diffField(extensions, "diffExtensions"),
    diffField(mode, "diffPreprocess"),
    commandField,
    remove,
  );
  byId("diff-rules").append(row);
  if (!rule) extensions.focus();
}
byId("add-diff-rule").onclick = () => addDiffRule();

function readDiffRule(row) {
  return {
    extensions: row
      .querySelector(".diff-extensions")
      .value.trim()
      .split(/[,、，\s]+/),
    command: row.querySelector(".diff-command").value,
    preprocess: row.querySelector(".diff-mode").value,
  };
}

function readDriveRoots() {
  const roots = {};
  for (const name of Object.keys(DRIVE_DEFAULTS)) {
    const value = document.getElementById(name).value.trim();
    if (value) roots[name] = value;
  }
  return roots;
}

function validateDriveRoots(roots) {
  for (const [name, value] of Object.entries(roots)) {
    const windows = name.startsWith("boxdrive_win");
    const valid = windows
      ? isAbsoluteWindowsRoot(
          name === "boxdrive_win"
            ? value.replace(/^%USERPROFILE%(?=[\\/]|$)/i, "C:\\User")
            : value,
        )
      : /^(?:~?\/|~$)/.test(value);
    if (!valid) {
      document.querySelectorAll(".tab")[1].click();
      const field = document.getElementById(name);
      field.setCustomValidity(
        windows
          ? chrome.i18n.getMessage("invalidWindows")
          : chrome.i18n.getMessage("invalidMac"),
      );
      field.reportValidity();
      field.addEventListener("input", () => field.setCustomValidity(""), {
        once: true,
      });
      return false;
    }
  }
  return true;
}

/**
 * オプション設定の画面の値をchrome.storageに保存する。
 */
async function saveOptions() {
  const seen = new Set();
  const rules = [];
  for (const row of byId("diff-rules").children) {
    try {
      const rule = normalizeDiffRule(readDiffRule(row), seen);
      if (
        rule.preprocess !== "cells" &&
        !rule.command &&
        !byId("diff-command-options").value.trim()
      ) {
        showTab("diff");
        const command = row.querySelector(".diff-command");
        command.setCustomValidity(msg("diffNeedCommand"));
        command.reportValidity();
        command.setCustomValidity("");
        return;
      }
      rules.push(rule);
    } catch {
      showTab("diff");
      const field = row.querySelector(".diff-extensions");
      field.setCustomValidity(msg("diffInvalid"));
      field.reportValidity();
      field.setCustomValidity("");
      return;
    }
  }
  const driveRoots = readDriveRoots();
  if (!validateDriveRoots(driveRoots)) return;
  for (const field of document.querySelectorAll(
    "#search-replace-container input",
  )) {
    const pair = field.parentElement.querySelectorAll("input");
    if (!field.value && (pair[0].value || pair[1].value)) {
      showTab("conversion");
      field.setCustomValidity(msg("incompleteRule"));
      field.reportValidity();
      field.setCustomValidity("");
      return;
    }
  }
  const panels = document.querySelector(".panel-group");
  panels.inert = true;
  byId("save").disabled = true;
  try {
    await persistOptions(driveRoots, rules);
  } catch {
    byId("status").textContent = msg("saveError");
  } finally {
    panels.inert = false;
    byId("save").disabled = false;
  }
}

async function persistOptions(driveRoots, rules) {
  try {
    await chrome.storage.local.set({ driveRoots });
  } catch {
    document.getElementById("status").textContent =
      chrome.i18n.getMessage("saveRootsError");
    return;
  }
  if (credentialsEdited) {
    try {
      await setupCall("save", credentials());
      await refreshAuthStatus();
      markSaved(byId("setup"));
    } catch (error) {
      document.getElementById("status").textContent = error.message;
      return;
    }
  }

  // パスコピー設定
  const copySettings = Array.from(
    copyList.querySelectorAll(".copy-setting"),
    readCopy,
  );

  // 詳細日時表示設定
  const detailedDateTime = document.getElementById("detailed-datetime").checked;

  // パス変換設定
  const searchInputs = document.getElementsByClassName(
    "path-conversion-search",
  );
  const replaceInputs = document.getElementsByClassName(
    "path-conversion-replace",
  );
  const pathConversionRules = [];

  for (let i = 0; i < searchInputs.length; i++) {
    const searchInput = searchInputs[i].value;
    const replaceInput = replaceInputs[i].value;

    if (searchInput && replaceInput) {
      pathConversionRules.push({
        search: searchInput,
        replace: replaceInput,
      });
    }
  }

  // バッジ設定
  const badgeSettingsContainer = document.getElementById(
    "badge-settings-container",
  );

  const badgeSettings = [];
  for (let i = 0; i < badgeSettingsContainer.rows.length; i++) {
    const row = badgeSettingsContainer.rows[i];
    const inputs = row.getElementsByTagName("input");
    const rowData = {};

    rowData.badgeSettingId = row.id;

    for (let j = 0; j < inputs.length; j++) {
      const key = inputs[j].classList[0]; // クラス名をキー名として使う
      rowData[key] = inputs[j].value;
    }
    badgeSettings.push(rowData);
  }

  // Diff設定
  const diffSettings = {
    diffCommandOptions: byId("diff-command-options").value.trim(),
    rules,
  };

  await chrome.storage.sync.set({
    initialized: true,
    storageVersion: STORAGE_VERSION,
    copySettings,
    theme: byId("theme").value,
    rowActions: {
      mode: byId("row-mode").value,
      open: byId("row-open").checked,
      copy: byId("row-copy").checked,
      more: byId("row-more").checked,
      breadcrumbs: byId("row-breadcrumbs").checked,
    },
    detailedDateTime,
    markdownUpdates: byId("markdown-updates").checked,
    markdownReader: byId("markdown-reader").checked,
    markdownImages: byId("markdown-images").checked,
    markdownLinks: byId("markdown-links").checked,
    pathConversionRules,
    badgeSettings,
    diffSettings,
  });
  removedCopies.length = 0;
  renumberCopies();
  markSaved();
  const status = byId("status");
  status.textContent = msg("saved");
  setTimeout(() => {
    if (status.textContent === msg("saved")) status.textContent = "";
  }, 750);
}

/**
 * chrome.storageの保存値を元にオプション設定を画面に表示する。
 */
async function restoreOptions() {
  const { driveRoots = {} } = await chrome.storage.local.get("driveRoots");
  for (const [name, fallback] of Object.entries(DRIVE_DEFAULTS)) {
    const field = document.getElementById(name);
    field.value = driveRoots[name] ?? "";
    if (fallback) field.placeholder = fallback;
  }
  const options = await chrome.storage.sync.get(PORTABLE_KEYS);

  const buttons = options.rowActions ?? {};
  const mode = byId("row-mode");
  mode.value = buttons.mode ?? "hover";
  for (const key of ["open", "copy", "more", "breadcrumbs"])
    byId("row-" + key).checked = buttons[key] !== false;
  mode.onchange = () => (byId("row-choices").hidden = mode.value === "off");
  mode.onchange();
  byId("theme").value = options.theme ?? "system";
  applyTheme(byId("theme").value);
  byId("theme").onchange = () => applyTheme(byId("theme").value);
  await refreshAuthStatus();

  // パスコピー設定
  (options.copySettings ?? []).forEach((preset) =>
    addCopySetting(preset, null, options.copySettings.length === 1),
  );

  // 詳細日時表示設定
  document.getElementById("detailed-datetime").checked =
    options.detailedDateTime;
  byId("markdown-updates").checked = options.markdownUpdates !== false;
  byId("markdown-reader").checked = options.markdownReader !== false;
  byId("markdown-images").checked = options.markdownImages !== false;
  byId("markdown-links").checked = options.markdownLinks !== false;

  // パス変換設定
  const container = document.getElementById("search-replace-container");
  const addButton = document.getElementById("addInputPair");
  const pathConversionRules = options.pathConversionRules;

  if (!pathConversionRules || pathConversionRules.length == 0) {
    const searchInput = document.createElement("input");
    searchInput.type = "text";
    searchInput.className = "path-conversion-search";
    searchInput.placeholder = chrome.i18n.getMessage("searchString");

    const replaceInput = document.createElement("input");
    replaceInput.type = "text";
    replaceInput.className = "path-conversion-replace";
    replaceInput.placeholder = chrome.i18n.getMessage("replaceString");

    const div = document.createElement("div");

    const removeButton = document.createElement("button");
    removeButton.textContent = chrome.i18n.getMessage("remove");
    removeButton.className = "path-conversion-remove";
    removeButton.onclick = () => {
      container.removeChild(div);
    };

    div.appendChild(searchInput);
    div.appendChild(replaceInput);
    div.appendChild(removeButton);

    addButton.before(div);
  } else {
    for (let i = 0; i < pathConversionRules.length; i++) {
      const searchInput = document.createElement("input");
      searchInput.type = "text";
      searchInput.className = "path-conversion-search";
      searchInput.value = pathConversionRules[i].search;

      const replaceInput = document.createElement("input");
      replaceInput.type = "text";
      replaceInput.className = "path-conversion-replace";
      replaceInput.value = pathConversionRules[i].replace;

      const div = document.createElement("div");

      const removeButton = document.createElement("button");
      removeButton.textContent = chrome.i18n.getMessage("remove");
      removeButton.className = "path-conversion-remove";
      removeButton.onclick = () => {
        container.removeChild(div);
      };

      div.appendChild(searchInput);
      div.appendChild(replaceInput);
      div.appendChild(removeButton);

      addButton.before(div);
    }
  }

  // バッジ設定
  const badgeSettings = options.badgeSettings;
  const badgeSettingTemplate = document.getElementById(
    "badge-setting-template",
  );
  const badgeSettingsContainer = document.getElementById(
    "badge-settings-container",
  );

  if (badgeSettings && badgeSettings.length > 0) {
    for (let i = 0; i < badgeSettings.length; i++) {
      const setting = badgeSettingTemplate.content.cloneNode(true);
      const badgeSettingContainer = setting.querySelector(
        ".badge-setting-container",
      );

      badgeSettingContainer.id = badgeSettings[i].badgeSettingId;

      const inputs = setting.querySelectorAll("input");
      for (let j = 0; j < inputs.length; j++) {
        const key = inputs[j].classList[0]; // クラス名をキー名として使う
        inputs[j].value = badgeSettings[i][key];
      }
      setting.querySelector(".badge-setting-remove").onclick = (event) => {
        badgeSettingsContainer.removeChild(event.target.parentNode.parentNode);
      };
      badgeSettingsContainer.appendChild(setting);
    }
  }

  // Diff設定
  byId("diff-rules").replaceChildren();
  for (const rule of options.diffSettings?.rules ?? []) addDiffRule(rule);
  if (!options.diffSettings || !options.diffSettings.diffCommandOptions) {
    document.getElementById("diff-command-options").value = "";
  } else {
    document.getElementById("diff-command-options").value =
      options.diffSettings.diffCommandOptions;
  }
}

/**
 * Path Conversion用の入力欄を追加する。
 */
function addInputPair() {
  const container = document.getElementById("search-replace-container");
  const addButton = document.getElementById("addInputPair");
  const div = document.createElement("div");

  const searchInput = document.createElement("input");
  searchInput.type = "text";
  searchInput.className = "path-conversion-search";
  searchInput.placeholder = chrome.i18n.getMessage("searchString");

  const replaceInput = document.createElement("input");
  replaceInput.type = "text";
  replaceInput.className = "path-conversion-replace";
  replaceInput.placeholder = chrome.i18n.getMessage("replaceString");

  const removeButton = document.createElement("button");
  removeButton.textContent = chrome.i18n.getMessage("remove");
  removeButton.className = "path-conversion-remove";
  removeButton.onclick = () => {
    container.removeChild(div);
  };

  div.appendChild(searchInput);
  div.appendChild(replaceInput);
  div.appendChild(removeButton);

  addButton.before(div);
  //container.appendChild(div);
}

/**
 * バッジ用の入力欄を追加する。
 */
function addBadgeSetting() {
  const badgeSettingTemplate = document.getElementById(
    "badge-setting-template",
  );
  const badgeSettingsContainer = document.getElementById(
    "badge-settings-container",
  );
  const setting = badgeSettingTemplate.content.cloneNode(true);
  const badgeSettingContainer = setting.querySelector(
    ".badge-setting-container",
  );
  badgeSettingContainer.id = generateUUIDv4();

  setting.querySelector(".badge-setting-remove").onclick = () => {
    badgeSettingsContainer.removeChild(badgeSettingContainer);
  };
  badgeSettingsContainer.appendChild(badgeSettingContainer);
}

/**
 * UUID (version-4 variant-1) を生成
 * @returns {string} 生成されたUUID
 */
function generateUUIDv4() {
  const hexDigits = "0123456789abcdef";
  let uuid = "";

  // ハイフン4つ含めて36桁
  for (let i = 0; i < 36; i++) {
    if (i === 8 || i === 13 || i === 18 || i === 23) {
      uuid += "-";
    } else if (i === 14) {
      // 14桁目はversion-4の場合、4固定
      uuid += "4";
    } else {
      const randomIndex = Math.floor(Math.random() * 16);
      // 19桁目の4bitはversion-4 variant-1の場合、下位2bitが乱数、上位2bitが 10 固定
      // https://en.wikipedia.org/wiki/Universally_unique_identifier#Version_4_(random)
      uuid += hexDigits[i === 19 ? (randomIndex & 0x3) | 0x8 : randomIndex];
    }
  }

  // "xxxxxxxx-xxxx-4xxx-Xxxx-xxxxxxxxxxxx" 形式の文字列を返す。
  // "X" は上位2bitが 0b10 となるため "8", "9", "a", "b" のいずれかになる。
  return uuid;
}

/**
 * オプションの設定をエクスポートする。
 * 持ち出し可能な設定だけを JSON ファイルに書き出す。
 * @returns {Promise<void>} エクスポートが完了するまでのPromiseオブジェクト。
 */
async function exportOptions() {
  const items = await chrome.storage.sync.get(PORTABLE_KEYS);
  const jsonData = JSON.stringify(portableSettings(items));
  const downloadLink = document.createElement("a");
  downloadLink.href =
    "data:application/json;charset=utf-8," + encodeURIComponent(jsonData);
  downloadLink.download = "BoxUtilsStorageData.json";

  downloadLink.click();
}

/**
 * オプションの設定をインポートする。
 * JSONファイルを読み込み、その内容を`chrome.storage`にインポートする。
 * インポート後には画面を再読み込みする。
 * @returns {Promise<void>} インポートが完了し、画面を再読み込みするまでのPromiseオブジェクト。
 */
async function importOptions() {
  const fileInput = document.createElement("input");
  fileInput.type = "file";

  await new Promise((resolve) => {
    fileInput.addEventListener("change", resolve);
    fileInput.click();
  });

  const file = fileInput.files[0];
  const reader = new FileReader();

  await new Promise((resolve) => {
    reader.onload = resolve;
    reader.readAsText(file);
  });

  try {
    const data = JSON.parse(reader.result);
    const settings = portableSettings(data);
    if (
      (settings.diffSettings?.diffCommandOptions ||
        settings.diffSettings?.rules?.length) &&
      !confirm(chrome.i18n.getMessage("confirmDiffImport"))
    )
      delete settings.diffSettings;
    if (!byId("unsaved").hidden && !confirm(msg("discardForImport"))) return;
    await chrome.storage.sync.set(settings);
    window.removeEventListener("beforeunload", warnBeforeLeaving);
  } catch {
    document.getElementById("status").textContent =
      chrome.i18n.getMessage("importError");
    return;
  }
  location.reload();
}

async function clearToken(event) {
  await chrome.storage.session.remove("apiCheck");
  if (event.target.id === "clearAccessToken") {
    await chrome.storage.local.remove("access_token");
  } else if (event.target.id === "clearRefreshToken") {
    await chrome.storage.local.remove("refresh_token");
  }
}

/**
 * タブクリック時のコンテンツ切り替えに関するイベントを設定する。
 */
function addTabEvent() {
  addIcon(document.querySelector("aside a"), "guide");
  for (const link of document.querySelectorAll('a[href^="https://"]'))
    addIcon(link, "external", 16, true);
  const tabs = document.getElementsByClassName("tab");
  const manifest = chrome.runtime.getManifest();
  byId("version").textContent =
    "v" + (manifest.version_name ?? manifest.version);
  for (const tab of tabs) {
    addIcon(tab, tab.dataset.i18n);
    tab.setAttribute("aria-current", String(tab.classList.contains("active")));
    tab.addEventListener("click", tabSwitch, false);
  }

  function tabSwitch(event) {
    for (const tab of tabs) {
      tab.classList.toggle("active", tab === event.currentTarget);
      tab.setAttribute("aria-current", String(tab === event.currentTarget));
    }
    window.scrollTo(0, 0);
    document.getElementsByClassName("show")[0].classList.remove("show");
    const index = Array.from(tabs).indexOf(event.currentTarget);
    document.getElementsByClassName("panel")[index].classList.add("show");
  }
}

document.addEventListener("DOMContentLoaded", async () => {
  await restoreOptions();
  initializeSetup();
  trackChanges();
});
document.addEventListener("DOMContentLoaded", addTabEvent, false);
document.getElementById("save").addEventListener("click", saveOptions);
document
  .getElementById("clearAccessToken")
  .addEventListener("click", clearToken);
document
  .getElementById("clearRefreshToken")
  .addEventListener("click", clearToken);

document
  .getElementById("add-copy-setting")
  .addEventListener("click", () =>
    addCopySetting().querySelector("input").focus(),
  );
document.getElementById("addInputPair").addEventListener("click", addInputPair);
document
  .getElementById("add-badge-setting")
  .addEventListener("click", addBadgeSetting);
document.getElementById("export").addEventListener("click", exportOptions);
document.getElementById("import").addEventListener("click", importOptions);

document.getElementById("drive-roots").addEventListener("input", () => {
  for (const setting of document.querySelectorAll(".copy-setting")) {
    setting.dispatchEvent(new Event("rootsChanged"));
  }
});

// Device-only maintenance. No command lines or file paths enter the shareable report.
function initializeDiffHealth() {
  const tools = byId("env-tool"),
    days = byId("cache-days");
  const passed = (ok) => msg(ok ? "envPassed" : "envFailed");
  const detected = (ok) => msg(ok ? "envDetected" : "envMissing");
  const native = async (action, value) =>
    (await setupCall(action, { value })).result;
  for (const n of [7, 30, 90])
    days.add(new Option(msg("cacheDays", String(n)), String(n)));
  chrome.storage.local
    .get("retentionDays")
    .then((data) => (days.value = String(data.retentionDays || 0)));
  function bind(id, output, run) {
    const button = byId(id),
      status = byId(output);
    button.onclick = async () => {
      if (id === "cache-clear" && !confirm(msg("cacheConfirm"))) return;
      button.disabled = true;
      status.textContent = msg("testing");
      try {
        status.textContent = await run();
      } catch (e) {
        status.textContent = e.message || msg("operationError");
      } finally {
        button.disabled = false;
      }
    };
  }
  function usage(result) {
    const lines = ["original", "converted"].map((key) => {
      const item = result[key];
      return (
        msg(key === "original" ? "cacheOriginal" : "cacheConverted") +
        " · " +
        msg("cacheUsage", [
          item.Files.toLocaleString(),
          item.Bytes.toLocaleString(),
        ])
      );
    });
    lines.push(
      msg("cacheResult", [String(result.removed), String(result.skipped)]),
    );
    return lines.join("\n");
  }
  bind("env-probe", "env-result", async () => {
    byId("env-tools").hidden = true;
    byId("env-checks").disabled = byId("cache-controls").disabled = true;
    byId("cache-out").textContent = byId("env-out").textContent = "";
    const r = await setupCall("probe");
    const lines = [msg(r.state, r.version)];
    if (r.state !== "helperReady") return lines.join("\n");
    const has = (key) => r.features.includes(key);
    const toolsFound = r.tools.length ? r.tools : r.diff ? [r.diff] : [];
    lines.push(
      "Box Drive · " + (r.root || msg("notDetected")),
      msg("envTools") + " · " + (toolsFound.join(" / ") || msg("notDetected")),
      [msg("envText"), "Excel HTML", "Excel TSV"]
        .map(
          (title, i) =>
            title +
            " · " +
            detected(has(["officeDiff", "excelDiff", "sheetGrid"][i])),
        )
        .join("　"),
    );
    if (!has("environmentTests") || !has("cacheManagement"))
      lines.push(msg("envUpgrade"));
    if (has("environmentTests")) {
      lines.push(
        ["LibreOffice", "Excel", "PowerPoint"]
          .map(
            (title, i) =>
              title + " · " + detected([r.libre, r.excel, r.powerpoint][i]),
          )
          .join("　"),
      );
      byId("env-checks").disabled = false;
      tools.replaceChildren(...r.tools.map((path) => new Option(path, path)));
      tools.setAttribute("aria-label", msg("envTools"));
      byId("env-tools").hidden = !tools.length;
    }
    if (has("cacheManagement")) {
      byId("cache-controls").disabled = false;
      byId("cache-info").click();
    }
    return lines.join("\n");
  });
  byId("env-use").onclick = () => {
    const command = '"' + tools.value + '"';
    if (
      defaultCommand.value.trim() &&
      defaultCommand.value !== command &&
      !confirm(msg("diffReplace", tools.value))
    )
      return;
    defaultCommand.value = command;
    defaultCommand.dispatchEvent(new Event("input", { bubbles: true }));
    defaultCommand.focus();
  };
  bind("env-run", "env-out", async () =>
    passed((await native("testTool", tools.value)).passed),
  );
  bind("env-command", "env-out", async () => {
    const lines = [];
    for (const input of [
      defaultCommand,
      ...document.querySelectorAll(".diff-command"),
    ]) {
      if (input.disabled || !input.value.trim()) continue;
      const label =
        input === defaultCommand
          ? msg("envDefault")
          : input.parentElement.parentElement.querySelector(".diff-extensions")
              .value;
      lines.push(
        label +
          " · " +
          detected((await native("checkCommand", input.value)).passed),
      );
    }
    return lines.join("\n") || msg("diffNeedCommand");
  });
  bind("env-convert", "env-out", async () => {
    const r = await native("testPreprocess");
    return (
      msg("envText") +
      " · " +
      passed(r.passed) +
      "　" +
      msg("envImages") +
      " · " +
      (r.images === undefined ? msg("notDetected") : passed(r.images))
    );
  });
  bind("cache-info", "cache-out", async () => usage(await native("cacheInfo")));
  bind("cache-clear", "cache-out", async () =>
    usage(await native("cacheClear")),
  );
  bind("cache-open", "cache-out", async () => {
    await native("cacheOpen");
    return msg("success");
  });
  bind("cache-set", "cache-out", async () => {
    await chrome.storage.local.set({ retentionDays: Number(days.value) });
    return msg("cacheApplied");
  });
}
initializeDiffHealth();

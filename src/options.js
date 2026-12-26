"use strict";

const STORAGE_VERSION = 2;

// Compare editable fields in display order, including dynamically added rows.
// Keep the baseline in this page only. Never persist it in exported settings.
const savedPanels = new Map();
let previousAuthStatus;

function panelValues(panel) {
  return Array.from(
    panel.querySelectorAll(
      "input:not([readonly]), textarea, #theme, #row-mode, .copy-width, .copy-menu",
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
  ])
    rows.observe(byId(id), { childList: true });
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
    await persistOptions(driveRoots);
  } catch {
    byId("status").textContent = msg("saveError");
  } finally {
    panels.inert = false;
    byId("save").disabled = false;
  }
}

async function persistOptions(driveRoots) {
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

  // 変更されたバッジ設定に関連するキャッシュは削除する
  const modifiedBadgeIds = await findModifiedBadgeIds(badgeSettings);
  removeBadgeInfoCache(modifiedBadgeIds);

  // Diff設定
  const diffSettings = {
    diffCommandOptions: document.getElementById("diff-command-options").value,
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
 * 指定された新しいバッジ設定配列に対し、現在のバッジ設定から変更または削除された設定のバッジID配列を検索
 *
 * @param {Object[]} newSettings - 新しいバッジ設定を示すオブジェクト配列
 * @returns {string[]} 変更があったバッジ設定のIDの配列。
 */
async function findModifiedBadgeIds(newSettings) {
  const result = await chrome.storage.sync.get("badgeSettings");
  const previousSettings = result.badgeSettings ?? [];

  const modifiedIds = [];

  for (const prevSetting of previousSettings) {
    const newSetting = newSettings.find(
      (item) => item.badgeSettingId === prevSetting.badgeSettingId,
    );

    if (
      !newSetting ||
      JSON.stringify(sortObject(prevSetting)) !==
        JSON.stringify(sortObject(newSetting))
    ) {
      modifiedIds.push(prevSetting.badgeSettingId);
    }
  }

  return modifiedIds;
}

/**
 * オブジェクトのプロパティをソートして新しいオブジェクトを返却
 *
 * @param {Object} obj - ソート対象のオブジェクト
 * @returns {Object} ソートされた新しいオブジェクト
 */
function sortObject(obj) {
  return Object.fromEntries(Object.entries(obj).sort());
}

/**
 * 指定したbadgeSettingId配列を含むバッジ情報キャッシュを削除
 *
 * @param {string[]} badgeSettingIds - 削除対象の badgeSettingId の配列
 */
async function removeBadgeInfoCache(badgeSettingIds) {
  // 現在のキャッシュを取得
  const result = await chrome.storage.local.get("cache");
  const cache = result["cache"] ?? {};

  if (!cache.badgeInfo) {
    return;
  }

  // cache内の各エントリを調査し、指定したbadgeSettingIdを含むエントリを削除
  for (const url in cache.badgeInfo) {
    for (const version in cache.badgeInfo[url]) {
      const badgeCache = cache.badgeInfo[url][version];
      if (badgeSettingIds.includes(badgeCache.badgeSettingId)) {
        // 実際には1URL、1versionしか保存していないはずなのでURLエントリ毎削除
        delete cache.badgeInfo[url];
      }
    }
  }

  // キャッシュを更新
  await chrome.storage.local.set({
    cache: cache,
  });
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
        console.log(setting);
        badgeSettingsContainer.removeChild(event.target.parentNode.parentNode);
      };
      badgeSettingsContainer.appendChild(setting);
    }
  }

  // Diff設定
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
      settings.diffSettings?.diffCommandOptions &&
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

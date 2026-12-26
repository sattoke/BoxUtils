"use strict";

const COPY_PRESETS = [
  ["simpleUrlPreset", "link", "${url_simple}"],
  ["winPreset", "path", "${boxdrive_win}"],
  [
    "bothPreset",
    "folderLink",
    "[BoxDrive] ${boxdrive_win}\\n[BoxWebUI] ${url_simple}",
  ],
  ["markdownPreset", "markdown", "[${boxdrive_win}](${url_simple})"],
  [
    "webPathPreset",
    "pathLink",
    "${boxdrive_win}",
    '<a href="${url_simple}">${boxdrive_win}</a>',
  ],
  ["currentUrl", "web", "${url}"],
  ["fileName", "name", "${file_name}"],
  ["macPreset", "path", "${boxdrive_mac}"],
  [
    "webNamePreset",
    "fileLink",
    "${url_simple}",
    '<a href="${url_simple}">${file_name}</a>',
  ],
  [
    "localPreset",
    "local",
    "${boxdrive_win_absolute}",
    '<a href="${boxdrive_win_file_url}">${file_name}</a>',
  ],
  [
    "dualPreset",
    "dual",
    "${boxdrive_win}",
    '<a href="${url_simple}">${file_name}</a> | <a href="${boxdrive_win_file_url}">Box Drive</a>',
  ],
  [
    "excelPreset",
    "pathCopy",
    "${file_name}\\t${file_size}\\t${modified_at}\\t${modified_by}\\t${url_simple}",
  ],
].map(([key, icon, output, htmlOutput = ""]) => ({
  ...(key === "excelPreset" ? { sheet: true, sheetHeader: true } : {}),
  name: chrome.i18n.getMessage(key),
  icon,
  output,
  htmlOutput,
  search: "",
  replace: "",
}));

// Legacy settings had no icon field. Match formats, never translated names.
function copyIcon(setting) {
  if (Object.hasOwn(setting, "icon"))
    return knownIcon(setting.icon) ? setting.icon : "none";
  const preset = COPY_PRESETS.find(
    (item) =>
      item.output === setting.output &&
      item.htmlOutput === (setting.htmlOutput || "") &&
      !setting.search &&
      !setting.replace,
  );
  return preset?.icon ?? "none";
}

function defaultCopyIndex(settings) {
  const chosen = settings.findIndex(
    (s) => s.hidden !== true && s.isDefault === true,
  );
  return chosen < 0 ? settings.findIndex((s) => s.hidden !== true) : chosen;
}

function copyWidth(setting) {
  return ["half", "full"].includes(setting.width) ? setting.width : "auto";
}

function showInMenu(setting) {
  return typeof setting.menuVisible === "boolean"
    ? setting.menuVisible
    : setting.hidden !== true;
}

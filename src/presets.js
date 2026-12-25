"use strict";

const COPY_PRESETS = [
  ["simpleUrlPreset", "${url_simple}"],
  ["winPreset", "${boxdrive_win}"],
  ["bothPreset", "[BoxDrive] ${boxdrive_win}\\n[BoxWebUI] ${url_simple}"],
  ["markdownPreset", "[${boxdrive_win}](${url_simple})"],
  ["currentUrl", "${url}"],
  ["fileName", "${file_name}"],
  ["macPreset", "${boxdrive_mac}"],
  [
    "webNamePreset",
    "${url_simple}",
    '<a href="${url_simple}">${file_name}</a>',
  ],
  [
    "webPathPreset",
    "${boxdrive_win}",
    '<a href="${url_simple}">${boxdrive_win}</a>',
  ],
  [
    "localPreset",
    "${boxdrive_win_absolute}",
    '<a href="${boxdrive_win_file_url}">${file_name}</a>',
  ],
  [
    "dualPreset",
    "${boxdrive_win}",
    '<a href="${url_simple}">${file_name}</a> | <a href="${boxdrive_win_file_url}">Box Drive</a>',
  ],
].map(([key, output, htmlOutput = ""]) => ({
  name: chrome.i18n.getMessage(key),
  output,
  htmlOutput,
  search: "",
  replace: "",
}));

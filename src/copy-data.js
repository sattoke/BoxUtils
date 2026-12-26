"use strict";

const metadataKeys = [
  "file_id",
  "item_type",
  "file_size",
  "file_size_bytes",
  "file_ext",
  "file_stem",
  "parent_name",
  "created_at",
  "modified_at",
  "created_by",
  "modified_by",
  "version",
];

function localTimestamp(value) {
  if (!value) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return (
    date.getFullYear() +
    "/" +
    pad(date.getMonth() + 1) +
    "/" +
    pad(date.getDate()) +
    " " +
    pad(date.getHours()) +
    ":" +
    pad(date.getMinutes())
  );
}

function displaySize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  const units = ["B", "KB", "MB", "GB", "TB", "PB"];
  let i = 0;
  while (bytes >= 1024 && i < units.length - 1) {
    bytes /= 1024;
    i++;
  }
  return Number(bytes.toFixed(2)) + " " + units[i];
}

function itemVariables(info, type, id) {
  const name = info.name ?? "";
  const dot = name.lastIndexOf(".");
  const extension = type === "file" && dot > 0 && dot < name.length - 1;
  return {
    file_id: id,
    item_type: type,
    file_name: name,
    file_size: displaySize(info.size),
    file_size_bytes: Number.isFinite(info.size) ? String(info.size) : "",
    file_ext: extension ? name.slice(dot + 1) : "",
    file_stem: extension ? name.slice(0, dot) : name,
    parent_name:
      info.parent?.name ?? info.path_collection?.entries?.at(-1)?.name ?? "",
    created_at: localTimestamp(info.created_at),
    modified_at: localTimestamp(info.modified_at),
    created_by: info.created_by?.name ?? "",
    modified_by: info.modified_by?.name ?? "",
    version:
      type === "file" && info.version_number ? "V" + info.version_number : "",
  };
}

function safeSheetCell(value) {
  const text = value.replace(/[\t\r\n]+/g, " ");
  return /^\s*[=+@\-＝＋＠－]/u.test(text) ? "'" + text : text;
}

// Split the template before expanding values so data cannot add columns or rows.
function sheetRow({ output, search, replace, sheetHeader = true }, values) {
  const parts = output.split(/\\t|\t/);
  const pattern = search ? new RegExp(search) : null;
  const cells = parts.map((part) => {
    const text = part.replace(/\$\$|\$\{(.*?)\}/g, (match, key) =>
      match === "$$" ? "$" : Object.hasOwn(values, key) ? values[key] : "",
    );
    return safeSheetCell(pattern ? text.replace(pattern, replace) : text);
  });
  const headers = sheetHeader
    ? parts.map((part) => {
        const key = part.match(/^\$\{(\w+)\}$/)?.[1];
        if (key === "url" || key === "url_simple") return "URL";
        if (key === "file_name" || metadataKeys.includes(key))
          return chrome.i18n.getMessage(`column_${key}`);
        return safeSheetCell(key || part);
      })
    : [];
  return { headers, cells };
}

function sheetText({ headers, cells }) {
  return (headers.length ? headers.join("\t") + "\n" : "") + cells.join("\t");
}

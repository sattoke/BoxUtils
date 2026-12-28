"use strict";

// The versions endpoint excludes the current file. Past versions have IDs,
// but may lack display numbers (e.g. after deletion), so never infer them.
async function versionList(url, step) {
  const msg = chrome.i18n.getMessage;
  const invalid = () => new OperationError(msg("invalidResponse"));
  const request = await folderRequest(step);
  const fields = "id,name,size,modified_at,modified_by";
  const file = await (
    await request(getApiEndpoint(url) + "?fields=" + fields + ",file_version")
  ).json();
  const rows = [msg("versionColumns").split("|")];
  const ids = new Set();
  function add(item, current) {
    const id = current ? item.file_version?.id : item.id;
    if (!/^\d+$/.test(id ?? "") || ids.has(id)) throw invalid();
    ids.add(id);
    rows.push([
      current ? msg("versionLatest") : "",
      id,
      item.name,
      item.size,
      item.modified_at,
      item.modified_by?.name,
    ]);
  }
  add(file, true);
  let offset = 0;
  do {
    step(msg("versionList") + " · " + ids.size);
    const endpoint =
      getVersionsApiEndpoint(url) +
      "?fields=" +
      fields +
      "&limit=100&offset=" +
      offset;
    const page = await (await request(endpoint)).json();
    if (
      !Array.isArray(page.entries) ||
      !Number.isSafeInteger(page.total_count) ||
      page.total_count < 0
    )
      throw invalid();
    for (const item of page.entries) add(item, false);
    const limit = page.limit ?? 100;
    if (!Number.isSafeInteger(limit) || limit < 1) throw invalid();
    offset += limit;
    if (offset >= page.total_count) break;
    if (offset > 10000) throw invalid();
  } while (true);
  function cell(value) {
    const text = String(value ?? "").replace(/[\x00-\x1f]/g, " ");
    return /^\s*[=+@\-"]/.test(text) || /^\d{16,}$/.test(text)
      ? "'" + text
      : text;
  }
  return { message: rows.map((row) => row.map(cell).join("\t")).join("\r\n") };
}

"use strict";

// Match complete Windows path components. Prefer the most specific configured
// root when the local and shared paths overlap.
function webPathParts(path, roots) {
  const normalize = (value) => value.replaceAll("/", "\\").replace(/\\+$/, "");
  const input = normalize(path);
  const base = roots
    .filter(Boolean)
    .map(normalize)
    .filter((root) => {
      const prefix = input.slice(0, root.length);
      return (
        root &&
        prefix.toLowerCase() === root.toLowerCase() &&
        (input.length === root.length || input[root.length] === "\\")
      );
    })
    .sort((a, b) => b.length - a.length)[0];
  if (!base) return null;
  if (input.length === base.length) return [];
  const parts = input.slice(base.length + 1).split("\\");
  if (parts.some((part) => !part || /[<>:"|?*\x00-\x1f]|[. ]$/.test(part)))
    return null;
  return parts;
}

async function clipboardDrivePath(text, step) {
  const invalid = () =>
    new OperationError(chrome.i18n.getMessage("webPathInvalid"));
  const raw = text.trim();
  if (!raw || /[\r\n\0]/.test(raw)) throw invalid();
  step(chrome.i18n.getMessage("convertPath"));
  const path = await convertPath(raw.replace(/^"([^"]+)"$/, "$1"));
  if (!path || /[\r\n\0"]/.test(path)) throw invalid();
  const { driveRoots = {} } = await chrome.storage.local.get("driveRoots");
  const roots = [
    driveRoots.boxdrive_win_absolute,
    driveRoot("boxdrive_win", driveRoots),
    DRIVE_DEFAULTS.boxdrive_win,
  ];
  let parts = webPathParts(path, roots);
  if (
    !parts &&
    !driveRoots.boxdrive_win_absolute &&
    isAbsoluteWindowsRoot(path)
  ) {
    step(chrome.i18n.getMessage("checkingHelper"));
    const { root } = await probeHelper();
    if (root) parts = webPathParts(path, [root]);
  }
  if (!parts) throw invalid();
  return parts;
}

async function folderRequest(step, signal, interactive = true) {
  let token = await getAccessToken(false, step, interactive);
  return async (endpoint) => {
    const get = () =>
      boxRequest(endpoint, {
        signal: interactive ? signal : AbortSignal.any([signal, AbortSignal.timeout(20000)]),
        cache: interactive ? "default" : "no-store",
        headers: { Authorization: "Bearer " + token },
      });
    try {
      return await get();
    } catch (error) {
      if (signal?.aborted || error.status !== 401) throw error;
      step?.(chrome.i18n.getMessage("refreshToken"), "HTTP 401");
      token = await getAccessToken(true, step, interactive);
      return get();
    }
  };
}
async function* folderPages(parent, fields, request) {
  const endpoint = new URL(
    "https://api.box.com/2.0/folders/" + parent + "/items",
  );
  endpoint.searchParams.set("fields", fields);
  endpoint.searchParams.set("usemarker", "true");
  endpoint.searchParams.set("limit", "1000");
  const seen = new Set();
  const invalid = () =>
    new OperationError(chrome.i18n.getMessage("invalidResponse"));

  for (;;) {
    const response = await request(endpoint.href);
    let page;
    try {
      page = await response.json();
    } catch {
      throw invalid();
    }
    if (!Array.isArray(page?.entries)) throw invalid();
    yield page.entries;
    const marker = page.next_marker;
    if (marker == null || marker === "") break;
    if (typeof marker !== "string" || seen.has(marker)) throw invalid();
    seen.add(marker);
    endpoint.searchParams.set("marker", marker);
  }
}
async function findBoxChild(parent, name, request) {
  const key = (value) => value.normalize("NFC").toLowerCase();
  const expected = key(name);
  const invalid = () =>
    new OperationError(chrome.i18n.getMessage("invalidResponse"));
  let match;
  for await (const entries of folderPages(parent, "id,type,name", request)) {
    for (const entry of entries) {
      if (
        typeof entry?.name !== "string" ||
        !["folder", "file"].includes(entry.type)
      )
        continue;
      if (key(entry.name) !== expected) continue;
      if (typeof entry.id !== "string" || !/^\d+$/.test(entry.id))
        throw invalid();
      if (match && (match.type !== entry.type || match.id !== entry.id))
        throw new OperationError(chrome.i18n.getMessage("webPathAmbiguous"));
      match = entry;
    }
  }
  return match;
}

async function openWebPath(text, step, copy = false) {
  const parts = await clipboardDrivePath(text, step);
  let item = { type: "folder", id: "0" };
  if (parts.length) {
    step(chrome.i18n.getMessage("getToken"));
    const request = await folderRequest(step);
    for (const [i, name] of parts.entries()) {
      step(
        chrome.i18n.getMessage("webPathProgress", [
          String(i + 1),
          String(parts.length),
        ]),
      );
      item = await findBoxChild(item.id, name, request);
      if (!item || (item.type !== "folder" && i < parts.length - 1))
        throw new OperationError(chrome.i18n.getMessage("webPathMissing"));
    }
  }
  const url = "https://app.box.com/" + item.type + "/" + item.id;
  if (copy) return { message: url };
  await chrome.tabs.create({ url });
}

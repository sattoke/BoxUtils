"use strict";

function folderTarget(url) {
  const [type, id] = getURLTypeAndIdentifier(url);
  if (type !== "folder" || !boxPage(url))
    throw new OperationError(chrome.i18n.getMessage("listFolderOnly"));
  return new URL("/folder/" + id, url);
}
async function openFolderList(url) {
  const target = folderTarget(url);
  const page = new URL(chrome.runtime.getURL("src/folder-list.html"));
  page.searchParams.set("folder", target.href);
  await chrome.tabs.create({ url: page.href });
}

// The extension tab owns the job. Disconnecting it aborts the in-flight
// request. Only formatted rows are streamed back, never credentials.
function connectFolderList(port) {
  const page = new URL(port.sender.url);
  if (page.href.split("?")[0] !== chrome.runtime.getURL("src/folder-list.html"))
    return port.disconnect();
  const controller = new AbortController();
  const { signal } = controller;
  port.onDisconnect.addListener(() => controller.abort());
  const send = (data) => {
    if (!signal.aborted) port.postMessage(data);
  };
  async function start(options) {
    port.onMessage.removeListener(start);
    try {
      const target = folderTarget(page.searchParams.get("folder"));
      const id = target.pathname.split("/").pop();
      const request = await folderRequest(null, signal);
      const response = await request(
        "https://api.box.com/2.0/folders/" +
          id +
          (options.inspect
            ? "?fields=id,name"
            : "?fields=id,name,path_collection"),
      );
      const root = await response.json();
      if (root.id !== id || !root.name)
        throw new OperationError(chrome.i18n.getMessage("invalidResponse"));
      send({ name: root.name });
      if (!options.inspect)
        await collectFolderRows(target, root, options, request, signal, send);
      send({ done: true });
    } catch (error) {
      send({
        error:
          error instanceof OperationError
            ? error.message
            : chrome.i18n.getMessage("operationError"),
        status: error.status,
      });
    }
  }
  port.onMessage.addListener(start);
}

async function collectFolderRows(
  target,
  root,
  { depth, kind, setting },
  request,
  signal,
  send,
) {
  if (
    !Number.isSafeInteger(depth) ||
    depth < 1 ||
    !["both", "file", "folder"].includes(kind) ||
    typeof setting?.output !== "string"
  )
    throw new OperationError(chrome.i18n.getMessage("unsupported"));
  const invalid = () =>
    new OperationError(chrome.i18n.getMessage("invalidResponse"));
  const parents = root.path_collection?.entries;
  if (root.id !== "0" && !parents?.length) throw invalid();
  const ancestors =
    root.id === "0" ? [] : parents.map(({ name }) => ({ name }));
  const seen = new Set(["folder/" + root.id]);
  const shared = createOutputContext(target.href);
  const fields = ["id", "type", "name"];
  const format =
    setting.output + " " + (setting.sheet ? "" : setting.htmlOutput || "");
  for (const field of [
    "size",
    "modified_by",
    "modified_at",
    "created_by",
    "created_at",
    "version_number",
  ]) {
    const key =
      field === "size"
        ? "file_size"
        : field === "version_number"
        ? "version"
        : field;
    if (format.includes("${" + key)) fields.push(field);
  }
  let count = 0,
    folders = 0;
  async function visit(folder, level, ancestors, relativePath) {
    signal.throwIfAborted();
    const path = [...ancestors, { name: folder.name }];
    send({ count, folders, level });
    for await (const entries of folderPages(
      folder.id,
      fields.join(","),
      request,
    )) {
      let rows = [];
      for (const item of entries) {
        signal.throwIfAborted();
        if (item.type === "web_link") continue;
        if (
          !["folder", "file"].includes(item.type) ||
          typeof item.id !== "string" ||
          !/^\d+$/.test(item.id) ||
          typeof item.name !== "string"
        )
          throw invalid();
        const key = item.type + "/" + item.id;
        if (seen.has(key)) continue;
        seen.add(key);
        if (kind === "both" || item.type === kind) {
          const info = {
            ...item,
            parent: { name: folder.name },
            path_collection: { entries: path },
          };
          const context = { ...shared, info: async () => info };
          const result = await prepareCopy(
            setting,
            target.origin + "/" + key,
            undefined,
            context,
          );
          if (setting.hierarchy && result.rich?.sheet) {
            const sheet = result.rich.sheet;
            const msg = chrome.i18n.getMessage;
            if (sheet.headers.length)
              sheet.headers.unshift(
                msg("listParentPath"),
                msg("column_item_type"),
              );
            sheet.cells.unshift(
              safeSheetCell(relativePath),
              msg(item.type === "folder" ? "listFolderType" : "listFileType"),
            );
            result.message = sheetText(sheet);
          }
          rows.push(result);
          count++;
          if (rows.length === 100) {
            send({ rows, count, folders, level });
            rows = [];
            await new Promise((resolve) => setTimeout(resolve, 0));
          }
        }
        // Flush the parent row before descending, even across API pages.
        if (item.type === "folder" && level < depth) {
          if (rows.length) send({ rows, count, folders, level });
          rows = [];
          await visit(item, level + 1, path, relativePath + "\\" + item.name);
        }
      }
      send({ rows, count, folders, level });
    }
    folders++;
  }
  await visit(root, 1, ancestors, root.name);
  send({ count, folders });
}

// A short-lived port per operation lets the panel cancel pagination on close.
function connectFolderTree(port) {
  if (port.sender.url !== chrome.runtime.getURL("src/outline.html"))
    return port.disconnect();
  const controller = new AbortController();
  const { signal } = controller;
  port.onDisconnect.addListener(() => controller.abort());
  async function start({ action, url, index }) {
    port.onMessage.removeListener(start);
    try {
      const [type, id] = getURLTypeAndIdentifier(url);
      if (!boxPage(url) || !id || (action !== "path" && type !== "folder"))
        throw new OperationError(ITEM_REQUIRED);
      const target = new URL("/folder/" + id, url).href;
      let result;
      if (action === "openFolder" || action === "folderList") {
        await runPopupAction({ method: action }, () => {}, { url: target });
      } else if (action === "copy") {
        const { copySettings = [] } = await chrome.storage.sync.get(
          "copySettings",
        );
        if (!copySettings[index] || !showInMenu(copySettings[index]))
          throw new OperationError(chrome.i18n.getMessage("unsupported"));
        result = await prepareCopy(copySettings[index], target);
      } else {
        const request = await folderRequest(null, signal, false);
        const get = async (path) =>
          (await request("https://api.box.com/2.0/" + path)).json();
        const invalid = () =>
          new OperationError(chrome.i18n.getMessage("invalidResponse"));
        const folder = ({ id, name }) => {
          if (
            typeof id !== "string" ||
            !/^\d+$/.test(id) ||
            typeof name !== "string"
          )
            throw invalid();
          return { id, name };
        };
        if (action === "account") {
          const user = await get("users/me?fields=id");
          if (typeof user.id !== "string" || !/^\d+$/.test(user.id))
            throw invalid();
          result = user.id;
        } else if (action === "path") {
          const item = await get(
            (type === "folder" ? "folders/" : "files/") +
              id +
              "?fields=id,name,path_collection",
          );
          if (item.id !== id || !Array.isArray(item.path_collection?.entries))
            throw invalid();
          result = item.path_collection.entries.map(folder);
          if (type === "folder") result.push(folder(item));
          if (!result.length) throw invalid();
        } else if (action === "children") {
          const children = new Map();
          for await (const page of folderPages(id, "id,type,name", request)) {
            signal.throwIfAborted();
            for (const entry of page)
              if (entry.type === "folder" && entry.id !== id)
                children.set(entry.id, folder(entry));
          }
          result = [...children.values()];
        } else throw invalid();
      }
      if (!signal.aborted) port.postMessage({ result });
    } catch (error) {
      if (!signal.aborted)
        port.postMessage({
          error:
            error instanceof OperationError
              ? error.message
              : chrome.i18n.getMessage("operationError"),
        });
    }
  }
  port.onMessage.addListener(start);
}

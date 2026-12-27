"use strict";

const boxDocuments = ["https://*.app.box.com/*"];
const fileLinks = [
  "https://*.app.box.com/file/*",
  "https://*.app.box.com/notes/*",
];
const folderLinks = ["https://*.app.box.com/folder/*"];
const itemLinks = [...fileLinks, ...folderLinks];

function menuActions(settings, source, markdownBase) {
  const msg = chrome.i18n.getMessage;
  const items = [
    { id: "openFolder", title: msg("openFolder"), icon: "folder" },
    {
      id: "openFile",
      title: msg("openFileLabel"),
      icon: "file",
    },
  ];
  items.push({ id: "folderList", title: msg("folderList"), icon: "pathCopy" });
  for (const id of ["diffMark", "diffCompare", "diffClear"])
    items.push({
      id,
      title:
        msg(id) +
        (id === "diffCompare" && source?.name
          ? " · " + source.name.replaceAll("%s", "％s").slice(0, 48)
          : ""),
      icon: "diff",
    });
  items.push({ id: "mdRead", title: msg("mdRead"), icon: "guide" });
  for (const id of markdownActions) {
    if (!markdownBase && id !== "mdBase") continue;
    const suffix =
      id === "mdClear"
        ? " · " + markdownBase.name.replaceAll("%s", "％s").slice(0, 48)
        : "";
    items.push({ id, title: msg(id) + suffix, icon: "markdown" });
  }
  const primary = defaultCopyIndex(settings);
  const visible = settings
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => showInMenu(s));
  if (visible.length) items.push({ id: "copySeparator", type: "separator" });
  if (primary >= 0 && showInMenu(settings[primary]))
    items.push({
      id: "copy-default",
      title: msg("cmdCopy"),
      icon: copyIcon(settings[primary]),
    });
  for (const { s, i } of visible) {
    // Chrome treats %s in menu titles as the current selection.
    const title =
      s.name?.trim().replaceAll("%s", "％s") ||
      msg("copySetting", String(i + 1));
    items.push({ id: "copy-" + i, title, icon: copyIcon(s) });
  }
  return items;
}

function linkMenuItems(settings, source, markdownBase) {
  const items = [
    { id: "boxutils", title: "BoxUtils" },
    ...menuActions(settings, source, markdownBase),
  ];
  return items.map(({ icon, ...item }) => ({
    contexts: ["link"],
    documentUrlPatterns: boxDocuments,
    targetUrlPatterns:
      item.id.startsWith("diff") ||
      item.id === "mdRead" ||
      item.id === "mdBase" ||
      item.id === "mdImage"
        ? [fileLinks[0]]
        : item.id === "folderList"
        ? folderLinks
        : item.id === "openFile"
        ? fileLinks
        : itemLinks,
    ...(item.id === "boxutils" ? {} : { parentId: "boxutils" }),
    ...item,
  }));
}

// Chrome cannot filter non-link menu entries by the DOM node under the cursor.
// Resolve the actual target in the originating document when an item is chosen.
function rowMenuItems(settings, source, markdownBase) {
  const entries = [
    { id: "boxutils", title: "BoxUtils" },
    ...menuActions(settings, source, markdownBase),
  ];
  return entries.map(({ icon, id, ...entry }) => ({
    ...entry,
    id: "row-" + id,
    ...(id === "boxutils" ? {} : { parentId: "row-boxutils" }),
    contexts: ["page", "selection", "image", "video", "audio", "frame"],
    documentUrlPatterns: id === "folderList" ? folderLinks : itemLinks,
  }));
}

// Menu registrations survive service worker shutdown. Serialize rebuilds on sync/import.
let pendingMenus = Promise.resolve();
function refreshLinkMenus() {
  pendingMenus = pendingMenus
    .then(async () => {
      const { copySettings = [] } = await chrome.storage.sync.get(
        "copySettings",
      );
      const { diffSource, markdownBase } = await chrome.storage.session.get([
        "diffSource",
        "markdownBase",
      ]);
      await chrome.contextMenus.removeAll();
      for (const item of [
        ...linkMenuItems(copySettings, diffSource, markdownBase),
        ...rowMenuItems(copySettings, diffSource, markdownBase),
      ]) {
        await new Promise((resolve, reject) =>
          chrome.contextMenus.create(item, () => {
            const error = chrome.runtime.lastError;
            if (error) reject(new Error(error.message));
            else resolve();
          }),
        );
      }
    })
    .catch(() => console.warn("BoxUtils could not refresh link menus."));
  return pendingMenus;
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "session" && (changes.markdownBase || changes.diffSource))
    refreshLinkMenus();
  if (area === "session" && changes.diffSource) {
    chrome.tabs
      .query({ url: boxDocuments })
      .then((tabs) =>
        Promise.all(
          tabs.map((tab) =>
            chrome.tabs
              .sendMessage(
                tab.id,
                {
                  method: "sourceChanged",
                  id: changes.diffSource.newValue?.id,
                },
                { frameId: 0 },
              )
              .catch(() => {}),
          ),
        ),
      );
  }
  if (area === "sync" && changes.copySettings) refreshLinkMenus();
});

chrome.runtime.onStartup.addListener(refreshLinkMenus);
const busyMenuTabs = new Set();

async function onBoxLink({ menuItemId, linkUrl }, tab) {
  const [type, fileId] = getURLTypeAndIdentifier(linkUrl);
  if (!tab?.id || !boxPage(tab.url)) return;
  if (busyMenuTabs.has(tab.id)) return;
  const update = (message, error = false, started = null) =>
    chrome.tabs
      .sendMessage(
        tab.id,
        { method: "linkFeedback", message, error, started },
        { frameId: 0 },
      )
      .catch(() => {});
  const msg = chrome.i18n.getMessage;
  if (!linkUrl) return update(msg("menuNoTarget"), true);
  if (menuItemId === "mdRead") {
    if (type !== "file" || !boxPage(linkUrl))
      return update(msg("mdReadOnlyFile"), true);
    const page = new URL(chrome.runtime.getURL("src/reader.html"));
    page.searchParams.set("file", new URL(linkUrl).origin + "/file/" + fileId);
    return chrome.tabs
      .create({ url: page.href })
      .catch(() => update(msg("operationError"), true));
  }
  if (menuItemId === "folderList") {
    if (type !== "folder") return update(msg("listFolderOnly"), true);
    return openFolderList(linkUrl).catch(() =>
      update(msg("operationError"), true),
    );
  }
  const markdown = markdownActions.includes(menuItemId);
  const diff = ["diffMark", "diffCompare", "diffClear"].includes(menuItemId);
  const copy = /^copy-(default|quick|\d+)$/.exec(menuItemId);
  if (
    !["file", "folder", "notes"].includes(type) ||
    !boxPage(linkUrl) ||
    (!markdown &&
      !diff &&
      !copy &&
      menuItemId !== "openFolder" &&
      menuItemId !== "openFile")
  )
    return update(msg("unsupported"), true);
  const request = copy
    ? { method: "sendCopyRequest", index: copy[1] }
    : { method: type === "folder" ? "openFolder" : menuItemId };
  // Avoid flashing the progress indicator for quick URL copies.
  busyMenuTabs.add(tab.id);
  const started = Date.now();
  let label = msg("starting");
  let progress = Promise.resolve();
  let visible = false;
  const step = (next) => {
    label = next;
    if (visible) progress = progress.then(() => update(next, false, started));
  };
  const timer = setTimeout(() => {
    visible = true;
    step(label);
  }, 250);
  let failure, result;
  try {
    if (markdown)
      result = await markdownCopyMenu(menuItemId, linkUrl, tab.id, step);
    else if (diff) result = await diffMenu(menuItemId, linkUrl, step);
    else await runPopupAction(request, step, { tabId: tab.id, url: linkUrl });
  } catch (error) {
    failure =
      error instanceof OperationError ? error.message : msg("operationError");
  } finally {
    clearTimeout(timer);
    await progress;
    await update(
      failure || result || msg(copy ? "copyDone" : "success"),
      Boolean(failure),
    );
    busyMenuTabs.delete(tab.id);
  }
}

function boxPage(url) {
  try {
    const page = new URL(url);
    return (
      page.protocol === "https:" &&
      /(^|\.)app\.box\.com$/.test(page.hostname) &&
      !page.username &&
      !page.password
    );
  } catch {
    return false;
  }
}

async function onChromeMenu(info, tab) {
  if (!String(info.menuItemId).startsWith("row-")) return onBoxLink(info, tab);
  if (!tab?.id || !boxPage(tab.url)) return;
  const [type] = getURLTypeAndIdentifier(tab.url);
  const menuItemId = info.menuItemId.slice(4);
  let linkUrl = null;
  if (!info.pageUrl || info.pageUrl === tab.url) {
    if (type === "file" || type === "notes") linkUrl = tab.url;
    else if (type === "folder" && !info.frameId)
      linkUrl = await chrome.tabs
        .sendMessage(tab.id, { method: "boxRowTarget" }, { frameId: 0 })
        .catch(() => null);
  }
  return onBoxLink({ menuItemId, linkUrl }, tab);
}

chrome.contextMenus.onClicked.addListener(onChromeMenu);

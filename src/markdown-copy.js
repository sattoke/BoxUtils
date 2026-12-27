"use strict";

const markdownActions = ["mdBase", "mdLink", "mdImage", "mdPath", "mdClear"];

function markdownCopyText(action, base, target) {
  const invalid = () =>
    new OperationError(chrome.i18n.getMessage("mdHierarchy"));
  function ancestors(info) {
    const entries = info.path_collection?.entries;
    if (
      !Array.isArray(entries) ||
      !entries.every(
        (item) => typeof item?.id === "string" && /^\d+$/.test(item.id),
      ) ||
      (info.parent && entries.at(-1)?.id !== info.parent.id) ||
      (info.path_collection.total_count != null &&
        info.path_collection.total_count !== entries.length)
    )
      throw invalid();
    return entries;
  }
  const from = ancestors(base);
  const folder = target.type === "folder";
  const to =
    folder && target.id === "0" ? [target] : [...ancestors(target), target];
  // Only folders share ancestry. File IDs and folder IDs are separate namespaces.
  let common = 0;
  while (
    common < from.length &&
    common < to.length - (folder ? 0 : 1) &&
    from[common].id === to[common].id
  )
    common++;
  if (!common) throw invalid();
  const parts = to.slice(common).map(({ name }) => {
    if (
      typeof name !== "string" ||
      !name ||
      name === "." ||
      name === ".." ||
      /[\\/:\x00-\x1f]/.test(name)
    )
      throw invalid();
    // Encode URL delimiters and Markdown parentheses but keep Unicode readable.
    return name.replace(/[\s"%&#?<>\[\]()`]/gu, (c) =>
      c === "(" ? "%28" : c === ")" ? "%29" : encodeURIComponent(c),
    );
  });
  const up = from.length - common;
  const path =
    (up ? "../".repeat(up) : "./") +
    parts.join("/") +
    (folder && parts.length ? "/" : "");
  if (!markdownPath(path)) throw invalid();
  if (action === "mdPath") return path;
  if (
    action === "mdImage" &&
    (folder || !/[.](png|gif|jpe?g|webp)$/i.test(target.name))
  )
    throw new OperationError(chrome.i18n.getMessage("mdImageOnly"));
  const label = target.name.replace(/[\\[\]*_`<>&~]/g, "\\$&");
  return (action === "mdImage" ? "!" : "") + "[" + label + "](" + path + ")";
}

async function markdownCopyMenu(action, url, tabId, step) {
  const msg = chrome.i18n.getMessage;
  const session = chrome.storage.session;
  if (action === "mdClear") {
    await session.remove("markdownBase");
    return msg("mdCleared");
  }
  const [type, id] = getURLTypeAndIdentifier(url);
  const origin = new URL(url).origin;
  async function loadBase(fileId) {
    const info = await getInfo(origin + "/file/" + fileId, step);
    if (
      info.type !== "file" ||
      info.id !== fileId ||
      !/[.]md$/i.test(info.name)
    )
      throw new OperationError(msg("mdFileOnly"));
    return info;
  }
  if (action === "mdBase") {
    if (type !== "file") throw new OperationError(msg("mdFileOnly"));
    const info = await loadBase(id);
    await session.set({ markdownBase: { id, origin, name: info.name } });
    return msg("mdSelected") + " · " + info.name;
  }
  const { markdownBase: base } = await session.get("markdownBase");
  if (!base || base.origin !== origin)
    throw new OperationError(msg("mdMissing"));
  const from = await loadBase(base.id);
  const target = await getInfo(url, step);
  if (
    target.id !== id ||
    target.type !== (type === "folder" ? "folder" : "file") ||
    !target.name
  )
    throw new OperationError(msg("mdHierarchy"));
  const text = markdownCopyText(action, from, target);
  const { markdownBase: latest } = await session.get("markdownBase");
  if (latest?.id !== base.id || latest.origin !== origin)
    throw new OperationError(msg("mdMissing"));
  await writeTabClipboard(tabId, text, undefined, step);
  return msg("copyDone");
}

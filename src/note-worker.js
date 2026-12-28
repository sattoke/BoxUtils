"use strict";

async function openNoteConversion(url) {
  const [kind, id] = getURLTypeAndIdentifier(url);
  if (!id || !boxPage(url)) throw new OperationError(ITEM_REQUIRED);
  const target = new URL(chrome.runtime.getURL("src/note.html"));
  target.searchParams.set("source", new URL("/" + kind + "/" + id, url).href);
  await chrome.tabs.create({ url: target.href });
}

// Reconnect for each action: a user can review the text longer than the
// lifetime of the service worker. Never retry a write after a timeout.
function connectNoteConversion(port) {
  const page = new URL(port.sender.url);
  const source = page.searchParams.get("source");
  const [kind, id] = getURLTypeAndIdentifier(source);
  if (
    port.sender.frameId !== 0 ||
    page.href.split("?")[0] !== chrome.runtime.getURL("src/note.html") ||
    !boxPage(source) ||
    !id
  )
    return port.disconnect();
  const controller = new AbortController();
  const { signal } = controller;
  port.onDisconnect.addListener(() => controller.abort());
  async function start({ create, name, content, parent }) {
    port.onMessage.removeListener(start);
    const msg = chrome.i18n.getMessage;
    const fail = (key) => {
      throw new OperationError(msg(key));
    };
    let writing = false;
    try {
      const request = await folderRequest(null, signal, false);
      const folder = kind === "folder";
      const info = await (
        await request(
          getApiEndpoint(source) +
            "?fields=id,name,parent,permissions,size,file_version",
        )
      ).json();
      if (info.id !== id || typeof info.name !== "string")
        fail("invalidResponse");
      const destination = folder ? info : info.parent;
      if (!destination || !/^\d+$/.test(destination.id) || !destination.name)
        fail("invalidResponse");
      const note = /\.boxnote$/i.test(info.name) && !folder;
      if (!folder && !note && !/\.md$/i.test(info.name)) fail("noteType");
      if (!folder && info.permissions?.can_download === false)
        fail("mdReadDenied");
      if (create === true) {
        if (note || destination.id !== parent) fail("noteMoved");
        if (
          typeof name !== "string" ||
          !name.trim() ||
          name.length > 247 ||
          /[\\/\x00-\x1f]|^\.{1,2}$|\.boxnote$/i.test(name)
        )
          fail("noteInvalidName");
        if (
          typeof content !== "string" ||
          !content.trim() ||
          Array.from(content).length > 1048576
        )
          fail("noteLimit");
        const token = await getAccessToken(false, null, false);
        signal.throwIfAborted();
        writing = true;
        const response = await boxRequest(
          "https://api.box.com/2.0/notes/convert",
          {
            method: "POST",
            redirect: "error",
            signal: AbortSignal.any([signal, AbortSignal.timeout(45000)]),
            headers: {
              Authorization: "Bearer " + token,
              "Content-Type": "application/json",
              "Box-Version": "2026.0",
            },
            body: JSON.stringify({
              name,
              content,
              content_format: "markdown",
              parent: { type: "folder", id: parent },
            }),
          },
          describeNoteError,
        );
        const created = await response.json();
        if (response.status !== 201 || !/^\d+$/.test(created.id))
          fail("noteUnknown");
        port.postMessage({
          created: new URL("/notes/" + created.id, source).href,
        });
        return;
      }
      let text = "";
      if (!folder) {
        const limit = 8 * 1024 * 1024;
        if (info.size > limit) fail("noteSize");
        const version = info.file_version?.id;
        const suffix = /^\d+$/.test(version) ? "?version=" + version : "";
        const response = await request(
          getApiEndpoint(source) + "/content" + suffix,
        );
        try {
          text = new TextDecoder("utf-8", { fatal: true }).decode(
            await markdownBytes(response, limit),
          );
        } catch (error) {
          fail(error.message === "size" ? "noteSize" : "noteFormat");
        }
      }
      if (!signal.aborted)
        port.postMessage({
          note,
          text,
          name: folder ? "" : info.name.replace(/\.(md|boxnote)$/i, ""),
          parent: destination.id,
          folderName: destination.name,
          origin: new URL(source).origin,
        });
    } catch (error) {
      if (signal.aborted) return;
      const code = error.status;
      const key =
        writing && (!code || code >= 500)
          ? "noteUnknown"
          : code === 409
          ? "noteConflict"
          : code === 413
          ? "noteLimit"
          : code === 403
          ? "noteDenied"
          : null;
      port.postMessage({
        error:
          (key
            ? msg(key)
            : error instanceof OperationError
            ? error.message
            : msg("operationError")) + (code ? " (HTTP " + code + ")" : ""),
        uncertain: key === "noteUnknown",
      });
    }
  }
  port.onMessage.addListener(start);
}

// Box error messages and rejected values can include document content.
async function describeNoteError(response) {
  if (response.status !== 400) return;
  const data = await response.json().catch(() => null);
  const details = new Set();
  const addCode = (value) => {
    if (typeof value === "string" && /^[a-z][a-z0-9_-]{0,63}$/i.test(value))
      details.add(value);
  };
  addCode(data?.code);
  const context = data?.context_info;
  const errors = Array.isArray(context?.errors) ? context.errors : [];
  for (const item of [context, ...errors.slice(0, 5)]) {
    addCode(item?.reason);
    if (
      [
        "parent",
        "parent.id",
        "parent.type",
        "name",
        "content",
        "content_format",
        "box-version",
      ].includes(item?.name)
    )
      details.add(item.name);
  }
  const message = chrome.i18n.getMessage(
    data?.code === "item_name_invalid" ? "noteInvalidName" : "apiError",
  );
  return details.size
    ? message + " [" + [...details].join(", ") + "]"
    : message;
}

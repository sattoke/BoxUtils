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
  async function start({
    create,
    name,
    content,
    parent,
    links,
    images,
    exportVersion,
  }) {
    port.onMessage.removeListener(start);
    const msg = chrome.i18n.getMessage;
    const fail = (key) => {
      throw new OperationError(msg(key));
    };
    let writing = false,
      request;
    try {
      request = await folderRequest(null, signal, false);
      const folder = kind === "folder";
      const info = await (
        await request(
          getApiEndpoint(source) +
            "?fields=id,name,parent,permissions,size,file_version,path_collection",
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
      if (exportVersion !== undefined) {
        if (!note || info.permissions?.can_download !== true)
          fail("mdReadDenied");
        if (!exportVersion || info.file_version?.id !== exportVersion)
          fail("noteImageChanged");
        port.postMessage({ ok: true });
        return;
      }
      if (images) {
        if (!note || parent !== destination.id) fail("noteMoved");
        const restored = await resolveNoteImages(images, info, request, signal);
        if (!signal.aborted) port.postMessage({ restored });
        return;
      }
      if (links) {
        if (destination.id !== parent) fail("noteMoved");
        const targets = await noteLinkTargets(
          links,
          source,
          info,
          note,
          request,
          signal,
        );
        if (!signal.aborted) port.postMessage({ targets });
        return;
      }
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
          version: info.file_version?.id ?? null,
        });
    } catch (error) {
      if (signal.aborted) return;
      const code = error.status;
      if (writing && code === 409) {
        // Never resubmit. A suggested name must be confirmed again.
        const suggestion = await suggestNoteName(name, parent, request).catch(
          () => null,
        );
        if (!signal.aborted && suggestion) {
          port.postMessage({ suggestion });
          return;
        }
        if (signal.aborted) return;
      }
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

// Resolve only explicit inline links, within the source's Box origin. The
// document text never goes to the worker during the link lookup.
async function noteLinkTargets(links, source, info, reverse, request, signal) {
  if (!Array.isArray(links) || links.length > 100) throw Error("links");
  const origin = new URL(source).origin;
  const path = info.path_collection?.entries?.map((item) => item.id) ?? [];
  const folder = getURLTypeAndIdentifier(source)[0] === "folder";
  if (folder) path.push(info.id);
  if (
    !path.length ||
    path.some((id) => !/^\d+$/.test(id)) ||
    (!folder && path.at(-1) !== info.parent.id)
  )
    throw new OperationError(chrome.i18n.getMessage("mdHierarchy"));
  const resolve = reverse
    ? null
    : markdownResolver(source, request, signal, path);
  const targets = [];
  for (const href of links) {
    signal.throwIfAborted();
    let result = null;
    try {
      if (!reverse) result = await resolve(href);
      else {
        const url = new URL(href);
        const match = url.pathname.match(/^\/(file|folder)\/(\d+)\/?$/);
        if (url.origin !== origin || !match || url.search || !boxPage(href))
          throw Error("target");
        const [, type, id] = match;
        const target = await (
          await request(
            getApiEndpoint(url.href) +
              "?fields=id,type,name,parent,path_collection",
          )
        ).json();
        if (target.type === type && target.id === id)
          result =
            markdownCopyText("mdPath", info, target) +
            url.hash.replaceAll("(", "%28").replaceAll(")", "%29");
      }
    } catch (error) {
      if (signal.aborted || error.status === 429 || error.status === 401)
        throw error;
      // Preserve inaccessible, missing or ambiguous links in the draft.
    }
    targets.push(result);
  }
  return targets;
}

async function suggestNoteName(name, parent, request) {
  const normalize = (value) => value.normalize("NFC").toLowerCase();
  const used = new Set([normalize(name)]);
  let pages = 0;
  for await (const entries of folderPages(parent, "id,name", request)) {
    for (const entry of entries) {
      if (typeof entry.name === "string" && /\.boxnote$/i.test(entry.name))
        used.add(normalize(entry.name.slice(0, -8)));
    }
    if (++pages >= 20) return null;
  }
  const match = / \(([1-9]\d{0,8})\)$/.exec(name);
  const base = match ? name.slice(0, match.index) : name;
  for (let n = match ? Number(match[1]) + 1 : 2; ; n++) {
    const suffix = " (" + n + ")";
    // Reserve space for the suffix without splitting a surrogate pair.
    const stem = base
      .slice(0, 247 - suffix.length)
      .replace(/[\uD800-\uDBFF]$/, "")
      .trimEnd();
    const candidate = stem + suffix;
    if (!used.has(normalize(candidate))) return candidate;
  }
}

// Only the Box API receives an existing shared link. Never fetch a URL
// supplied by a note or use link-based access to read file contents.
async function resolveNoteImages(images, base, request, signal) {
  if (!Array.isArray(images) || images.length > 100) throw Error("images");
  const results = [];
  for (const ref of images) {
    signal.throwIfAborted();
    let path = null;
    try {
      if (typeof ref !== "string") throw Error("ref");
      let id = ref;
      if (
        /^https:\/\/(?:[\w-]+\.)*box\.com\/s\/[a-zA-Z0-9_-]{1,256}\/?$/.test(
          ref,
        )
      ) {
        const token = await getAccessToken(false, null, false);
        const response = await boxRequest(
          "https://api.box.com/2.0/shared_items?fields=id,type",
          {
            signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
            cache: "no-store",
            redirect: "error",
            headers: {
              Authorization: "Bearer " + token,
              BoxApi: "shared_link=" + ref,
            },
          },
        );
        const item = await response.json();
        if (item.type !== "file") throw Error("type");
        id = item.id;
      }
      if (typeof id !== "string" || !/^\d+$/.test(id)) throw Error("id");
      // Require independent, ordinary file access and a common ancestor.
      const file = await (
        await request(
          "https://api.box.com/2.0/files/" +
            id +
            "?fields=id,type,name,parent,path_collection,permissions",
        )
      ).json();
      if (
        file.id === id &&
        file.type === "file" &&
        file.permissions?.can_download === true &&
        /\.(png|gif|jpe?g|webp)$/i.test(file.name)
      )
        path = markdownCopyText("mdPath", base, file);
    } catch (error) {
      if (signal.aborted || error.status === 429 || error.status === 401)
        throw error;
    }
    results.push(path);
  }
  return results;
}

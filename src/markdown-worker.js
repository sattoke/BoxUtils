"use strict";
// One instance per Markdown document. The caller owns cancellation and auth lifetime.
function markdownResolver(source, request, signal, baseFolders) {
  const [kind, id] = getURLTypeAndIdentifier(source);
  if (
    !boxPage(source) ||
    (kind !== "file" && !(kind === "folder" && baseFolders))
  )
    throw Error("source");
  const origin = new URL(source).origin;
  const cache = new Map();
  const key = (name) => name.normalize("NFC").toLowerCase();
  const valid = (id) => typeof id === "string" && /^\d+$/.test(id);
  function memo(k, load) {
    signal.throwIfAborted();
    const now = Date.now(),
      old = cache.get(k);
    if (old && old.until > now) return old.job;
    if (cache.size >= 32) cache.delete(cache.keys().next().value);
    const record = { until: Infinity };
    record.job = Promise.resolve()
      .then(load)
      .then(
        (value) => {
          signal.throwIfAborted();
          record.until = Date.now() + 30000;
          return value;
        },
        (err) => {
          record.until = Date.now() + 3000;
          throw err;
        },
      );
    cache.set(k, record);
    return record.job;
  }
  async function locationOfSource() {
    const data = await (
      await request(
        getApiEndpoint(source) + "?fields=name,parent,path_collection",
      )
    ).json();
    const parents = data.path_collection?.entries?.map((p) => p.id);
    if (
      data.id !== id ||
      !/\.md$/i.test(data.name) ||
      !parents?.length ||
      !parents.every(valid) ||
      parents.at(-1) !== data.parent?.id
    )
      throw Error("source");
    return parents;
  }
  async function list(parent) {
    const names = new Map();
    let count = 0;
    for await (const entries of folderPages(parent, "id,type,name", request)) {
      for (const item of entries) {
        if (++count > 20000) throw Error("limit");
        if (!["folder", "file"].includes(item.type)) continue;
        if (!valid(item.id) || typeof item.name !== "string")
          throw Error("entry");
        const k = key(item.name),
          prior = names.get(k);
        names.set(
          k,
          names.has(k) && (prior?.id !== item.id || prior.type !== item.type)
            ? null
            : { type: item.type, id: item.id },
        );
      }
    }
    return names;
  }
  async function resolve(raw, image = false, checkOnly = false) {
    const path = markdownPath(raw);
    if (!path) return null;
    const parents = baseFolders ?? (await memo("source", locationOfSource));
    let level = parents.length - 1;
    let item = { type: "folder", id: parents[level] };
    for (const step of path.steps) {
      if (step === "..") {
        if (--level < 0) return null;
        item = { type: "folder", id: parents[level] };
        continue;
      }
      if (item.type !== "folder") return null;
      const parent = item.id;
      const index = await memo(parent, () => list(parent));
      item = index.get(key(step));
      if (!item) {
        const rec = cache.get(parent);
        if (rec) rec.until = Math.min(rec.until, Date.now() + 3000);
        // An ambiguous match, wrong item type or invalid traversal is
        // inconclusive. Only a completed listing can establish a missing name.
        return checkOnly && item === undefined ? "mdNotFound" : null;
      }
    }
    if (
      (path.folder && item.type !== "folder") ||
      (image && item.type !== "file")
    )
      return null;
    const target = new URL("/" + item.type + "/" + item.id, origin);
    target.hash = path.fragment;
    return checkOnly ? "mdFound" : target.href;
  }
  signal.addEventListener("abort", () => cache.clear(), { once: true });
  return resolve;
}

async function markdownBytes(response, limit) {
  if (response.status !== 200 || !response.body) throw Error("content");
  const reader = response.body.getReader(),
    chunks = [];
  let size = 0;
  try {
    if (Number(response.headers.get("content-length")) > limit)
      throw Error("size");
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) throw Error("size");
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  const data = new Uint8Array(size);
  let pos = 0;
  for (const chunk of chunks) {
    data.set(chunk, pos);
    pos += chunk.length;
  }
  return data;
}

// Validate bytes, not the extension or the server's sometimes generic MIME type.
async function markdownRaster(response) {
  const data = await markdownBytes(response, 5 * 1024 * 1024);
  const size = data.length;
  const head = String.fromCharCode(...data.subarray(0, 12));
  let type;
  if (head.startsWith("\x89PNG\r\n\x1a\n")) type = "image/png";
  else if (head.startsWith("\xff\xd8\xff")) type = "image/jpeg";
  else if (/^GIF8[79]a/.test(head)) type = "image/gif";
  else if (head.startsWith("RIFF") && head.slice(8) === "WEBP")
    type = "image/webp";
  else throw Error("format");
  // Chrome runtime messaging uses JSON. Never send tokens or response URLs.
  let binary = "";
  for (let i = 0; i < size; i += 32768)
    binary += String.fromCharCode(...data.subarray(i, i + 32768));
  return { type, base64: btoa(binary) };
}

// One short-lived session per document, no persistent image cache.
function markdownLookup(source, request, signal, settings, log = () => {}) {
  const resolve = markdownResolver(source, request, signal);
  const images = new Map();
  const pending = new Map();
  const queue = [];
  let running = 0,
    paused = 0;
  function drain() {
    while (!signal.aborted && running < 3 && queue.length) {
      const { run, finish } = queue.shift();
      if (Date.now() < paused) {
        finish(null);
        continue;
      }
      running++;
      run()
        .catch((error) => {
          if (error.status === 429) paused = Date.now() + 60000;
          log("unavailable");
          if (settings.checkOnly && error.status === 403) return "mdDenied";
          return null;
        })
        .then((value) => finish(signal.aborted ? null : value))
        .finally(() => {
          running--;
          drain();
        });
    }
  }
  signal.addEventListener(
    "abort",
    () => {
      images.clear();
      pending.clear();
      for (const task of queue.splice(0)) task.finish(null);
    },
    { once: true },
  );
  async function run(raw, image) {
    const url = await resolve(raw, image, settings.checkOnly);
    if (settings.checkOnly) return url;
    if (!url || !image) return url;
    const endpoint = getContentApiEndpoint(url);
    const known = images.get(endpoint);
    if (known && known.until > Date.now()) {
      log("hit");
      return known.job;
    }
    if (images.size >= 4) images.delete(images.keys().next().value);
    log("image");
    const rec = { until: Infinity };
    rec.job = request(endpoint)
      .then(markdownRaster)
      .then(
        (data) => {
          rec.until = Date.now() + 30000;
          return data;
        },
        (error) => {
          rec.until = Date.now() + 3000;
          throw error;
        },
      );
    images.set(endpoint, rec);
    return rec.job;
  }
  return (raw, image) => {
    if (
      signal.aborted ||
      !(image ? settings.images : settings.links) ||
      !markdownPath(raw)
    )
      return Promise.resolve(null);
    const key = String(image) + raw;
    if (pending.has(key)) return pending.get(key);
    if (queue.length >= 128) return Promise.resolve(null);
    const task = new Promise((finish) =>
      queue.push({ finish, run: () => run(raw, image) }),
    ).finally(() => pending.delete(key));
    pending.set(key, task);
    drain();
    return task;
  };
}

// One port per Box preview or read-only link report.
function connectMarkdown(port) {
  const { sender } = port;
  const reader = port.name === "markdownCheck" && readerSource(sender.url);
  if (
    sender.frameId !== 0 ||
    (!reader && (!boxPage(sender.url) || !boxPage(sender.tab?.url)))
  )
    return port.disconnect();
  const source = new URL(reader || sender.tab.url);
  if (
    (!reader && source.origin !== new URL(sender.url).origin) ||
    !/^\/file\/\d+\/?$/.test(source.pathname) ||
    source.search
  )
    return port.disconnect();
  const control = new AbortController(),
    { signal } = control;
  // Credential storage is restricted to trusted extension contexts.
  function changed(changes, area) {
    if (
      area === "local" &&
      (changes.access_token || changes.clientId || changes.clientSecret)
    ) {
      control.abort();
      port.postMessage({ reset: true });
    }
  }
  chrome.storage.onChanged.addListener(changed);
  port.onDisconnect.addListener(() => {
    chrome.storage.onChanged.removeListener(changed);
    control.abort();
  });
  let lookup;
  async function start() {
    const { markdownImages = true, markdownLinks = true } =
      await chrome.storage.sync.get(["markdownImages", "markdownLinks"]);
    if (!markdownImages && !markdownLinks) return () => null;
    const request = await folderRequest(undefined, signal, false);
    signal.throwIfAborted();
    return markdownLookup(
      source.href,
      request,
      signal,
      {
        checkOnly: port.name === "markdownCheck",
        images: markdownImages,
        links: markdownLinks,
      },
      (stage) => console.debug("[BoxUtils Markdown]", stage),
    );
  }
  port.onMessage.addListener(async ({ id, raw, image, path }) => {
    if (
      signal.aborted ||
      !Number.isSafeInteger(id) ||
      typeof image !== "boolean" ||
      !markdownPath(raw)
    )
      return;
    if (path !== source.pathname) {
      port.postMessage({ id, result: null });
      return;
    }
    let result = null;
    try {
      lookup ??= start();
      result = await (await lookup)(raw, image);
    } catch {
      if (port.name !== "markdownCheck") lookup = undefined;
    }
    if (!signal.aborted) port.postMessage({ id, result });
  });
}

// Derive the original Box file from trusted extension tab URLs only.
function readerSource(url) {
  if (!url?.startsWith(chrome.runtime.getURL("src/reader.html?"))) return null;
  const source = new URL(url).searchParams.get("file");
  const [type, id] = getURLTypeAndIdentifier(source);
  return type === "file" &&
    boxPage(source) &&
    source === new URL(source).origin + "/file/" + id
    ? source
    : null;
}

// Only the bundled reader can request the original document. Never visit
// the Box web editor or create a shared link to load a preview.
async function connectReader(port) {
  const source = readerSource(port.sender.url);
  if (!source || port.sender.frameId !== 0) return port.disconnect();
  const [, id] = getURLTypeAndIdentifier(source);
  const controller = new AbortController();
  const { signal } = controller;
  port.onDisconnect.addListener(() => controller.abort());
  const send = (data) => {
    if (!signal.aborted) port.postMessage(data);
  };
  const limit = 2 * 1024 * 1024;
  try {
    const request = await folderRequest(undefined, signal, false);
    // Each poll has its own port so a suspended MV3 worker can restart
    // without fetching the document again. The sender URL fixes the file ID.
    if (port.name === "readerVersion") {
      const response = await request(
        getApiEndpoint(source) + "?fields=id,file_version",
      );
      const info = await response.json();
      return send({ version: info.id === id ? info.file_version?.id : null });
    }
    const info = await (
      await request(
        getApiEndpoint(source) +
          "?fields=id,name,size,permissions,file_version",
      )
    ).json();
    if (
      info.id !== id ||
      typeof info.name !== "string" ||
      !/\.md$/i.test(info.name)
    )
      return send({ error: "mdReadOnlyFile" });
    if (info.permissions?.can_download === false)
      return send({ error: "mdReadDenied" });
    if (info.size > limit) return send({ error: "mdReadLimit" });
    const version = info.file_version?.id;
    const suffix =
      typeof version === "string" && /^\d+$/.test(version)
        ? "?version=" + version
        : "";
    const response = await request(getContentApiEndpoint(source) + suffix);
    let text;
    try {
      const bytes = await markdownBytes(response, limit);
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch (error) {
      if (error.message === "size" || error instanceof TypeError)
        return send({ error: "mdReadLimit" });
      throw error;
    }
    const { markdownImages = true, markdownLinks = true } =
      await chrome.storage.sync.get(["markdownImages", "markdownLinks"]);
    const lookup = markdownLookup(source, request, signal, {
      images: markdownImages,
      links: markdownLinks,
    });
    port.onMessage.addListener(async ({ index, raw, image }) => {
      if (
        !Number.isSafeInteger(index) ||
        typeof image !== "boolean" ||
        !markdownPath(raw)
      )
        return;
      const result = await lookup(raw, image);
      send({ index, result });
    });
    send({ name: info.name, text, source, version: suffix ? version : null });
  } catch (error) {
    send({ error: error.status === 403 ? "mdReadDenied" : "mdFetchError" });
  }
}

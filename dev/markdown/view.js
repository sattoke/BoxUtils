"use strict";
// Caller must supply an independently verified, render-only subtree and own
// its lifecycle. No document-wide observer or editor selectors here.
function bindMarkdownPreview(root, settings, lookup, log = () => {}) {
  const active = new Map(),
    dirty = new Set();
  let timer,
    stopped = false;
  function valid(node, record) {
    return (
      !stopped &&
      active.get(node) === record &&
      node.isConnected &&
      root.contains(node) &&
      !node.isContentEditable &&
      node.getAttribute(record.key) === (record.output ?? record.raw)
    );
  }
  function release(node, record) {
    active.delete(node);
    if (record.failed) node.removeEventListener("error", record.failed);
    if (record.output && node.getAttribute(record.key) === record.output)
      node.setAttribute(record.key, record.raw);
    if (record.blob) URL.revokeObjectURL(record.blob);
  }
  async function apply(node, record) {
    try {
      const result = await lookup(record.raw, record.image);
      if (!result || !valid(node, record)) return;
      let value = result;
      if (record.image) {
        const bytes = Uint8Array.from(atob(result.base64), (c) =>
          c.charCodeAt(0),
        );
        const url = URL.createObjectURL(
          new Blob([bytes], { type: result.type }),
        );
        record.blob = url;
        const test = new Image();
        test.src = url;
        await test.decode();
        if (!valid(node, record)) return;
        value = url;
        // A detached Image and the document's img can have different policies.
        record.failed = () => {
          if (!valid(node, record)) return;
          node.setAttribute(record.key, record.raw);
          URL.revokeObjectURL(record.blob);
          record.blob = null;
          record.output = null;
          log("blocked");
        };
        node.addEventListener("error", record.failed, { once: true });
      }
      record.output = value;
      node.setAttribute(record.key, value);
      log("applied");
    } catch {
      if (record.blob) {
        URL.revokeObjectURL(record.blob);
        record.blob = null;
      }
      log("unavailable");
    }
  }
  function flush() {
    for (const [node, record] of active)
      if (!valid(node, record)) release(node, record);
    for (const node of dirty) {
      if (
        active.has(node) ||
        !root.contains(node) ||
        !node.isConnected ||
        node.isContentEditable
      )
        continue;
      const image = node.localName === "img",
        key = image ? "src" : "href";
      if (
        image
          ? !settings.images || node.hasAttribute("srcset")
          : !settings.links
      )
        continue;
      const raw = node.getAttribute(key);
      if (!markdownPath(raw)) continue;
      const record = { raw, key, image };
      active.set(node, record);
      void apply(node, record);
    }
    dirty.clear();
  }
  function collect(node) {
    if (node.nodeType !== 1) return;
    if (node.matches("img[src],a[href]")) dirty.add(node);
    for (const item of node.querySelectorAll("img[src],a[href]"))
      dirty.add(item);
  }
  if (!settings.images && !settings.links) return () => {};
  const observer = new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === "attributes") {
        const record = active.get(r.target);
        if (record && !valid(r.target, record)) release(r.target, record);
        if (r.target.matches("img,a")) dirty.add(r.target);
      } else for (const node of r.addedNodes) collect(node);
    }
    clearTimeout(timer);
    timer = setTimeout(flush, 120);
  });
  observer.observe(root, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["src", "href"],
  });
  collect(root);
  flush();
  return () => {
    stopped = true;
    clearTimeout(timer);
    observer.disconnect();
    dirty.clear();
    for (const [node, record] of active) release(node, record);
  };
}

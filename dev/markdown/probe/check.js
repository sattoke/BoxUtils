"use strict";
// Only inspect on explicit request. Never return document text, raw URLs or IDs.
const ids = new WeakMap();
let sequence = 0;
function describe(node) {
  if (!ids.has(node)) ids.set(node, ++sequence);
  const classes = Array.from(node.classList).filter(
    (c) =>
      /^[a-z][a-z_-]{1,50}$/i.test(c) &&
      /markdown|preview|editor|render|content|split|viewer|prose|md-|^md$|^cm-|code|body|pane|article|wrapper|container/i.test(
        c,
      ),
  );
  return {
    tag: node.localName,
    classes,
    node: ids.get(node),
    editable: node.isContentEditable,
  };
}
function ancestors(node) {
  const path = [];
  while (node && path.length < 18) {
    path.push(describe(node));
    if (node.parentElement) node = node.parentElement;
    else {
      node = node.getRootNode().host;
      if (node) path.push("shadow");
    }
  }
  return path;
}
function kind(value) {
  if (value === null) return "absent";
  if (!value) return "empty";
  if (value.startsWith("#")) return "anchor";
  if (value.startsWith("/")) return "root";
  if (!/^[a-z][a-z0-9+.-]*:/i.test(value)) return "relative";
  if (value.startsWith("blob:")) return "blob";
  if (value.startsWith("data:")) return "data";
  try {
    return new URL(value).origin === location.origin
      ? "same-origin"
      : "other-origin";
  } catch {
    return "invalid";
  }
}
async function blobTest() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const blob = await new Promise((resolve) => canvas.toBlob(resolve));
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img.naturalWidth === 1;
  } catch {
    return false;
  } finally {
    URL.revokeObjectURL(url);
  }
}
chrome.runtime.onMessage.addListener(({ request, mode }, sender) => {
  if (!request || sender.url !== chrome.runtime.getURL("popup.html")) return;
  const report = {
    mode,
    top: window === top,
    route: /^\/file\/\d+\/?$/.test(location.pathname)
      ? "file"
      : /^\/s\//.test(location.pathname)
      ? "shared"
      : "other",
    frames: [],
    refs: [],
    shadows: 0,
  };
  function scan(root) {
    for (const node of root.querySelectorAll("*")) {
      if (node.shadowRoot) {
        report.shadows++;
        scan(node.shadowRoot);
      }
      if (node.localName === "iframe")
        report.frames.push({
          src: kind(node.getAttribute("src")),
          visible: !!node.getClientRects().length,
        });
      if (!["a", "img"].includes(node.localName)) continue;
      const image = node.localName === "img";
      const label = image
        ? node.alt
        : node.textContent.trim() || node.querySelector("img")?.alt;
      if (!/^BU-MD-[A-Z]$/.test(label) || report.refs.length >= 45) continue;
      const key = image ? "src" : "href",
        raw = node.getAttribute(key);
      const known = [
        "./images/architecture.png",
        "images/architecture.png",
        "../images/architecture.png",
        "./images/alternate.png",
        "./docs/design.md#architecture",
        "./notes.md",
        "./docs/",
        "./docs/A%23B.md",
        "./docs/design.md",
      ];
      report.refs.push({
        label,
        attribute: kind(raw),
        sample: known.includes(raw) ? raw : null,
        property: kind(node[key]),
        visible: !!node.getClientRects().length,
        loaded: image ? node.naturalWidth > 0 : undefined,
        path: ancestors(node),
      });
    }
  }
  scan(document);
  report.version = 2;
  report.editors = [
    ...document.querySelectorAll(".MarkdownPreviewContent .ProseMirror"),
  ]
    .slice(0, 3)
    .map(editorShape);
  report.sources = sourceMarkers();

  Promise.all([blobTest().catch(() => false), pagePolicy()])
    .then(([ok, pageBlob]) =>
      chrome.runtime.sendMessage({
        request,
        report: { ...report, blob: ok, pageBlob },
      }),
    )
    .catch(() => {});
});

function pagePolicy() {
  return new Promise((resolve) => {
    const finish = (value) => {
      clearTimeout(timeout);
      document.removeEventListener("bu-md-check-result", receive);
      resolve(value);
    };
    const receive = (e) => finish(e.detail === true);
    const timeout = setTimeout(() => finish(null), 1200);
    document.addEventListener("bu-md-check-result", receive);
    document.dispatchEvent(new Event("bu-md-check-policy"));
  });
}

// Keep only markers from the supplied test fixture, never capture arbitrary text.
function markers(text) {
  return [
    ...new Set(
      text.match(
        /BU-MD-[A-T]\b|architecture\.png|alternate\.png|missing\.png|demo\.webp|demo\.gif|テスト\.jpg/g,
      ) || [],
    ),
  ];
}
function sourceMarkers() {
  const result = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let text;
  while ((text = walker.nextNode()) && result.length < 30) {
    const node = text.parentElement;
    if (!node || node.closest("script,style,.ProseMirror")) continue;
    const found = markers(text.data);
    if (found.length) result.push({ found, path: ancestors(node).slice(0, 8) });
  }
  for (const node of document.querySelectorAll("textarea")) {
    const found = markers(node.value);
    if (found.length) result.push({ found, path: ancestors(node).slice(0, 8) });
  }
  return result;
}
function editorShape(root) {
  const info = { ...describe(root), visible: !!root.getClientRects().length };
  if (
    !root.textContent.includes("BU-MD-B") ||
    !root.textContent.includes("BU-MD-C")
  )
    return info;
  const nodes = [];
  for (const node of root.querySelectorAll("*")) {
    if (nodes.length >= 180) break;
    const attrs = {};
    for (const a of node.attributes) {
      if (
        !/^(src|srcset|alt|href|title|style|contenteditable|aria-label|data-[a-z_-]{1,32})$/.test(
          a.name,
        )
      )
        continue;
      attrs[a.name] = { found: markers(a.value) };
      if (/^(src|href|data-src|data-url)$/.test(a.name))
        attrs[a.name].kind = kind(a.value);
    }
    const text = [...node.childNodes]
      .filter((n) => n.nodeType === 3)
      .map((n) => n.data)
      .join("");
    nodes.push({
      ...describe(node),
      parent: describe(node.parentElement).node,
      attrs,
      text: markers(text),
      hasText: !!text.trim(),
      visible: !!node.getClientRects().length,
      background: getComputedStyle(node).backgroundImage !== "none",
      loaded: node.localName === "img" ? node.naturalWidth > 0 : undefined,
    });
  }
  return { ...info, nodes };
}

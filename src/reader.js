import { marked } from "./vendor/marked.esm.js";

const msg = chrome.i18n.getMessage;
const get = (id) => document.getElementById(id);
const article = document.querySelector("article");
const status = document.querySelector("main [role=status]");
const source = get("source"),
  raw = get("raw"),
  outline = get("outline"),
  edit = get("edit");
document.documentElement.lang = chrome.i18n.getUILanguage();
get("mode").textContent = msg("mdReadonly");
get("reload").textContent = msg("mdReadReload");
get("reload").onclick = () => location.reload();
edit.textContent = msg("mdEditBox");
outline.textContent = msg("mdOutline");
outline.onclick = () => showMarkdownOutline(article);
const panel = get("panel");
panel.textContent = msg("mdReaderPanel");
const readerTab = await chrome.tabs.getCurrent();
chrome.tabs.onAttached.addListener((tabId, { newWindowId }) => {
  if (tabId === readerTab.id) readerTab.windowId = newWindowId;
});
panel.onclick = async () => {
  try {
    await chrome.sidePanel.open({ windowId: readerTab.windowId });
  } catch {
    showStatus("mdPanelError");
  }
};
chrome.runtime.onConnect.addListener((channel) => {
  if (
    channel.name !== "readerOutline:" + readerTab.id ||
    channel.sender.url !== chrome.runtime.getURL("src/outline.html")
  )
    return;
  connectOutline(
    channel,
    () => location.pathname,
    () => (article.hidden ? null : article),
    "article",
  );
});
source.textContent = msg("mdOriginal");
source.onclick = () => {
  raw.hidden = !raw.hidden;
  article.hidden = outline.hidden = !raw.hidden;
  panel.hidden = !raw.hidden || !chrome.sidePanel?.open;
  source.textContent = msg(raw.hidden ? "mdOriginal" : "mdRendered");
  window.scrollTo(0, 0);
};

function watchVersion(version) {
  const notice = get("update");
  const minute = 60000;
  let active = false,
    enabled = false,
    timer,
    pending,
    updated = false;
  let next = Date.now() + minute;
  function cancel() {
    clearTimeout(timer);
    pending?.disconnect();
    pending = null;
  }
  function schedule() {
    clearTimeout(timer);
    if (!active || !enabled || document.hidden || updated) return cancel();
    if (!pending) timer = setTimeout(check, Math.max(0, next - Date.now()));
  }
  function check() {
    if (!active || !enabled || document.hidden || updated || pending) return;
    const channel = (pending = chrome.runtime.connect({
      name: "readerVersion",
    }));
    function finish(data) {
      if (pending !== channel) return;
      cancel();
      const ok =
        typeof data?.version === "string" && /^\d+$/.test(data.version);
      updated = ok && data.version !== version;
      notice.textContent = updated
        ? msg("mdNewVersion")
        : ok
        ? ""
        : msg("mdUpdateFailed");
      if (updated) {
        get("reload").textContent = msg("mdLoadLatest");
        return;
      }
      next = Date.now() + (ok ? minute : 5 * minute);
      schedule();
    }
    channel.onMessage.addListener(finish);
    channel.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      finish(null);
    });
  }
  function configure(value) {
    enabled = value !== false;
    if (!enabled && !updated) notice.textContent = "";
    schedule();
  }
  chrome.storage.sync
    .get("markdownUpdates")
    .then((s) => configure(s.markdownUpdates));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync" && changes.markdownUpdates)
      configure(changes.markdownUpdates.newValue);
  });
  // Chrome can keep an inactive extension tab visible to the renderer.
  async function syncActiveTab() {
    active = (await chrome.tabs.getCurrent())?.active === true;
    schedule();
  }
  chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
    if (windowId !== readerTab.windowId) return;
    active = tabId === readerTab.id;
    schedule();
  });
  chrome.tabs.onAttached.addListener((tabId) => {
    if (tabId === readerTab.id) syncActiveTab();
  });
  syncActiveTab();
  document.addEventListener("visibilitychange", schedule);
  window.addEventListener("pagehide", cancel);
  window.addEventListener("pageshow", syncActiveTab);
}

const port = chrome.runtime.connect({ name: "reader" });
const refs = [];
let nextRef = 0;
// Feed the worker a bounded number of pending references, even for large files.
function requestNext() {
  if (closed || nextRef >= refs.length) return;
  const index = nextRef++;
  const { raw, image } = refs[index];
  port.postMessage({ raw, image, index });
}
const anchors = new Map();
const objectUrls = [];
let closed = false;
function showStatus(key) {
  status.textContent = msg(key);
}
function closeReader() {
  closed = true;
  port.disconnect();
  for (const url of objectUrls) URL.revokeObjectURL(url);
  refs.length = 0;
}
window.addEventListener("pagehide", closeReader, { once: true });
port.onDisconnect.addListener(() => {
  closed = true;
  if (!edit.href && !status.dataset.error) showStatus("mdFetchError");
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (
    area === "local" &&
    (changes.clientId ||
      changes.clientSecret ||
      (changes.access_token && !changes.access_token.newValue))
  ) {
    closeReader();
    location.reload();
  }
});

function element(parent, tag, text) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  parent.append(node);
  return node;
}
function followHash() {
  try {
    anchors.get(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();
  } catch {}
}
window.addEventListener("hashchange", followHash);
function reference(parent, t) {
  const image = t.type === "image";
  const node = element(parent, image ? "span" : "a");
  if (image) node.textContent = t.text || t.href;
  else render(node, t.tokens);
  if (t.title) node.title = t.title;
  if (!image && t.href.startsWith("#")) {
    node.href = t.href;
    return;
  }
  if (!image && /^https?:\/\//i.test(t.href)) {
    node.href = t.href;
    node.target = "_blank";
    node.rel = "noopener noreferrer";
  } else if (markdownPath(t.href)) {
    refs.push({ node, image, raw: t.href });
  }
}
function applyReference(index, result) {
  const ref = refs[index];
  if (!ref || !result) return;
  const { node, image, raw } = ref;
  if (image) {
    const bytes = Uint8Array.from(atob(result.base64), (c) => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: result.type }));
    objectUrls.push(url);
    const img = new Image();
    img.alt = node.textContent;
    img.title = node.title;
    img.onload = () => {
      if (node.closest("a")) return node.replaceWith(img);
      const button = document.createElement("button");
      button.className = "zoom";
      button.setAttribute("aria-label", msg("mdExpandImage") + " · " + img.alt);
      button.append(img);
      button.onclick = () =>
        showMarkdownImage(
          { blob: url, width: img.naturalWidth, height: img.naturalHeight },
          img.alt || msg("mdExpandImage"),
        );
      node.replaceWith(button);
    };
    img.src = url;
  } else {
    const target = new URL(result);
    if (
      target.pathname.startsWith("/file/") &&
      /\.md$/i.test(markdownPath(raw).steps.at(-1))
    ) {
      const page = new URL(location.href);
      page.hash = target.hash;
      page.searchParams.set("file", target.origin + target.pathname);
      node.href = page.href;
    } else {
      node.href = target.href;
      node.target = "_blank";
      node.rel = "noopener noreferrer";
    }
  }
}

// Treat the lexer output as untrusted. Only create known DOM elements;
// HTML tokens, including scripts and event handlers, remain literal text.
const tags = new Map(
  Object.entries({
    paragraph: "p",
    blockquote: "blockquote",
    strong: "strong",
    em: "em",
    del: "del",
  }),
);
function render(parent, tokens) {
  for (const t of tokens) {
    if (tags.has(t.type)) render(element(parent, tags.get(t.type)), t.tokens);
    else
      switch (t.type) {
        case "space":
        case "def":
          break;
        case "heading": {
          const h = element(parent, "h" + t.depth);
          render(h, t.tokens);
          const base = h.textContent
            .trim()
            .toLowerCase()
            .replace(/[^\p{L}\p{N}\s_-]/gu, "")
            .replace(/\s+/g, "-");
          let key = base,
            i = 0;
          while (anchors.has(key)) key = base + "-" + ++i;
          if (key) anchors.set(key, h);
          break;
        }
        case "br":
        case "hr":
          element(parent, t.type);
          break;
        case "code":
          element(element(parent, "pre"), "code", t.text);
          break;
        case "codespan":
          element(parent, "code", t.text);
          break;
        case "link":
        case "image":
          reference(parent, t);
          break;
        case "list": {
          const list = element(parent, t.ordered ? "ol" : "ul");
          if (t.ordered) list.start = t.start;
          for (const item of t.items) {
            const li = element(list, "li");
            if (item.task) li.append(item.checked ? "☑ " : "☐ ");
            render(li, item.tokens);
          }
          break;
        }
        case "table": {
          const table = element(parent, "table");
          for (const [index, cells] of [t.header, ...t.rows].entries()) {
            const row = element(table, "tr");
            for (const cell of cells)
              render(element(row, index ? "td" : "th"), cell.tokens);
          }
          break;
        }
        default:
          if (t.type === "text" && t.tokens) render(parent, t.tokens);
          else parent.append(t.text ?? t.raw);
      }
  }
}
showStatus("starting");
port.onMessage.addListener((data) => {
  if (data.error) {
    status.dataset.error = data.error;
    return showStatus(data.error);
  }
  if ("index" in data) {
    requestNext();
    return applyReference(data.index, data.result);
  }
  document.title = data.name + " · BoxUtils";
  get("name").textContent = data.name;
  edit.href = data.source;
  edit.hidden = false;
  if (data.version) watchVersion(data.version);
  raw.textContent = data.text;
  status.textContent = "";
  try {
    render(article, marked.lexer(data.text));
  } catch {
    article.replaceChildren();
    raw.hidden = false;
    return showStatus("mdReadFallback");
  }
  source.hidden = outline.hidden = false;
  panel.hidden = !chrome.sidePanel?.open;
  followHash();
  for (let i = 0; i < 3; i++) requestNext();
});

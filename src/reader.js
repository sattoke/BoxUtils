import { setupSearch } from "./reader-search.js";
import { parser, format, formatting } from "./reader-format.js";

const msg = chrome.i18n.getMessage;
const get = (id) => document.getElementById(id);
const article = document.querySelector("article");
const status = document.querySelector("main [role=status]");
const source = get("source"),
  raw = get("raw"),
  outline = get("outline"),
  edit = get("edit");
document.documentElement.lang = chrome.i18n.getUILanguage();

setupSearch(article, raw);
function renderingPending() {
  return (
    formatting() ||
    loadingImages.size > 0 ||
    (!closed && completedRefs < refs.length)
  );
}
get("print").textContent = msg("mdPrint");
get("print").onclick = async () => {
  const button = get("print");
  button.disabled = true;
  try {
    if (raw.hidden) {
      const start = Date.now();
      button.textContent = msg("mdSearching");
      while (renderingPending() && Date.now() - start < 15000)
        await new Promise((resolve) => setTimeout(resolve, 80));
      if (renderingPending()) return feedback(msg("mdSearching"));
      await Promise.allSettled(
        [...article.querySelectorAll("img")].map((img) => img.decode()),
      );
    }
    window.print();
  } finally {
    button.disabled = false;
    button.textContent = msg("mdPrint");
  }
};
get("mode").textContent = msg("mdReadonly");
get("reload").textContent = msg("mdReadReload");
// Consume a position only on an explicit reader reload, never when following a link.
get("reload").onclick = () => {
  const offset = document
    .querySelector("header")
    .getBoundingClientRect().bottom;
  const headings = [...anchors.entries()];
  const section = headings.findLastIndex(
    ([, node]) => node.getBoundingClientRect().top <= offset + 24,
  );
  history.replaceState(
    {
      readerPosition: {
        source: !raw.hidden,
        y: scrollY,
        anchor: raw.hidden ? headings[section]?.[0] : undefined,
        delta:
          section < 0
            ? 0
            : headings[section][1].getBoundingClientRect().top - offset,
      },
    },
    "",
  );
  location.reload();
};
function positionDocument() {
  const position = history.state?.readerPosition;
  if (position) history.replaceState(null, "");
  if (position?.source) source.click();
  const hash = location.hash;
  function align() {
    if (position) {
      const heading = !position.source && anchors.get(position.anchor);
      if (heading)
        window.scrollBy(
          0,
          heading.getBoundingClientRect().top -
            document.querySelector("header").getBoundingClientRect().bottom -
            position.delta,
        );
      else window.scrollTo(0, position.y);
    } else if (hash) followHash();
  }
  align();
  if (!position && !hash) return;
  // Toolbar actions, diagrams and images finish loading after the first layout.
  const observer = new ResizeObserver(align);
  const control = new AbortController();
  const stop = () => {
    observer.disconnect();
    control.abort();
  };
  for (const event of [
    "pointerdown",
    "keydown",
    "wheel",
    "hashchange",
    "pagehide",
  ])
    window.addEventListener(event, stop, {
      once: true,
      signal: control.signal,
    });
  observer.observe(article);
  observer.observe(document.querySelector("header"));
  setTimeout(stop, 10000);
}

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
  get("search").hidePopover();
  raw.hidden = !raw.hidden;
  article.hidden = outline.hidden = !raw.hidden;
  void loadCheckSettings();
  panel.hidden = !raw.hidden || !chrome.sidePanel?.open;
  source.textContent = msg(raw.hidden ? "mdOriginal" : "mdRendered");
  window.scrollTo(0, 0);
};

const copy = get("copy");
const copies = get("copies");
const check = get("check");
copy.textContent = msg("mdCopyMenu") + " ▾";
copy.title = msg("copyLocation");
check.textContent = msg("mdCheckButton");
check.title = msg("mdCheck");
let feedbackTimer;
function feedback(text, pending = false) {
  const output = get("feedback");
  clearTimeout(feedbackTimer);
  output.textContent = text;
  output.hidden = false;
  if (!pending) feedbackTimer = setTimeout(() => (output.hidden = true), 3200);
}
async function copyPreset(index) {
  copies.hidePopover();
  copy.disabled = true;
  feedback(msg("copying"), true);
  try {
    const result = await chrome.runtime.sendMessage({
      method: "readerCopy",
      index,
    });
    feedback(
      result?.item
        ? copyItems([result.item]) || msg("copyDone")
        : result?.error || msg("copyError"),
    );
  } catch {
    feedback(msg("copyError"));
  } finally {
    copy.disabled = false;
  }
}
async function loadCopies() {
  const state = await chrome.runtime
    .sendMessage({ method: "getPopupState" })
    .catch(() => null);
  copies.replaceChildren();
  state?.copies.forEach((setting, index) => {
    if (setting.hidden) return;
    const button = element(
      copies,
      "button",
      setting.name || msg("copySetting", String(index + 1)),
    );
    addIcon(button, setting.icon, 16);
    button.disabled = Boolean(setting.reason);
    if (setting.reason) button.title = setting.reason;
    button.onclick = () => copyPreset(index);
  });
  copy.hidden = !copies.childElementCount;
}
let report;
let checkSettings = {};
async function loadCheckSettings() {
  report?.close();
  checkSettings = await chrome.storage.sync.get([
    "markdownImages",
    "markdownLinks",
  ]);
  check.hidden =
    article.hidden ||
    !edit.href ||
    (checkSettings.markdownImages === false &&
      checkSettings.markdownLinks === false);
}
check.onclick = () => {
  const records = new Map();
  for (const ref of refs) {
    if (
      (ref.image
        ? checkSettings.markdownImages
        : checkSettings.markdownLinks) !== false
    )
      records.set(ref.node, ref);
  }
  report = showMarkdownCheck(
    new URL(edit.href).pathname,
    records,
    loadCheckSettings,
  );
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
let nextRef = 0,
  completedRefs = 0;
// Feed the worker a bounded number of pending references, even for large files.
function requestNext() {
  if (closed || nextRef >= refs.length) return;
  const index = nextRef++;
  const { raw, image } = refs[index];
  port.postMessage({ raw, image, index });
}
const anchors = new Map();
const objectUrls = [];
const loadingImages = new Set();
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
  if (area === "sync" && changes.copySettings && edit.href) void loadCopies();
  if (area === "sync" && (changes.markdownImages || changes.markdownLinks))
    void loadCheckSettings();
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
function headingKey(text) {
  return text
    .normalize("NFC")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M} _-]/gu, "")
    .replace(/ /g, "-");
}
function followHash() {
  try {
    const key = decodeURIComponent(location.hash.slice(1)).normalize("NFC");
    const target = anchors.get(key) ?? anchors.get(headingKey(key));
    target?.scrollIntoView();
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
    node.addEventListener("click", (event) => {
      if (
        !event.ctrlKey &&
        !event.metaKey &&
        !event.shiftKey &&
        !event.altKey &&
        node.hash === location.hash
      )
        followHash();
    });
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
function displayImage(node, url, label = node.textContent) {
  objectUrls.push(url);
  const img = new Image();
  img.alt = label;
  img.title = node.title;
  loadingImages.add(img);
  img.onerror = () => loadingImages.delete(img);
  img.onload = () => {
    loadingImages.delete(img);
    if (node.closest("a")) return node.replaceChildren(img);
    const button = document.createElement("button");
    button.className = "zoom";
    button.setAttribute("aria-label", msg("mdExpandImage") + " · " + img.alt);
    button.append(img);
    button.onclick = () =>
      showMarkdownImage(
        { blob: url, width: img.naturalWidth, height: img.naturalHeight },
        img.alt || msg("mdExpandImage"),
      );
    node.replaceChildren(button);
  };
  img.src = url;
}
function applyReference(index, result) {
  const ref = refs[index];
  if (!ref || !result) return;
  const { node, image, raw } = ref;
  if (image) {
    const bytes = Uint8Array.from(atob(result.base64), (c) => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: result.type }));
    displayImage(node, url);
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
const notes = new Map();
function renderNotes(tokens) {
  for (const token of tokens) {
    if (token.type === "footnoteDef" && !notes.has(token.key))
      notes.set(token.key, { tokens: token.tokens, refs: [] });
  }
  render(article, tokens);
  if (!notes.size) return;
  const footer = element(article, "footer");
  element(footer, "strong", msg("mdFootnotes"));
  const list = element(footer, "ol");
  for (const note of notes.values()) {
    note.node = element(list, "li");
    render(note.node, note.tokens);
  }
  let number = 0;
  for (const note of notes.values()) {
    note.node.id = "note-" + ++number;
    for (const [index, ref] of note.refs.entries()) {
      ref.href = "#" + note.node.id;
      ref.id = note.node.id + "-ref-" + index;
      ref.textContent = "[" + number + "]";
      const back = element(note.node, "a", " ↩");
      back.href = "#" + ref.id;
      back.setAttribute(
        "aria-label",
        msg("mdReturn") + " " + number + "." + (index + 1),
      );
    }
  }
}
function quote(parent, t) {
  const block = element(parent, "blockquote");
  const first = t.tokens[0]?.tokens?.[0];
  const match =
    first?.type === "text" &&
    /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(?:\n|$)/i.exec(
      first.text,
    );
  if (match) {
    const kind = match[1].toUpperCase();
    block.dataset.alert = kind;
    element(block, "strong", kind);
    first.text = first.text.slice(match[0].length);
  }
  render(block, t.tokens);
}
const tags = new Map(
  Object.entries({
    paragraph: "p",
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
        case "blockquote":
          quote(parent, t);
          break;
        case "footnoteRef": {
          const note = notes.get(t.key);
          if (note) note.refs.push(element(element(parent, "sup"), "a"));
          else parent.append(t.raw);
          break;
        }
        case "footnoteDef":
        case "space":
        case "def":
          break;
        case "heading": {
          const h = element(parent, "h" + t.depth);
          render(h, t.tokens);
          const base = headingKey(h.textContent);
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
        case "inlineMath":
        case "math": {
          const math = element(
            parent,
            t.type === "math" ? "div" : "span",
            t.raw,
          );
          math.className = t.type;
          format(math, t.type, t.text);
          break;
        }
        case "code": {
          const lang = t.lang?.split(/\s+/)[0].toLowerCase();
          const box = element(parent, "div");
          box.className = "codeBox";
          const copyCode = element(box, "button", msg("mdCodeCopy"));
          copyCode.onclick = () =>
            feedback(copyItems([{ message: t.text }]) || msg("copyDone"));
          const code = element(element(box, "pre"), "code", t.text);
          format(code, lang, t.text, (svg) => {
            const url = URL.createObjectURL(
              new Blob([svg], { type: "image/svg+xml" }),
            );
            displayImage(box, url, "Mermaid");
          });
          break;
        }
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
    completedRefs++;
    requestNext();
    return applyReference(data.index, data.result);
  }
  document.title = data.name + " · BoxUtils";
  get("name").textContent = data.name;
  edit.href = data.source;
  edit.hidden = false;
  void loadCopies();
  if (data.version) watchVersion(data.version);
  raw.textContent = data.text;
  status.textContent = "";
  try {
    renderNotes(parser.lexer(data.text));
    get("find").hidden = get("print").hidden = false;
  } catch {
    article.replaceChildren();
    raw.hidden = false;
    return showStatus("mdReadFallback");
  }
  source.hidden = outline.hidden = false;
  panel.hidden = !chrome.sidePanel?.open;
  void loadCheckSettings();
  positionDocument();
  for (let i = 0; i < 3; i++) requestNext();
});

"use strict";
const msg = chrome.i18n.getMessage;
document.documentElement.lang = chrome.i18n.getUILanguage();
document.title = document.querySelector("h1").textContent = msg("mdOutline");
const search = document.querySelector("input");
const statusText = document.querySelector("#outline output");
const list = document.querySelector("ul");
search.placeholder = msg("mdSearchHeading");
search.setAttribute("aria-label", search.placeholder);
let initialFocus = true;
let port,
  rows = [],
  current = -1,
  generation = 0;
const normalize = (text) => text.normalize("NFKC").toLowerCase();

function reset() {
  search.hidden = true;
  search.value = "";
  rows = [];
  current = -1;
  list.replaceChildren();
  statusText.textContent = msg("mdPanelWait");
}
function filter() {
  const query = normalize(search.value.trim());
  let hiddenBelow = Infinity,
    count = 0;
  for (const item of rows) {
    if (item.level <= hiddenBelow) hiddenBelow = Infinity;
    item.row.hidden = query
      ? !item.key.includes(query)
      : item.level > hiddenBelow;
    if (!item.row.hidden) count++;
    if (item.toggle) {
      item.toggle.hidden = !!query;
      item.toggle.textContent = item.folded ? "▸" : "▾";
      item.toggle.setAttribute("aria-expanded", String(!item.folded));
      if (item.folded && !item.row.hidden) hiddenBelow = item.level;
    }
  }
  statusText.textContent = !rows.length
    ? msg("mdNoHeadings")
    : !count
    ? msg("mdNoMatch")
    : count + " / " + rows.length;
}
function render(data) {
  if (data.changed) reset();
  if (!data.headings) return;
  search.hidden = false;
  const parents = [];
  const { revision } = data;
  rows = data.headings.map(({ text, level }, index) => {
    while (parents.length && parents.at(-1) >= level) parents.pop();
    const row = document.createElement("li");
    row.style.setProperty("--depth", parents.length);
    parents.push(level);
    const key = normalize(text);
    const item = {
      row,
      key,
      level,
      folded: rows[index]?.key === key && rows[index].folded,
    };
    if (data.headings[index + 1]?.level > level) {
      const toggle = (item.toggle = document.createElement("button"));
      toggle.setAttribute("aria-label", msg("mdToggle") + " " + text);
      toggle.onclick = () => {
        item.folded = !item.folded;
        filter();
      };
      row.append(toggle);
    }
    const button = (item.button = document.createElement("button"));
    const label = document.createElement("small");
    label.textContent = "H" + level;
    button.append(label, text);
    button.onclick = () => port?.postMessage({ revision, index });
    row.append(button);
    return item;
  });
  list.replaceChildren(...rows.map((item) => item.row));
  filter();
}
search.oninput = filter;
function plainKey(event) {
  return !(
    event.isComposing ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey
  );
}
search.onkeydown = (event) => {
  if (!plainKey(event) || !["Enter", "ArrowDown"].includes(event.key)) return;
  event.preventDefault();
  const first = rows.find((item) => !item.row.hidden)?.button;
  if (event.key === "Enter") first?.click();
  else first?.focus();
};
list.onkeydown = (event) => {
  if (!plainKey(event) || !event.key.startsWith("Arrow")) return;
  const visible = rows.filter((item) => !item.row.hidden);
  const index = visible.findIndex((item) => item.row.contains(event.target));
  const item = visible[index];
  if (!item) return;
  event.preventDefault();
  if (event.key === "ArrowUp") {
    if (index === 0) search.focus();
    else visible[index - 1].button.focus();
  } else if (event.key === "ArrowDown") {
    visible[index + 1]?.button.focus();
  } else if (!search.value.trim()) {
    if (event.key === "ArrowRight") {
      if (!item.toggle) return;
      if (item.folded) item.toggle.click();
      else visible[index + 1]?.button.focus();
    } else if (item.toggle && !item.folded) {
      item.toggle.click();
    } else {
      visible
        .slice(0, index)
        .findLast((parent) => parent.level < item.level)
        ?.button.focus();
    }
  }
};

const tree = folderTree(msg);
const folders = document.getElementById("folders"),
  headings = document.getElementById("headings");
const view = document.getElementById("tree"),
  outlineView = document.getElementById("outline");
folders.textContent = msg("treeTitle");
headings.textContent = msg("mdOutline");
addIcon(folders, "path", 16);
addIcon(headings, "guide", 16);
let treeTimer,
  activeTab,
  href,
  manual = null;
function selectTree(show) {
  clearTimeout(treeTimer);
  folders.setAttribute("aria-pressed", show);
  headings.setAttribute("aria-pressed", !show);
  view.hidden = !show;
  outlineView.hidden = show;
  if (!show) tree.stop();
  else if (manual !== null || !href || view.querySelector("#branches a"))
    tree.show(activeTab, href);
  else {
    // A preview can disappear briefly during rendering or SPA navigation.
    // Wait for the tab to settle before looking up the account and folders.
    treeTimer = setTimeout(() => tree.show(activeTab, href), 250);
  }
}
folders.onclick = () => selectTree((manual = true));
headings.onclick = () => selectTree((manual = false));

async function connect() {
  clearTimeout(treeTimer);
  const id = ++generation;
  port?.disconnect();
  port = null;
  reset();
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const reader = tab?.url?.startsWith(
    chrome.runtime.getURL("src/reader.html?"),
  );
  if (generation !== id) return;
  activeTab = tab;
  const source = reader ? new URL(tab.url).searchParams.get("file") : tab?.url;
  href = /^https:\/\/(?:[\w-]+\.)*app\.box\.com\//.test(source) ? source : null;
  // Wait for the first outline response before fetching the folder tree
  // on file pages. Markdown previews can provide headings without Box API calls.
  const checkPreview =
    !reader && href && /^\/file\/\d+\/?$/.test(new URL(href).pathname);
  selectTree(manual ?? (!reader && !checkPreview));
  if (
    !tab?.id ||
    (!reader && !/^https:\/\/(?:[\w-]+\.)*app\.box\.com\//.test(tab.url))
  )
    return;
  port = reader
    ? chrome.runtime.connect({ name: "readerOutline:" + tab.id })
    : chrome.tabs.connect(tab.id, { name: "outline", frameId: 0 });
  port.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    if (generation === id) {
      port = null;
      reset();
      if (checkPreview && manual === null) selectTree(true);
    }
  });
  port.onMessage.addListener((data) => {
    if (generation !== id) return;
    rows[current]?.button.removeAttribute("aria-current");
    if ("headings" in data) {
      if (manual === null && !reader) selectTree(!data.headings);
      render(data);
    }
    if (outlineView.hidden) return;
    current = data.current;
    const active = rows[current]?.button;
    active?.setAttribute("aria-current", "location");
    // Focus only on opening. Later tab changes must not interrupt editing.
    if (initialFocus && data.headings) {
      initialFocus = false;
      (active ?? search).focus();
    }
    if (active && !search.value && !list.matches(":hover, :focus-within"))
      active.scrollIntoView({ block: "nearest" });
  });
}
chrome.windows.getCurrent().then((win) => {
  chrome.tabs.onActivated.addListener((info) => {
    if (info.windowId === win.id) connect();
  });
  chrome.tabs.onUpdated.addListener((id, change, tab) => {
    if (
      tab.active &&
      tab.windowId === win.id &&
      (change.status === "complete" || change.url)
    )
      connect();
  });
  connect();
});

"use strict";

// Both Markdown tools live outside the editable document.
function markdownDialog(title) {
  const host = document.createElement("div");
  const shadow = host.attachShadow({ mode: "open" });
  const css = new CSSStyleSheet();
  css.replaceSync(`
    dialog {color-scheme:light dark;color:CanvasText;background:Canvas;border:0;
      padding:20px;border-radius:14px;width:min(620px,85vw);max-height:80vh;
      box-shadow:0 12px 44px #0005;font:14px/1.5 system-ui}
    dialog[open]{display:flex;flex-direction:column;gap:12px}
    dialog::backdrop{background:#080f1d80}
    header,footer{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
    strong{font-size:17px;flex:1}
    small{opacity:.8}
    output{color:CanvasText;font-weight:600}
    ul{margin:0;padding:0;overflow:auto;overscroll-behavior:contain;list-style:none}
    button{font:inherit;color:inherit;background:transparent;border:1px solid #8794a866;
      border-radius:7px;padding:6px 12px;cursor:pointer}
    button:disabled{opacity:.55;cursor:wait}
    button:hover:enabled,button:focus-visible{background:#4488ee24}
    li{border-top:1px solid #8794a844}
    li button{display:flex;align-items:baseline;gap:10px;width:100%;text-align:left;
      border:0;padding:10px 5px}
    code{flex:1;overflow-wrap:anywhere}
    b{color:light-dark(#954012,#ffbc84)}
    li[data-state=mdFound] b{color:light-dark(#166548,#75d7b1)}
    footer{justify-content:end}
    footer small{margin-inline-end:auto}
    :focus-visible{outline:2px solid light-dark(#155bbf,#99c7ff);outline-offset:-2px}
    input{flex:none;font:inherit;color:inherit;background:Canvas;padding:8px 12px;border:1px solid #8291a488;border-radius:6px}
    li span{overflow-wrap:anywhere}
    li .level{color:light-dark(#155bbf,#99c7ff);font:600 12px system-ui}
    li button[aria-current]{background:#4488ee18;box-shadow:inset 3px 0 #4384dd}
  `);
  shadow.adoptedStyleSheets = [css];
  function element(tag, parent, text) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    parent.append(node);
    return node;
  }
  const dialog = element("dialog", shadow);
  dialog.setAttribute("aria-label", title);
  const header = element("header", dialog);
  element("strong", header, title);
  const status = element("output", dialog);
  const list = element("ul", dialog);
  const footer = element("footer", dialog);
  const close = element("button", footer, chrome.i18n.getMessage("close"));
  close.onclick = () => dialog.close();
  dialog.addEventListener("close", () => host.remove(), { once: true });
  function show() {
    document.body.append(host);
    dialog.showModal();
  }
  function jump(node) {
    dialog.close();
    markdownJump(node);
  }
  return { dialog, header, status, list, footer, close, show, element, jump };
}

// Resolve each heading by its node rather than an ID or text. Duplicate
// headings work without assigning anchors to ProseMirror's editable nodes.
function showMarkdownOutline(root) {
  const msg = chrome.i18n.getMessage;
  const { dialog, header, status, list, footer, element, jump, show } =
    markdownDialog(msg("mdOutline"));
  header.append(status);
  footer.prepend(element("small", footer, msg("mdOutlineKeys")));
  const search = element("input", dialog);
  search.type = "search";
  search.placeholder = msg("mdSearchHeading");
  search.setAttribute("aria-label", search.placeholder);
  list.before(search);
  const normalize = (s) => s.normalize("NFKC").toLowerCase();
  let items = [],
    timer;
  function filter() {
    const query = normalize(search.value.trim());
    let count = 0;
    for (const item of items) {
      item.row.hidden = !item.key.includes(query);
      if (!item.row.hidden) count++;
    }
    status.textContent = !items.length
      ? msg("mdNoHeadings")
      : !count
      ? msg("mdNoMatch")
      : count + " / " + items.length;
    list.scrollTop = 0;
  }
  function render() {
    const rows = document.createDocumentFragment();
    const parents = [];
    items = [];
    const headings = markdownHeadings(root);
    const current = markdownPosition(root, headings);
    for (const { node, text, level } of headings) {
      while (parents.length && parents.at(-1) >= level) parents.pop();
      const row = element("li", rows);
      const button = element("button", row);
      button.style.paddingInlineStart = 8 + parents.length * 18 + "px";
      element("small", button, "H" + level).className = "level";
      if (items.length === current)
        button.setAttribute("aria-current", "location");
      element("span", button, text).dir = "auto";
      button.onclick = () => {
        if (!root.contains(node) || !node.isConnected) return render();
        jump(node);
      };
      items.push({ row, key: normalize(text) });
      parents.push(level);
    }
    list.replaceChildren(rows);
    filter();
  }
  search.oninput = filter;
  search.onkeydown = (event) => {
    if (event.isComposing || !["Enter", "ArrowDown"].includes(event.key))
      return;
    event.preventDefault();
    const first = list.querySelector("li:not([hidden]) button");
    if (event.key === "Enter") first?.click();
    else first?.focus();
  };
  list.onkeydown = (event) => {
    if (!["ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    const visible = items.filter((item) => !item.row.hidden);
    const index = visible.findIndex((item) => item.row.contains(event.target));
    const next = index + (event.key === "ArrowDown" ? 1 : -1);
    if (next < 0) search.focus();
    else visible[next]?.row.querySelector("button").focus();
  };
  const changes = new MutationObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(render, 120);
  });
  changes.observe(root, {
    subtree: true,
    characterData: true,
    childList: true,
  });
  const visibility = new ResizeObserver(() => {
    if (!root.isConnected || !root.getClientRects().length) dialog.close();
  });
  visibility.observe(root);
  dialog.onclose = () => {
    clearTimeout(timer);
    changes.disconnect();
    visibility.disconnect();
  };
  render();
  show();
  list.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest" });
  return dialog;
}

function markdownJump(node) {
  node?.scrollIntoView({ block: "center", behavior: "instant" });
  node?.animate(
    [{ outline: "3px solid #e49b16" }, { outline: "3px solid transparent" }],
    1800,
  );
}

function markdownHeadings(root) {
  const result = [];
  for (const node of root.querySelectorAll("h1,h2,h3,h4,h5,h6")) {
    if (node.closest(".cm-editor")) continue;
    const text = node.textContent.trim();
    if (!text || !node.getClientRects().length) continue;
    const level = Number(node.localName[1]);

    result.push({ node, text, level });
  }
  return result;
}
function markdownPosition(root, headings) {
  // Box can scroll the preview pane independently from the document.
  let top = 0;
  for (let pane = root; pane; pane = pane.parentElement) {
    if (getComputedStyle(pane).overflowY !== "visible")
      top = Math.max(top, pane.getBoundingClientRect().top);
  }

  let index = headings.length ? 0 : -1;
  for (let i = 1; i < headings.length; i++) {
    if (headings[i].node.getBoundingClientRect().top > top + 24) break;
    index = i;
  }
  return index;
}

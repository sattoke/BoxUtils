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
  let top = root.matches("article")
    ? document.querySelector("body > header")?.getBoundingClientRect().bottom ??
      0
    : 0;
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

// Keep the dialog outside ProseMirror and reuse the existing object URL.
function showMarkdownImage(record, label) {
  const host = document.createElement("div");
  const shadow = host.attachShadow({ mode: "open" });
  const css = new CSSStyleSheet();
  css.replaceSync(`
    dialog {color-scheme:light dark; color:CanvasText; background:Canvas;
      padding:0; border:0; border-radius:12px; box-shadow:0 16px 64px #0005;
      width: min(94vw, 1600px); height:90vh; font:14px system-ui;}
    dialog[open]{display:flex;flex-direction:column}
    dialog.maximized{width:100vw;height:100dvh;max-width:none;max-height:none;margin:0;border-radius:0}
    input{width:clamp(90px,17vw,240px);accent-color:#155bbf;cursor:pointer}
    output{min-width:5ch;text-align:right;font-variant-numeric:tabular-nums}
    dialog::backdrop{background:#080f1dcc}
    header{display:flex;align-items:center;gap:6px;padding:10px;flex-wrap:wrap}
    strong{flex:1;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;padding-inline:6px}
    button{font:inherit;cursor:pointer;background:transparent;color:inherit;border:0;border-radius:6px;padding:6px 10px}
    button:hover{background:color-mix(in srgb,CanvasText 10%,Canvas)}
    button[aria-pressed=true]{color:white;background:#155bbf}
    section{display:flex;min-height:0;flex:1;overflow:auto;overscroll-behavior:contain;background:color-mix(in srgb,CanvasText 5%,Canvas)}
    img{margin:auto;flex:none;cursor:zoom-in}
  `);
  shadow.adoptedStyleSheets = [css];
  const dialog = document.createElement("dialog");
  const header = document.createElement("header");
  const title = document.createElement("strong");
  const stage = document.createElement("section");
  const image = new Image();
  dialog.setAttribute("aria-label", label);
  title.textContent = image.alt = label;
  image.src = record.blob;
  header.append(title);
  const controls = [];
  const slider = document.createElement("input");
  slider.type = "range";
  slider.min = "1";
  slider.max = "800";
  slider.setAttribute("aria-label", chrome.i18n.getMessage("markdownZoom"));
  const output = document.createElement("output");
  let current = 100,
    fitting = true;
  function zoom(percent, pointer) {
    fitting = percent === 0;
    const area = stage.getBoundingClientRect();
    if (!area.width || !area.height) return;
    // Keep the same point under the cursor, or center on slider changes.
    const x = pointer?.clientX ?? area.left + area.width / 2;
    const y = pointer?.clientY ?? area.top + area.height / 2;
    const before = image.getBoundingClientRect();
    const u = before.width
      ? Math.min(1, Math.max(0, (x - before.left) / before.width))
      : 0.5;
    const v = before.height
      ? Math.min(1, Math.max(0, (y - before.top) / before.height))
      : 0.5;
    current = fitting
      ? 100 *
        Math.min(
          area.width / record.width,
          area.height / record.height,
          dialog.classList.contains("maximized") ? Infinity : 1,
        )
      : Math.min(Number(slider.max), Math.max(1, Math.round(percent)));
    if (fitting) slider.max = String(Math.max(800, Math.ceil(current * 2)));
    image.style.width = (record.width * current) / 100 + "px";
    image.style.height = (record.height * current) / 100 + "px";
    image.style.cursor = fitting ? "zoom-in" : "zoom-out";
    if (!fitting) {
      const after = image.getBoundingClientRect();
      stage.scrollBy(
        after.left + u * after.width - x,
        after.top + v * after.height - y,
      );
    }
    slider.value = String(Math.round(current));
    output.textContent =
      (current < 1 ? current.toFixed(2) : Math.round(current)) + "%";
    slider.setAttribute("aria-valuetext", output.textContent);
    for (const [button, value] of controls)
      button.setAttribute(
        "aria-pressed",
        String(value === (fitting ? 0 : current)),
      );
  }
  slider.oninput = () => zoom(slider.valueAsNumber);
  stage.addEventListener(
    "wheel",
    (event) => {
      if (!event.deltaY || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      event.stopPropagation();
      const step =
        event.deltaMode === 0 ? Math.min(1, Math.abs(event.deltaY) / 100) : 1;
      const delta = Math.max(1, Math.round(current * 0.1 * step));
      zoom(current - Math.sign(event.deltaY) * delta, event);
    },
    { passive: false },
  );
  image.onclick = (e) => zoom(fitting ? Math.max(200, current * 2) : 0, e);
  const resize = new ResizeObserver(() => {
    if (fitting) zoom(0);
  });
  for (const scale of [0, 100, 200]) {
    const button = document.createElement("button");
    button.textContent = scale
      ? scale + "%"
      : chrome.i18n.getMessage("markdownFit");
    button.onclick = () => zoom(scale);
    controls.push([button, scale]);
    header.append(button);
  }
  const maximize = document.createElement("button");
  maximize.textContent = chrome.i18n.getMessage("markdownMaximize");
  maximize.onclick = () => {
    const full = dialog.classList.toggle("maximized");
    maximize.textContent = chrome.i18n.getMessage(
      full ? "markdownRestore" : "markdownMaximize",
    );
    zoom(0);
  };
  header.append(slider, output, maximize);
  const close = document.createElement("button");
  close.textContent = chrome.i18n.getMessage("close");
  close.onclick = () => dialog.close();
  header.append(close);
  stage.append(image);
  dialog.append(header, stage);
  shadow.append(dialog);
  dialog.onclick = (e) => {
    if (e.target === dialog || e.target === stage) dialog.close();
  };
  dialog.onclose = () => {
    resize.disconnect();
    host.remove();
    record.dialog = null;
  };
  document.body.append(host);
  dialog.showModal();
  zoom(0);
  resize.observe(stage);
  record.dialog = dialog;
}

// The preview and the read-only tab share outline tracking and navigation.
function connectOutline(port, route, previewRoot, editor) {
  let root,
    path,
    timer,
    scrollTimer,
    revision = 0,
    current = -1,
    headings = [];
  function position() {
    clearTimeout(scrollTimer);
    scrollTimer = null;
    if (!root?.isConnected || path !== route()) return;
    const index = markdownPosition(root, headings);
    if (index === current) return;
    current = index;
    port.postMessage({ current });
  }
  function scroll() {
    scrollTimer ??= setTimeout(position, 90);
  }
  const resize = new ResizeObserver(scheduleRefresh);
  function refresh() {
    clearTimeout(timer);
    const next = route() && previewRoot();
    const changed = next !== root || path !== route();
    if (changed) {
      observer.disconnect();
      resize.disconnect();
      root = next;
      path = route();
      if (root) {
        resize.observe(root);
        observer.observe(root, {
          subtree: true,
          childList: true,
          characterData: true,
          attributeFilter: ["hidden", "class", "style"],
        });
        // Detect removal of the preview without tracking edits in other panes.
        for (
          let parent = root.parentElement;
          parent;
          parent = parent.parentElement
        )
          observer.observe(parent, { childList: true });
      } else if (path) {
        observer.observe(document.body, { subtree: true, childList: true });
        for (const candidate of document.querySelectorAll(editor))
          resize.observe(candidate);
      }
    }
    const entries = root ? markdownHeadings(root) : [];
    if (
      !changed &&
      entries.length === headings.length &&
      entries.every(
        ({ node, text, level }, i) =>
          node === headings[i].node &&
          text === headings[i].text &&
          level === headings[i].level,
      )
    )
      return position();
    headings = entries;
    current = root ? markdownPosition(root, entries) : -1;
    port.postMessage({
      revision: ++revision,
      changed,
      current,
      headings: root
        ? entries.map(({ text, level }) => ({ text, level }))
        : null,
    });
  }
  function scheduleRefresh() {
    clearTimeout(timer);
    timer = setTimeout(refresh, 120);
  }
  const observer = new MutationObserver((records) => {
    if (root && !root.isConnected) return refresh();
    if (root) return scheduleRefresh();
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node.nodeType !== 1) continue;
        const candidate = node.matches(editor)
          ? node
          : node.querySelector(editor);
        if (candidate) {
          resize.observe(candidate);
          scheduleRefresh();
        }
      }
    }
  });
  port.onMessage.addListener((msg) => {
    const entry = headings[msg.index];
    if (
      msg.revision === revision &&
      entry &&
      path === route() &&
      root === previewRoot() &&
      root.contains(entry.node) &&
      entry.node.textContent.trim() === entry.text
    )
      markdownJump(entry.node);
  });
  function dispose() {
    clearTimeout(timer);
    clearTimeout(scrollTimer);
    observer.disconnect();
    resize.disconnect();
    window.removeEventListener("scroll", scroll, true);
    window.navigation?.removeEventListener("currententrychange", refresh);
    window.removeEventListener("pagehide", dispose);
    port.disconnect();
  }
  port.onDisconnect.addListener(dispose);
  window.addEventListener("pagehide", dispose);
  window.addEventListener("scroll", scroll, true);
  window.navigation?.addEventListener("currententrychange", refresh);
  refresh();
}

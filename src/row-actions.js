"use strict";

// Only the top-level Box Web app has the row menu and can invoke its actions.
if (typeof boxRowMenu !== "undefined") {
  const rowSelector = "[data-resin-file_id], [data-resin-folder_id]";
  const msg = chrome.i18n.getMessage;
  const updateBatch = createBatchCopy();
  const bars = new Map();
  const css = new CSSStyleSheet();
  css.replaceSync(`
    :host { position:absolute; top:0; left:0; z-index:2; width:max-content; line-height:1; }
    div { display:flex; align-items:center; gap:2px; border-radius:8px; padding:2px;
      background:var(--surface); box-shadow:0 0 0 1px #889ab53d,0 2px 5px #1427450c; }
    button { display:grid; place-items:center; background:none; border:0; border-radius:6px;
      cursor:pointer; width:28px; height:28px; padding:0; color:var(--ink); }
    button:hover,button:focus-visible { background:var(--tint); color:var(--accent); }
    button:focus-visible { outline:2px solid currentColor; }
    button[hidden] { display:none; }
    button[data-action="more"] svg { transform:rotate(90deg); }
    svg { pointer-events:none; }
  `);
  let settings,
    revision = 0,
    scheduled;
  function rowOf(element) {
    return element?.closest?.(rowSelector);
  }

  // Use rendered text bounds, not the whole width of a flexible name cell.
  // Keep native controls, including the ones shown on hover, unobstructed.
  function freeSpace(row, rect) {
    const occupied = [];
    const add = (box) => {
      if (box.width && box.bottom > rect.top && box.top < rect.bottom)
        occupied.push([box.left - 6, box.right + 6]);
    };
    for (const el of row.querySelectorAll(
      "button,input,select,img,svg,[role=button],[role=checkbox],[contenteditable=true]",
    ))
      add(el.getBoundingClientRect());
    const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    while (walker.nextNode()) {
      if (!walker.currentNode.data.trim()) continue;
      range.selectNodeContents(walker.currentNode);
      for (const box of range.getClientRects()) add(box);
    }
    let start = Math.max(0, rect.left) + 8;
    const end = Math.min(innerWidth, rect.right) - 10;
    let best = { width: 0 };
    occupied.sort((a, b) => a[0] - b[0]);
    occupied.push([end, end]);
    for (const [left, right] of occupied) {
      const edge = Math.min(end, left);
      if (edge - start > best.width)
        best = { width: edge - start, right: edge };
      start = Math.max(start, right);
    }
    return best;
  }

  function makeBar(row, url) {
    const host = document.createElement("span");
    host.dataset.boxutilsActions = "";
    host.style.display = "none";
    const root = host.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [css];
    const group = document.createElement("div");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", "BoxUtils");
    root.append(group);
    const folder = row.hasAttribute("data-resin-folder_id");
    function button(action, icon, label) {
      const control = document.createElement("button");
      control.type = "button";
      control.dataset.action = action;
      control.title = "BoxUtils · " + label;
      control.setAttribute("aria-label", label);
      addIcon(control, icon, 17);
      control.onclick = (e) => {
        if (
          !e.isTrusted ||
          !location.pathname.startsWith("/folder/") ||
          boxRowMenu.rowURL(row) !== url ||
          !host.isConnected
        )
          return;
        if (action === "more") boxRowMenu.openForButton(row, url, control);
        else
          chrome.runtime
            .sendMessage({
              method: "boxRowAction",
              linkUrl: url,
              menuItemId: action,
            })
            .catch(() => {});
      };
      group.append(control);
      return control;
    }
    if (settings.open)
      button(
        folder ? "openFolder" : "openFile",
        folder ? "folder" : "file",
        msg(folder ? "openFolder" : "openFile"),
      );
    if (settings.copy && settings.defaultName !== null)
      button(
        "copy-quick",
        "pathCopy",
        msg("cmdCopy") + " · " + settings.defaultName,
      );
    if (settings.more)
      button("more", "chevron", msg("rowMore")).setAttribute(
        "aria-haspopup",
        "menu",
      );
    for (const event of [
      "pointerdown",
      "pointerup",
      "mousedown",
      "mouseup",
      "click",
      "dblclick",
      "keydown",
    ])
      host.addEventListener(event, (e) => e.stopPropagation());
    row.append(host);
    return { url, host, group, x: 0, y: 0 };
  }

  function refresh() {
    scheduled = null;
    if (selectionDirty) updateBatch(settings);
    selectionDirty = false;
    const folder = location.pathname.startsWith("/folder/");
    for (const [row, bar] of bars) {
      if (
        !folder ||
        !row.isConnected ||
        bar.host.parentNode !== row ||
        boxRowMenu.rowURL(row) !== bar.url
      ) {
        if (row === boxRowMenu.buttonRow) boxRowMenu.closeButtonMenu();
        bar.host.remove();
        bars.delete(row);
      }
    }
    if (!settings || settings.mode === "off" || !folder) return;
    const rows =
      settings.mode === "always"
        ? document.querySelectorAll(rowSelector)
        : new Set([
            hovered,
            boxRowMenu.buttonRow,
            (
              document.activeElement?.shadowRoot?.activeElement ??
              document.activeElement
            )?.matches(":focus-visible")
              ? rowOf(document.activeElement)
              : null,
          ]);
    const shown = new Set();
    for (const row of rows) {
      if (
        !row?.isConnected ||
        row.matches("a,button") ||
        !row.matches(".table-row,[role=row],.files-list *")
      )
        continue;
      const url = boxRowMenu.rowURL(row);
      if (!url || row.querySelector("[contenteditable=true],input[type=text]"))
        continue;
      const rect = row.getBoundingClientRect();
      if (rect.height < 30 || rect.bottom < 0 || rect.top > innerHeight)
        continue;
      const gap = freeSpace(row, rect);
      if (gap.width < 32) continue;
      if (!bars.has(row)) bars.set(row, makeBar(row, url));
      const bar = bars.get(row);
      const { host, group } = bar;
      const compact = gap.width < group.childElementCount * 30 + 2;
      if (!group.childElementCount || (compact && !settings.more)) continue;
      for (const button of group.children) {
        const hide = compact && button.dataset.action !== "more";
        if (button.hidden !== hide) button.hidden = hide;
      }
      const dark =
        getComputedStyle(row)
          .color.match(/\d+/g)
          ?.slice(0, 3)
          .reduce((sum, x) => sum + Number(x), 0) > 420;
      host.style.setProperty("--surface", dark ? "#202e40" : "#fff");
      host.style.setProperty("--ink", dark ? "#e3edfc" : "#375574");
      host.style.setProperty("--accent", dark ? "#91c7ff" : "#095cbd");
      host.style.setProperty("--tint", dark ? "#324d69" : "#e8f2ff");
      host.style.display = "block";

      const origin = host.getBoundingClientRect();
      bar.x += gap.right - origin.right;
      bar.y += rect.top + (rect.height - origin.height) / 2 - origin.top;
      host.style.transform = "translate(" + bar.x + "px," + bar.y + "px)";
      shown.add(row);
    }
    for (const [row, bar] of bars)
      if (!shown.has(row)) bar.host.style.display = "none";
  }
  let hovered,
    selectionDirty = false;
  function selectionChanged() {
    selectionDirty = true;
    schedule();
  }
  function schedule() {
    if (settings && settings.mode !== "off" && !scheduled)
      scheduled = requestAnimationFrame(refresh);
  }
  async function load() {
    const version = ++revision;
    const prefs = await chrome.runtime
      .sendMessage({ method: "rowActionSettings" })
      .catch(() => null);
    if (version !== revision) return;
    settings = prefs;
    updateBatch(settings);
    boxRowMenu.closeButtonMenu();
    for (const bar of bars.values()) bar.host.remove();
    bars.clear();
    schedule();
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync" && (changes.copySettings || changes.rowActions)) load();
  });
  document.addEventListener(
    "pointerover",
    (event) => {
      const next = rowOf(event.target);
      if (next !== hovered) {
        hovered = next;
        schedule();
      }
    },
    true,
  );
  document.addEventListener(
    "pointerout",
    (event) => {
      if (!event.relatedTarget) {
        hovered = null;
        schedule();
      }
    },
    true,
  );
  for (const name of ["focusin", "focusout", "scroll", "resize"])
    window.addEventListener(name, schedule, true);
  window.navigation?.addEventListener("currententrychange", selectionChanged);
  window.addEventListener("popstate", selectionChanged);
  document.addEventListener("change", selectionChanged, true);
  new MutationObserver((records) => {
    if (
      records.some(
        (record) =>
          record.attributeName !== "class" ||
          record.target.matches(".table-row,[role=row]"),
      )
    )
      selectionChanged();
  }).observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: [
      "data-resin-file_id",
      "data-resin-folder_id",
      "aria-selected",
      "aria-checked",
      "data-selected",
      "checked",
      "class",
    ],
  });
  load();
}

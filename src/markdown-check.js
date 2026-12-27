"use strict";

// Snapshot the rendered references. The owner closes the report on edits,
// navigation, settings changes or authentication changes.
function showMarkdownCheck(path, records, reload) {
  const msg = chrome.i18n.getMessage;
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
  `);
  shadow.adoptedStyleSheets = [css];
  function element(tag, parent, text) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    parent.append(node);
    return node;
  }
  const dialog = element("dialog", shadow);
  dialog.setAttribute("aria-label", msg("mdCheck"));
  const header = element("header", dialog);
  element("strong", header, msg("mdCheck"));
  const status = element("output", dialog);
  const list = element("ul", dialog);
  element("small", dialog, msg("mdCheckHint"));
  const footer = element("footer", dialog);
  const retry = element("button", footer, msg("mdRecheck"));
  const close = element("button", footer, msg("close"));
  const groups = new Map();
  for (const [node, { image, raw }] of records) {
    const key = String(image) + raw;
    if (!groups.has(key)) groups.set(key, { raw, image, nodes: [] });
    groups.get(key).nodes.push(node);
  }
  const entries = [...groups.values()];
  let port;
  function finish() {
    port?.disconnect();
    port = null;
    retry.disabled = false;
  }
  function render() {
    finish();
    const issues = entries.filter((e) => e.state !== "mdFound");
    status.textContent = entries.length
      ? msg("mdReview") + " " + issues.length + " / " + entries.length
      : msg("mdEmpty");
    const rows = document.createDocumentFragment();
    for (const entry of [
      ...issues,
      ...entries.filter((e) => e.state === "mdFound"),
    ]) {
      const row = element("li", rows);
      row.dataset.state = entry.state;
      const button = element("button", row);
      element("small", button, msg(entry.image ? "mdImageType" : "mdLinkType"));
      element("code", button, entry.raw).dir = "auto";
      if (entry.nodes.length > 1)
        element("small", button, "×" + entry.nodes.length);
      element("b", button, msg(entry.state));
      button.onclick = () => {
        const node = entry.nodes.find((n) => n.isConnected);
        dialog.close();
        node?.scrollIntoView({ block: "center", behavior: "instant" });
        node?.animate(
          [
            { outline: "3px solid #e49b16" },
            { outline: "3px solid transparent" },
          ],
          1800,
        );
      };
    }
    list.replaceChildren(rows);
    list.scrollTop = 0;
  }
  function run() {
    if (!entries.length) return render();
    list.replaceChildren();
    retry.disabled = true;
    let next = 0,
      done = 0;
    const pending = new Set();
    for (const entry of entries) entry.state = "mdUnknown";
    const channel = chrome.runtime.connect({ name: "markdownCheck" });
    port = channel;
    function pump() {
      if (port !== channel) return;
      if (done === entries.length) return render();
      status.textContent =
        msg("mdChecking") + " " + done + " / " + entries.length;
      while (next < entries.length && pending.size < 3) {
        const id = next++;
        const { image, raw } = entries[id];
        pending.add(id);
        channel.postMessage({ id, path, image, raw });
      }
    }
    channel.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      if (port === channel) render();
    });
    channel.onMessage.addListener(({ id, result, reset }) => {
      if (port !== channel) return;
      if (reset) {
        dialog.close();
        void reload();
        return;
      }
      if (!pending.delete(id)) return;
      if (["mdFound", "mdDenied", "mdNotFound"].includes(result))
        entries[id].state = result;
      done++;
      pump();
    });
    pump();
  }
  close.onclick = () => dialog.close();
  retry.onclick = (event) => {
    if (event.isTrusted && !retry.disabled) run();
  };
  dialog.onclose = () => {
    finish();
    host.remove();
  };
  document.body.append(host);
  dialog.showModal();
  run();
  return dialog;
}

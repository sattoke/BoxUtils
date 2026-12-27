"use strict";

// Snapshot the rendered references. The owner closes the report on edits,
// navigation, settings changes or authentication changes.
function showMarkdownCheck(path, records, reload) {
  const msg = chrome.i18n.getMessage;
  const { dialog, status, list, footer, close, show, element, jump } =
    markdownDialog(msg("mdCheck"));
  footer.before(element("small", dialog, msg("mdCheckHint")));
  const retry = element("button", footer, msg("mdRecheck"));
  close.before(retry);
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
        jump(node);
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
  retry.onclick = (event) => {
    if (event.isTrusted && !retry.disabled) run();
  };
  dialog.onclose = finish;
  show();
  run();
  return dialog;
}

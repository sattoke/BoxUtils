"use strict";
const byId = (id) => document.getElementById(id);
const msg = chrome.i18n.getMessage;
const target = URL.parse(new URL(location.href).searchParams.get("folder"));
const format = byId("format");
let formats = [],
  job,
  ready;
function status(message, error = false) {
  byId("status").textContent = message;
  byId("status").classList.toggle("error", error);
}
function reset() {
  job?.disconnect();
  job = null;
  byId("fields").disabled = false;
  byId("start").disabled = false;
  byId("cancel").hidden = true;
}
function copyReady() {
  let error;
  try {
    error = copyItems(ready, byId("separator").value);
  } catch {
    error = msg("htmlError");
  }
  if (error) {
    ready = null;
    status(error, true);
    return;
  }
  status(msg("batchDone", String(ready.length)));
  ready = null;
}
function run(inspect) {
  const port = chrome.runtime.connect({ name: "folderList" });
  job = port;
  const rows = [];
  byId("start").disabled = true;
  byId("fields").disabled = !inspect;
  byId("cancel").hidden = false;
  status(msg("waitApi"));
  port.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    if (job === port) {
      reset();
      status(msg("disconnected"), true);
    }
  });
  port.onMessage.addListener((data) => {
    if (job !== port) return;
    if (data.name)
      byId("target").textContent =
        data.name + "  ·  " + target.pathname.split("/").pop();
    if (data.rows) rows.push(...data.rows);
    if (data.count !== undefined)
      status(msg("listProgress", [String(data.folders), String(data.count)]));
    if (data.error) {
      reset();
      status(
        data.error + (data.status ? " (HTTP " + data.status + ")" : ""),
        true,
      );
      return;
    }
    if (!data.done) return;
    reset();
    if (inspect) return status(msg("listHint"));
    if (!rows.length) return status(msg("listEmpty"));
    ready = rows;
    if (document.hasFocus()) copyReady();
    else status(msg("listReady", String(rows.length)));
  });
  const setting = {
    ...formats[format.selectedIndex],
    sheetHeader: byId("headers").checked,
  };
  port.postMessage({
    inspect,
    setting,
    kind: byId("kind").value,
    depth: byId("recursive").checked ? byId("depth").valueAsNumber : 1,
  });
}
byId("recursive").onchange = () => {
  byId("depthRow").hidden =
    byId("depthHint").hidden =
    byId("depth").disabled =
      !byId("recursive").checked;
};
format.onchange = () => {
  const setting = formats[format.selectedIndex];
  byId("headerRow").hidden = !setting.sheet;
  byId("separatorRow").hidden = !!setting.sheet;
  byId("headers").checked = setting.sheetHeader !== false;
};
byId("fields").oninput = () => {
  ready = null;
  if (!job) status(msg("listHint"));
};
byId("cancel").onclick = () => {
  reset();
  status(msg("listCanceled"));
};
document.querySelector("form").onsubmit = (event) => {
  event.preventDefault();
  if (job) return;
  if (ready) copyReady();
  else run(false);
};
async function init() {
  if (
    !target ||
    target.protocol !== "https:" ||
    !/(^|\.)app\.box\.com$/.test(target.hostname) ||
    !/^\/folder\/\d+$/.test(target.pathname) ||
    target.username ||
    target.password
  )
    return status(msg("listFolderOnly"), true);
  byId("target").href = target.href;
  byId("target").textContent = target.pathname;
  const { copySettings = [] } = await chrome.storage.sync.get("copySettings");
  const excel = COPY_PRESETS.find((item) => item.sheet);
  formats = [
    {
      ...excel,
      name: msg("listExcel"),
      hierarchy: true,
    },
    ...copySettings.filter((item) => !item.hidden),
  ];
  for (const item of formats) format.add(new Option(item.name));
  format.onchange();
  run(true);
}
init();

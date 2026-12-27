"use strict";
const el = (id) => document.getElementById(id);
let current,
  tabId,
  results = [];
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!current || msg.request !== current || sender.tab?.id !== tabId) return;
  results.push(msg.report);
  el("status").textContent =
    results.length +
    " フレーム / 参照 " +
    results.reduce((n, r) => n + r.refs.length, 0) +
    " 件";
  el("save").disabled = false;
  document.querySelector("textarea").value = JSON.stringify(results, null, 2);
});
el("run").onclick = async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  tabId = tab.id;
  current = crypto.randomUUID();
  results = [];
  el("save").disabled = true;
  document.querySelector("textarea").value = "";
  el("status").textContent =
    "応答待ち。反応がなければ Box を再読み込みしてください。";
  await chrome.tabs
    .sendMessage(tabId, { request: current, mode: el("mode").value })
    .catch(() => {});
};
el("save").onclick = () => {
  const a = document.createElement("a");
  a.download = "BU2-" + results[0].mode + ".json";
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(results, null, 2)], { type: "application/json" }),
  );
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};

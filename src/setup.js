"use strict";

const PORTABLE_KEYS = [
  "theme",
  "rowActions",
  "copySettings",
  "detailedDateTime",
  "markdownUpdates",
  "markdownReader",
  "markdownImages",
  "markdownLinks",
  "pathConversionRules",
  "badgeSettings",
  "diffSettings",
];
const byId = (id) => document.getElementById(id);
const msg = (key, args) => chrome.i18n.getMessage(key, args);
let credentialsEdited = false;
let detectedRoot = "";

const rowFields = {
  copySettings: [
    "icon",
    "hidden",
    "menuVisible",
    "isDefault",
    "width",
    "name",
    "output",
    "htmlOutput",
    "sheet",
    "sheetHeader",
    "search",
    "replace",
  ],
  pathConversionRules: ["search", "replace"],
  badgeSettings: [
    "badgeSettingId",
    "start",
    "length",
    "search",
    "sign",
    "fgColor",
    "bgColor",
  ],
};

const diffModes = [
  "none",
  "text",
  "image",
  "both",
  "sheets",
  "sheetFormulas",
  "cells",
];

function normalizeDiffRule(rule, seen) {
  const preprocess = rule.preprocess ?? "none";
  if (
    !Array.isArray(rule.extensions) ||
    !rule.extensions.length ||
    typeof rule.command !== "string" ||
    !diffModes.includes(preprocess) ||
    /[\r\n\0]/.test(rule.command)
  )
    throw new Error();
  const extensions = rule.extensions.map((raw) => {
    const ext = raw.trim().replace(/^\./, "").toLowerCase();
    if (!/^[\p{L}\p{N}_+-]+$/u.test(ext) || seen.has(ext)) throw new Error();
    seen.add(ext);
    return ext;
  });
  if (
    preprocess !== "none" &&
    extensions.some((ext) => !["pptx", "docx", "xlsx"].includes(ext))
  )
    throw new Error();
  if (
    ["sheets", "sheetFormulas", "cells"].includes(preprocess) &&
    extensions.some((ext) => ext !== "xlsx")
  )
    throw new Error();
  return {
    extensions,
    command: preprocess === "cells" ? "" : rule.command.trim(),
    preprocess,
  };
}

function portableSettings(data) {
  if (!data || typeof data !== "object") throw new Error();
  const result = {};
  for (const key of PORTABLE_KEYS) {
    if (!Object.hasOwn(data, key)) continue;
    let value = data[key];
    if (key === "rowActions") {
      if (!["hover", "always", "off"].includes(value?.mode)) throw new Error();
      value = {
        mode: value.mode,
        open: value.open !== false,
        copy: value.copy !== false,
        more: value.more !== false,
        breadcrumbs: value.breadcrumbs !== false,
      };
    } else if (key === "theme") {
      if (!["system", "dark", "light"].includes(value)) throw new Error();
    } else if (["detailedDateTime", "markdownUpdates", "markdownReader", "markdownImages", "markdownLinks"].includes(key)) {
      if (typeof value !== "boolean") throw new Error();
    } else if (key === "diffSettings") {
      if (typeof value?.diffCommandOptions !== "string") throw new Error();
      const seen = new Set();
      const rules = (value.rules ?? []).map((rule) =>
        normalizeDiffRule(rule, seen),
      );
      value = { diffCommandOptions: value.diffCommandOptions, rules };
    } else {
      if (
        !Array.isArray(value) ||
        value.some((row) => !row || typeof row !== "object")
      )
        throw new Error();
      value = value.map((row) =>
        Object.fromEntries(
          rowFields[key]
            .filter((field) => Object.hasOwn(row, field))
            .map((field) => {
              if (
                field === "hidden" ||
                field === "sheet" ||
                field === "sheetHeader" ||
                field === "isDefault" ||
                field === "menuVisible"
              )
                return [field, row[field] === true];
              if (field === "width") return [field, copyWidth(row)];
              if (field === "icon") return [field, copyIcon(row)];
              if (
                row[field] != null &&
                !["string", "number"].includes(typeof row[field])
              )
                throw new Error();
              return [field, row[field]];
            }),
        ),
      );
      if (
        key === "copySettings" &&
        value.some(
          (row) =>
            typeof row.name !== "string" ||
            typeof row.output !== "string" ||
            (row.htmlOutput != null && typeof row.htmlOutput !== "string"),
        )
      )
        throw new Error();
    }
    result[key] = value;
  }
  if (!Object.keys(result).length) throw new Error();
  return result;
}

function credentials() {
  return {
    clientId: byId("clientId").value.trim(),
    clientSecret: byId("clientSecret").value.trim(),
  };
}

async function setupCall(action, fields = {}) {
  const reply = await chrome.runtime
    .sendMessage({ method: "setup", action, ...fields })
    .catch(() => null);
  if (!reply?.ok)
    throw new Error(
      (reply?.error || msg("operationError")) +
        (reply?.status ? " (HTTP " + reply.status + ")" : ""),
    );
  return reply;
}

function showConnection(id, label, ready = false) {
  const button = byId(id + "-summary");
  button.querySelector("span").textContent = msg(label);
  button.classList.toggle("ready", ready);
}
async function refreshAuthStatus() {
  const { clientId, clientSecret, refresh_token } =
    await chrome.storage.local.get([
      "clientId",
      "clientSecret",
      "refresh_token",
    ]);
  byId("clientId").value = clientId ?? "";
  byId("clientSecret").value = clientSecret ?? "";
  showConnection(
    "box",
    clientId && clientSecret ? "savedAccount" : "setupNeeded",
  );
  byId("account").open = !refresh_token;
  byId("registration").open = !clientId || !clientSecret;
  byId("auth-status").textContent = msg(
    refresh_token
      ? "authStored"
      : clientId && clientSecret
      ? "keysStored"
      : "noAccount",
  );
}

async function handleAuth(action) {
  if (action === "disconnect" && !confirm(msg("confirmDisconnect"))) return;
  const controls = document.querySelectorAll(
    "#auth-actions button,#clientId,#clientSecret",
  );
  const status = byId("auth-status");
  for (const control of controls) control.disabled = true;
  status.textContent = msg("testing");
  showConnection("box", "checkingNow");
  try {
    const result = await setupCall(
      action,
      action === "disconnect" ? {} : credentials(),
    );
    await refreshAuthStatus();
    markSaved(byId("setup"));
    if (action !== "disconnect") {
      showConnection("box", "checkedNow", true);
      await rememberCheck("apiCheck", "checkedNow");
    }
    status.textContent = msg(
      action === "disconnect"
        ? result.revoked
          ? "revoked"
          : "removedLocally"
        : "verified",
    );
  } catch (error) {
    await rememberCheck("apiCheck", "needsAttention");
    showConnection("box", "needsAttention");
    byId("account").open = true;
    status.textContent = error.message;
  } finally {
    for (const control of controls) control.disabled = false;
  }
}

async function checkHelper() {
  showConnection("helper", "checkingNow");
  byId("probe").disabled = true;
  byId("helper-status").textContent = msg("checkingHelper");
  const result = await setupCall("probe").catch(() => ({
    state: "helperMissing",
  }));
  byId("probe").disabled = false;
  byId("helper-status").textContent = msg(result.state, result.version);
  const ready = result.state === "helperReady";
  showConnection("helper", ready ? "checkedNow" : "needsAttention", ready);
  detectedRoot = result.root || "";
  byId("drive-status").textContent = result.version
    ? msg("rootFound", detectedRoot || msg("notDetected"))
    : "";
  byId("diff-status").textContent = result.version
    ? msg("diffFound", result.diff || msg("notDetected"))
    : "";
  byId("use-diff").hidden = !result.diff;
  byId("use-diff").onclick = () => {
    byId("diff-command-options").value = '"' + result.diff + '"';
    showTab("diff");
    updateUnsaved();
  };
  byId("drive-roots").dispatchEvent(new Event("input"));
  await rememberCheck(
    "helperCheck",
    ready && !result.missing?.length ? "checkedNow" : "needsAttention",
  );
  return result;
}

function showTab(key) {
  document.querySelector('.tab[data-i18n="' + key + '"]').click();
}

function initializeSetup() {
  showConnection("helper", "checkNow");
  byId("box-summary").onclick = () =>
    byId("registration").closest("section").scrollIntoView();
  byId("helper-summary").onclick = () => {
    byId("probe").closest("section").scrollIntoView();
    byId("probe").focus({ preventScroll: true });
  };

  const goal = byId("goal");
  const updatePlan = () => {
    for (const section of document.querySelectorAll("[data-goals]")) {
      section.hidden =
        goal.value !== "all" &&
        !section.dataset.goals.split(" ").includes(goal.value);
    }
    for (const option of byId("quick-preset").options) {
      option.hidden =
        goal.value === "url" &&
        !["${url}", "${url_simple}"].includes(
          COPY_PRESETS[option.index].output,
        );
      if (goal.value === "url" && COPY_PRESETS[option.index].htmlOutput)
        option.hidden = true;
    }
    byId("quick-preset").selectedIndex = goal.value === "path" ? 1 : 0;
    if (
      !byId("probe").disabled &&
      ["open", "clipboard", "diff"].includes(goal.value)
    )
      checkHelper();
  };
  goal.addEventListener("change", updatePlan);
  initializeDiagnostics(updatePlan);
  const channel = new BroadcastChannel("boxutils-settings");
  channel.onmessage = ({ data }) => {
    if (data !== "setup") return;
    goal.value = "all";
    updatePlan();
    showTab("setupTab");
  };
  for (const button of document.querySelectorAll("[data-tab]")) {
    button.onclick = () => showTab(button.dataset.tab);
  }
  for (const [field, button, value] of [
    ["app-name", "copy-name", "BoxUtils"],
    ["purpose", "copy-purpose", msg("purposeExample")],
    ["cors-origin", "copy-cors", location.origin],
    ["redirect-url", "copy-redirect", chrome.identity.getRedirectURL()],
    ["extension-id", "copy-id", chrome.runtime.id],
  ]) {
    byId(field).value = value;
    byId(button).onclick = async () => {
      try {
        await navigator.clipboard.writeText(value);
        byId(button).textContent = msg("copied");
      } catch {
        byId(field).select();
        byId(button).textContent = msg("manualCopy");
      }
    };
  }
  for (const action of ["connect", "reauth", "disconnect"])
    byId(action).onclick = () => handleAuth(action);
  byId("probe").onclick = checkHelper;
  byId("helper-status").textContent = msg("unchecked");
  const updateCount = () => {
    byId("preset-count").textContent = msg(
      "presetCount",
      String(document.querySelectorAll(".copy-setting").length),
    );
  };
  updateCount();
  new MutationObserver(updateCount).observe(byId("copy-settings-container"), {
    childList: true,
  });
  for (const [field, button] of [
    ["quick-preset", "use-preset"],
    ["preset", "add-preset"],
  ]) {
    for (const preset of COPY_PRESETS) byId(field).add(new Option(preset.name));
    byId(button).onclick = () => {
      const row = addCopySetting(COPY_PRESETS[byId(field).selectedIndex]);
      showTab("pathCopy");
      row.scrollIntoView({ block: "center" });
      row.querySelector("input").focus();
    };
  }
  updatePlan();
}

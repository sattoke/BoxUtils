"use strict";

// Session cache contains only status codes and timestamps.
function rememberCheck(key, state) {
  return chrome.storage.session.set({ [key]: { state, time: Date.now() } });
}

function initializeDiagnostics(updatePlan) {
  function navigate(target) {
    if (target === "apiCheck" || target === "helperCheck") {
      byId("goal").value = "all";
      updatePlan();
      showTab("setupTab");
      byId(target === "apiCheck" ? "box-summary" : "helper-summary").click();
    } else showTab(target);
  }
  async function followLink() {
    const { diagnosticTarget: link } = await chrome.storage.session.get(
      "diagnosticTarget",
    );
    if (!link) return;
    await chrome.storage.session.remove("diagnosticTarget");
    if (
      Date.now() - link.time < 10000 &&
      ["apiCheck", "helperCheck"].includes(link.target)
    )
      navigate(link.target);
  }
  chrome.storage.session.onChanged.addListener((changes) => {
    if (changes.diagnosticTarget?.newValue) followLink();
  });
  followLink();

  const run = byId("diagnose"),
    copy = byId("copy-report"),
    status = byId("diagnostic-status");
  const list = byId("diagnostic-results"),
    fallback = byId("report-fallback");
  let report = "";
  run.onclick = async () => {
    run.disabled = copy.disabled = true;
    copy.textContent = msg("copyReport");
    fallback.hidden = true;
    list.replaceChildren();
    status.textContent = msg("checkingNow");
    try {
      const [api, helper, { driveRoots }, { diffSettings }, platform] =
        await Promise.all([
          setupCall("diagnoseApi"),
          checkHelper(),
          chrome.storage.local.get("driveRoots"),
          chrome.storage.sync.get("diffSettings"),
          chrome.runtime.getPlatformInfo(),
        ]);
      await rememberCheck("apiCheck", api.state);
      if (!credentialsEdited)
        showConnection("box", api.state, api.state === "checkedNow");
      const ready = helper.state === "helperReady";
      const root = driveRoot("boxdrive_win_absolute", driveRoots);
      const diff = Boolean(
        diffSettings?.diffCommandOptions?.trim() || diffSettings?.rules?.length,
      );
      const version = /^\d+(?:\.\d+){1,3}(?:-(?:dev|(?:beta|rc)\.\d+))?$/.test(
        helper.version,
      )
        ? helper.version
        : "";
      const checked = new Date();
      // Never copy DOM content, paths, API responses or exception messages.
      const manifest = chrome.runtime.getManifest();
      const lines = [
        checked.toISOString(),
        "OS: " + platform.os,
        "UI: " + chrome.i18n.getUILanguage(),
      ];
      function row(label, value, ok, target) {
        const term = document.createElement("dt"),
          description = document.createElement("dd");
        term.textContent = label;
        const item = document.createElement(target ? "button" : "span");
        if (target) item.onclick = () => navigate(target);
        item.textContent = value;
        item.className = ok ? "good" : "attention";
        description.append(item);
        list.append(term, description);
        lines.push(label + ": " + value);
      }
      row("BoxUtils", manifest.version_name ?? manifest.version, true);
      row(
        msg("apiConfig"),
        msg(api.configured ? "configured" : "setupNeeded"),
        api.configured,
        "apiCheck",
      );
      row("Box API", msg(api.state), api.state === "checkedNow", "apiCheck");
      row(
        "BoxUtilsHelper",
        ready
          ? msg("checkedNow") + " " + version
          : msg(
              helper.state === "helperLegacy"
                ? "updateHelper"
                : "needsAttention",
            ),
        ready,
        "helperCheck",
      );
      if (ready) {
        const missing = helper.missing;
        row(
          msg("helperSupport"),
          !missing
            ? msg("unchecked")
            : missing.length
            ? msg(
                "missingFeatures",
                missing
                  .map((key) =>
                    msg(
                      {
                        openFolder: "openFolder",
                        openFile: "openFileLabel",
                        showDiff: "diff",
                      }[key],
                    ),
                  )
                  .join(", "),
              )
            : msg("supportedFeatures"),
          missing?.length === 0,
          "helperCheck",
        );
      }
      row(
        "Box Drive",
        msg(!ready ? "unchecked" : helper.root ? "detected" : "notDetected"),
        !!helper.root,
        "helperCheck",
      );
      row(
        msg("diagnosticRoot"),
        msg(
          root
            ? "configured"
            : helper.root
            ? "detected"
            : ready
            ? "notDetected"
            : "unchecked",
        ),
        !!(root || helper.root),
        "pathCopy",
      );
      row(
        msg("diagnosticDiff"),
        msg(
          diff ? "configured" : helper.diff ? "toolCandidate" : "setupNeeded",
        ),
        diff,
        "diff",
      );
      report = lines.join("\n");
      status.textContent = msg("checkedAt", checked.toLocaleString());
      copy.disabled = false;
    } catch {
      status.textContent = msg("operationError");
    } finally {
      run.disabled = false;
    }
  };
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(report);
      copy.textContent = msg("copied");
    } catch {
      fallback.value = report;
      fallback.hidden = false;
      fallback.select();
      copy.textContent = msg("manualCopy");
    }
  };
}

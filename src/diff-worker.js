"use strict";

// After a Box history.pushState navigation sender.url can still be the
// original document. Check its origin, but use the current top-level tab path.
function diffPage(sender, kind) {
  const url = sender.tab?.url;
  if (
    sender.frameId !== 0 ||
    !boxPage(sender.url) ||
    !boxPage(url) ||
    new URL(sender.url).origin !== new URL(url).origin ||
    getURLTypeAndIdentifier(url)[0] !== kind
  )
    throw new OperationError(chrome.i18n.getMessage("diffPageChanged"));
  return new URL(url);
}

// Strip query strings and fragments before keeping a source in session storage.
function diffFile(url) {
  const [type, id] = getURLTypeAndIdentifier(url);
  if (!boxPage(url) || type !== "file")
    throw new OperationError(chrome.i18n.getMessage("diffFilesOnly"));
  return new URL(url).origin + "/file/" + id;
}

async function diffMenu(action, url, step) {
  const msg = chrome.i18n.getMessage;
  if (action === "diffClear") {
    await chrome.storage.session.remove("diffSource");
    return msg("diffCleared");
  }
  const target = diffFile(url);
  if (action === "diffMark") {
    const id = target.split("/").pop();
    const source = {
      url: target,
      id,
      name: "#" + id,
      path: "",
      reverse: false,
    };
    await chrome.storage.session.set({ diffSource: source });
    const info = await getInfo(target, step).catch(() => null);
    if (info?.name) {
      const { diffSource } = await chrome.storage.session.get("diffSource");
      if (diffSource?.url === target)
        await chrome.storage.session.set({
          diffSource: {
            ...diffSource,
            name: info.name,
            path: (info.path_collection?.entries || [])
              .map((e) => e.name)
              .join(" / "),
          },
        });
    }
    return msg("diffMarked");
  }
  const { diffSource } = await chrome.storage.session.get("diffSource");
  if (!diffSource) throw new OperationError(msg("diffMissing"));
  const pair = [diffSource.url, target];
  await launchDiff(diffSource.reverse ? pair.reverse() : pair, null, step);
  return msg("success");
}

async function launchDiff(urls, versions, step) {
  const msg = chrome.i18n.getMessage;
  const files = urls.map(diffFile);
  if (
    files.length !== 2 ||
    (!versions &&
      getURLTypeAndIdentifier(files[0])[1] ===
        getURLTypeAndIdentifier(files[1])[1])
  )
    throw new OperationError(msg("diffFilesOnly"));
  const { diffSettings } = await chrome.storage.sync.get("diffSettings");
  let command = diffSettings?.diffCommandOptions?.trim();
  let preprocess = "none";
  const rules = diffSettings?.rules || [];
  if (rules.length) {
    const extensions = await Promise.all(
      [...new Set(files)].map(async (url) => {
        const { name } = await getInfo(url, step);
        if (!name) throw new OperationError(msg("invalidResponse"));
        return /\.([^.]+)$/.exec(name)?.[1].toLowerCase() || "";
      }),
    );
    const rule = rules.find((r) =>
      extensions.every((ext) => r.extensions.includes(ext)),
    );
    if (rule) {
      command = rule.command?.trim() || command;
      preprocess = rule.preprocess ?? "none";
    }
  }
  if (preprocess === "cells") command = "";
  else if (!command) throw new OperationError(msg("setupDiff"));
  step?.(msg("diffStarting"));
  if (preprocess !== "none") {
    const status = await chrome.runtime
      .sendNativeMessage("jp.toke.boxutils_helper", { method: "getStatus" })
      .catch(() => null);
    const feature = ["sheets", "sheetFormulas"].includes(preprocess)
      ? "sheetGrid"
      : preprocess === "cells"
      ? "excelDiff"
      : "officeDiff";
    if (!status?.capabilities?.includes(feature))
      throw new OperationError(msg("diffUpdateHelper"));
  }
  let accessToken = await getAccessToken(false, step);
  if (!versions) {
    // Helper numbers the current file V(total_count + 1), including V1.
    const latest = async () =>
      Promise.all(
        files.map(async (url) => {
          const { total_count } = await getVersions(accessToken, url);
          if (!Number.isSafeInteger(total_count) || total_count < 0)
            throw new OperationError(msg("invalidResponse"));
          return "V" + (total_count + 1);
        }),
      );
    try {
      versions = await latest();
    } catch (error) {
      if (error.status !== 401) throw error;
      accessToken = await getAccessToken(true, step);
      versions = await latest();
    }
  }
  step?.(msg(preprocess === "none" ? "diffStarting" : "diffConverting"));
  const reply = await chrome.runtime
    .sendNativeMessage("jp.toke.boxutils_helper", {
      method: "showDiff",
      retentionDays:
        (await chrome.storage.local.get("retentionDays")).retentionDays ?? 0,
      preprocess,
      accessToken,
      commandOptions: command,
      url1: files[0],
      versionNo1: versions[0],
      url2: files[1],
      versionNo2: versions[1],
    })
    .catch(() => null);
  if (reply?.status !== "success") {
    const known = [
      "diffNoOffice",
      "diffRenderFailed",
      "diffExtractFailed",
      "diffOfficePart",
      "diffOfficeLimit",
      "diffGridLimit",
      "diffOfficeEmpty",
      "diffOfficeCache",
      "diffOfficeZip",
      "diffOfficeStructure",
      "diffOfficeXML",
    ];
    const reason = msg(known.includes(reply?.code) ? reply.code : "diffFailed");
    if (reply?.item === 1 || reply?.item === 2) {
      throw new OperationError(
        msg("diffOfficeItem", [
          String(reply.item),
          versions[reply.item - 1],
          reason,
        ]),
      );
    }
    throw new OperationError(reason);
  }
}

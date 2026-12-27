"use strict";

const CLIENT_KEYS = ["clientId", "clientSecret"];
const TOKEN_KEYS = ["access_token", "refresh_token", "refreshDateTime"];

const localAccess = chrome.storage.local.setAccessLevel({
  accessLevel: "TRUSTED_CONTEXTS",
});

async function migrateCredentials() {
  await localAccess;
  const legacy = await chrome.storage.sync.get(CLIENT_KEYS);
  if (!Object.keys(legacy).length) return;
  const local = await chrome.storage.local.get(CLIENT_KEYS);
  if (!local.clientId && !local.clientSecret)
    await chrome.storage.local.set(legacy);
  await chrome.storage.sync.remove(CLIENT_KEYS);
}

async function updateCredentials(clientId, clientSecret, reset = false) {
  return navigator.locks.request("refreshAccessToken", async () => {
    const old = await chrome.storage.local.get(CLIENT_KEYS);
    if (
      reset ||
      old.clientId !== clientId ||
      old.clientSecret !== clientSecret
    ) {
      await chrome.storage.session.remove([
        "apiCheck",
        "diffSource",
        "markdownBase",
      ]);
      await invalidateBadges();
      await chrome.storage.local.remove(TOKEN_KEYS);
      await chrome.storage.local.set({ clientId, clientSecret });
    }
  });
}

async function disconnectBox() {
  return navigator.locks.request("refreshAccessToken", async () => {
    const { clientId, clientSecret, access_token } =
      await chrome.storage.local.get([...CLIENT_KEYS, "access_token"]);
    let revoked = false;
    try {
      if (access_token && clientId && clientSecret) {
        await boxRequest("https://api.box.com/oauth2/revoke", {
          method: "POST",
          signal: AbortSignal.timeout(10000),
          body: new URLSearchParams({
            client_id: clientId,
            client_secret: clientSecret,
            token: access_token,
          }),
        });
        revoked = true;
      }
    } catch {
      // 通信障害時も端末から削除する。サーバーでの失効は保証しない。
    }
    await chrome.storage.session.remove([
      "apiCheck",
      "diffSource",
      "markdownBase",
    ]);
    await invalidateBadges();
    await chrome.storage.local.remove([...TOKEN_KEYS, ...CLIENT_KEYS]);
    return { revoked };
  });
}

async function probeHelper() {
  let timer;
  try {
    const reply = await Promise.race([
      chrome.runtime.sendNativeMessage("jp.toke.boxutils_helper", {
        method: "getStatus",
      }),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(null), 5000);
      }),
    ]);
    if (!reply) return { state: "helperMissing" };
    if (reply.status !== "success" || !reply.version)
      return { state: "helperLegacy" };
    const root = reply.boxDriveRoot || "";
    return {
      state: "helperReady",
      version: reply.version,
      features: reply.capabilities || [],
      tools: reply.tools || [],
      excel: reply.excel,
      powerpoint: reply.powerpoint,
      libre: reply.libre,
      missing: Array.isArray(reply.capabilities)
        ? ["openFolder", "openFile", "showDiff"].filter(
            (key) => !reply.capabilities.includes(key),
          )
        : null,
      root: isAbsoluteWindowsRoot(root) ? root : "",
      diff: reply.diffTool || "",
    };
  } catch {
    return { state: "helperMissing" };
  } finally {
    clearTimeout(timer);
  }
}

// 資格情報の変更や端末情報の取得は拡張機能の設定画面に限定する。
async function setupRequest(request) {
  const { action, clientId, clientSecret } = request;
  if (action === "diagnoseApi") return diagnoseApi();
  if (action === "probe") return probeHelper();
  if (
    [
      "cacheInfo",
      "cacheOpen",
      "cacheClear",
      "checkCommand",
      "testTool",
      "testPreprocess",
    ].includes(action)
  ) {
    const result = await chrome.runtime.sendNativeMessage(
      "jp.toke.boxutils_helper",
      { method: action, value: request.value },
    );
    if (result?.status !== "success") throw new Error();
    return { result };
  }
  if (action === "disconnect") return disconnectBox();
  if (!["save", "connect", "reauth"].includes(action)) throw new Error();
  if (action !== "save" && (!clientId || !clientSecret)) {
    throw new OperationError(chrome.i18n.getMessage("checkAuth"));
  }
  await updateCredentials(clientId, clientSecret, action === "reauth");
  if (action === "save") return {};
  const info = await getInfo("https://app.box.com/folder/0");
  if (info?.id !== "0")
    throw new OperationError(chrome.i18n.getMessage("invalidResponse"));
  return { verified: true };
}

// Read-only check: never start interactive OAuth or rotate credentials.
async function diagnoseApi() {
  const { clientId, clientSecret, access_token } =
    await chrome.storage.local.get([...CLIENT_KEYS, "access_token"]);
  if (!clientId || !clientSecret)
    return { configured: false, state: "setupNeeded" };
  if (!access_token) return { configured: true, state: "testRequired" };
  try {
    const info = await getFileDirInfo(
      "https://app.box.com/folder/0",
      access_token,
      undefined,
      AbortSignal.timeout(10000),
    );
    return {
      configured: true,
      state: info?.id === "0" ? "checkedNow" : "needsAttention",
    };
  } catch (error) {
    return {
      configured: true,
      state: error.status === 401 ? "testRequired" : "needsAttention",
    };
  }
}

"use strict";

importScripts("drive-path.js");
importScripts("web-path.js");
importScripts("version-list.js");
importScripts("icons.js");
importScripts("copy-data.js");
importScripts("presets.js");
importScripts("setup-worker.js");
importScripts("context-menu.js");
importScripts("diff-worker.js");
importScripts("folder-worker.js");
importScripts("note-worker.js");
importScripts("markdown-path.js");
importScripts("markdown-worker.js");
importScripts("markdown-copy.js");

const STORAGE_VERSION = 2;

chrome.runtime.onInstalled.addListener(async (details) => {
  await migrateCredentials();
  await initializeSettings();
  refreshLinkMenus();
  if (details.reason === "install") chrome.runtime.openOptionsPage();
});

async function initializeSettings() {
  const options = await chrome.storage.sync.get();
  if (options.initialized && Object.hasOwn(options, "storageVersion")) return;
  // Never clear unrelated sync keys, even if the replacement exceeds quota.
  const update = { initialized: true, storageVersion: STORAGE_VERSION };
  const legacy = [];
  const copies = [];
  for (let i = 1; i <= 5; i++) {
    const copy = {};
    for (const field of ["name", "output", "search", "replace"]) {
      const key = field + i;
      if (Object.hasOwn(options, key)) legacy.push(key);
      copy[field] = options[key] ?? "";
    }
    if (copy.output) copies.push(copy);
  }
  if (!Array.isArray(options.copySettings))
    update.copySettings = legacy.length ? copies : COPY_PRESETS.slice(0, 5);
  if (!Object.hasOwn(options, "detailedDateTime"))
    update.detailedDateTime = false;
  await chrome.storage.sync.set(update);
  if (legacy.length) await chrome.storage.sync.remove(legacy);
}

async function getCurrentTabInfo() {
  const tabs = await chrome.tabs.query({
    active: true,
    lastFocusedWindow: true,
  });
  const source = readerSource(tabs[0].url);
  return [tabs[0].id, source || tabs[0].url, Boolean(source)];
}

const VARIABLE_PATTERN = /(?<!\$)\${(.*?)}/g;
const OUTSIDE_BOX = chrome.i18n.getMessage("outsideBox");
const ITEM_REQUIRED = chrome.i18n.getMessage("itemRequired");

function getURLTypeAndIdentifier(url) {
  let page;
  try {
    page = new URL(url);
  } catch {
    return [];
  }
  if (page.protocol !== "https:" || !/(^|\.)box\.com$/.test(page.hostname)) {
    return [];
  }
  const match =
    /(^|\.)app\.box\.com$/.test(page.hostname) &&
    page.pathname.match(/^\/(file|folder|notes)\/(\d+)(?:\/|$)/);
  return match ? [match[1], match[2]] : ["box"];
}

// URL と固定文字列だけの書式なら、Box の検索結果などでもコピーできる。
function unavailableReason(url, output, htmlOutput = "") {
  const [type] = getURLTypeAndIdentifier(url);
  if (!type) return OUTSIDE_BOX;
  if (type !== "box") return "";
  return typeof output === "string" && !requiresMetadata(output, htmlOutput)
    ? ""
    : ITEM_REQUIRED;
}

function requiresMetadata(output, htmlOutput, forAuth = false) {
  for (const [, name] of [output, htmlOutput]
    .join("\n")
    .matchAll(VARIABLE_PATTERN)) {
    if (forAuth && ["file_id", "item_type"].includes(name)) continue;
    if (name !== "url" && name !== "url_simple") return true;
  }
  return false;
}

async function getPopupState(url) {
  if (!url) [, url] = await getCurrentTabInfo();
  const { copySettings = [] } = await chrome.storage.sync.get("copySettings");
  const { clientId, clientSecret } = await chrome.storage.local.get(
    CLIENT_KEYS,
  );
  const reason = unavailableReason(url);
  const [type] = getURLTypeAndIdentifier(url);
  return {
    reason,
    file: type === "file",
    note: type === "notes",
    folder: type === "folder",
    apiConfigured: Boolean(clientId && clientSecret),
    needsSetup:
      !reason &&
      (!clientId || !clientSecret) &&
      copySettings.some(
        ({ output, htmlOutput, hidden, sheet }) =>
          hidden !== true &&
          requiresMetadata(output, sheet ? "" : htmlOutput, true),
      ),
    defaultIndex: defaultCopyIndex(copySettings),
    copies: copySettings.map((setting) => ({
      hidden: setting.hidden === true,
      width: copyWidth(setting),
      name: setting.name,
      icon: copyIcon(setting),
      reason: unavailableReason(
        url,
        setting.output,
        setting.sheet ? "" : setting.htmlOutput,
      ),
    })),
  };
}

function getApiEndpoint(taburl) {
  const [type, id] = getURLTypeAndIdentifier(taburl);

  switch (type) {
    case "file":
    case "notes":
      return `https://api.box.com/2.0/files/${id}`;
    case "folder":
      return `https://api.box.com/2.0/folders/${id}`;
    default:
      throw new Error("Invalid URL");
  }
}

function getContentApiEndpoint(taburl) {
  const [type, id] = getURLTypeAndIdentifier(taburl);

  if (type !== "file") {
    throw new Error("Invalid URL");
  }

  return `https://api.box.com/2.0/${type}s/${id}/content`;
}

function getVersionsApiEndpoint(taburl) {
  const [type, id] = getURLTypeAndIdentifier(taburl);

  if (type !== "file") {
    throw new Error("Invalid URL");
  }

  return `https://api.box.com/2.0/${type}s/${id}/versions`;
}

// ポップアップに渡せるエラーは固定文と HTTP ステータスだけに限定する。
class OperationError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

async function boxRequest(endpoint, options, describeError) {
  let response;
  try {
    response = await fetch(endpoint, options);
  } catch {
    throw new OperationError(chrome.i18n.getMessage("networkError"));
  }
  if (!response.ok) {
    throw new OperationError(
      (await describeError?.(response)) || chrome.i18n.getMessage("apiError"),
      response.status,
    );
  }
  return response;
}

async function getInfo(url, step, version) {
  step?.(chrome.i18n.getMessage("getToken"));
  let token = await getAccessToken(false, step);
  try {
    return await getFileDirInfo(url, token, step, undefined, version);
  } catch (error) {
    if (error.status !== 401) throw error;
    step?.(chrome.i18n.getMessage("refreshToken"), "HTTP 401");
    token = await getAccessToken(true, step);
    return getFileDirInfo(url, token, step, undefined, version);
  }
}

/**
 * バッジ表示に必要な情報を取得
 *
 * @param {string} url - バッジ情報を取得する対象のURL。
 * @param {string} versionNo - バージョン番号。"V1" や "V2" という形式で表される。
 * @returns {Promise<Object>} バッジ情報を含むオブジェクトを解決するPromise。
 */
async function getBadge(url, versionNo) {
  const { badgeSettings = [] } = await chrome.storage.sync.get("badgeSettings");
  if (badgeSettings.length) {
    let token = await getAccessToken();
    async function authorized(load) {
      try {
        return await load(token);
      } catch (error) {
        if (error.status !== 401) throw error;
        token = await getAccessToken(true);
        return load(token);
      }
    }
    const file = await authorized((t) => getFileDirInfo(url, t));
    const versions = await authorized((t) => getVersions(t, url));
    const versionId = makeVersionList(file, versions)[versionNo];
    if (!versionId)
      throw new OperationError(chrome.i18n.getMessage("invalidResponse"));
    let previousRange, dataBytes;
    for (let i = 0; i < badgeSettings.length; i++) {
      const { start, length } = badgeSettings[i];
      const range = JSON.stringify([start, length]);
      if (previousRange !== range) {
        dataBytes = await authorized((t) =>
          getContent(t, url, versionId, start, length),
        );
        previousRange = range;
      }
      const index = await searchBytesInData(dataBytes, badgeSettings[i].search);

      if (index >= 0) {
        return {
          url: url,
          versionNo: versionNo,
          matched: true,
          position: (start === "" ? 0 : Number(start)) + index,
          badgeSettingId: badgeSettings[i].badgeSettingId,
          search: badgeSettings[i].search,
          sign: badgeSettings[i].sign,
          fgColor: badgeSettings[i].fgColor,
          bgColor: badgeSettings[i].bgColor,
        };
      }
    }
  }
  return {
    url: url,
    versionNo: versionNo,
    matched: false,
  };
}

/**
 * バイト列から指定された文字列を検索し、最初に見つかった位置のインデックスを返却
 *
 * @param {Uint8Array} dataBytes - 検索対象のバイナリデータ。
 * @param {string} userSpecifiedString - 検索するバイト列を表す文字列。
 * @returns {number} バイト列が見つかった場合はその位置のインデックス、見つからなかった場合は-1。
 */
async function searchBytesInData(dataBytes, userSpecifiedString) {
  try {
    const userSpecifiedBytes = convertStringToBytes(userSpecifiedString);
    return indexOfBytes(dataBytes, userSpecifiedBytes);
  } catch (error) {
    return -1;
  }
}

/**
 * 文字列をバイト列に変換する関数
 *
 * @param {string} str - 変換する対象の文字列。
 * @returns {Uint8Array} 変換されたバイト列。/
 */
function convertStringToBytes(str) {
  const bytes = [];
  for (let i = 0; i < str.length; i++) {
    if (str[i] === "\\" && str[i + 1] === "x") {
      const hex = str.substr(i + 2, 2);
      bytes.push(parseInt(hex, 16));
      i += 3;
    } else if (str[i] === "\\" && str[i + 1] === "\\") {
      bytes.push(92);
      i += 1;
    } else {
      bytes.push(str.charCodeAt(i));
    }
  }
  return new Uint8Array(bytes);
}

/**
 * バイト列から指定されたバイト列を検索し、最初に見つかった位置のインデックスを返却
 *
 * @param {Uint8Array} source - 検索対象のソースバイト列。
 * @param {Uint8Array} target - 検索するバイト列。
 * @returns {number} バイト列が見つかった場合はその位置のインデックス、見つからなかった場合は-1。
 */
function indexOfBytes(source, target) {
  for (let i = 0; i < source.length - target.length + 1; i++) {
    if (source[i] === target[0]) {
      let match = true;
      for (let j = 1; j < target.length; j++) {
        if (source[i + j] !== target[j]) {
          match = false;
          break;
        }
      }
      if (match) {
        return i;
      }
    }
  }
  return -1;
}

/**
 * file APIとversions APIの結果を基に、バージョンリストを作成
 *
 * @param {Object} file - file APIの応答。
 * @param {Object} versions - versions APIの応答。
 * @returns {Object} バージョン番号をキーに、バージョンIDを値に持つオブジェクト。
 */
function makeVersionList(file, versions) {
  const result = {};

  if (versions.total_count > 0) {
    versions.entries.forEach((entry, index) => {
      const key = `V${versions.total_count - index}`;
      result[key] = entry.id;
    });
  }

  const lastKey = `V${versions.total_count + 1}`;
  result[lastKey] = file.file_version.id;

  return result;
}

/**
 * アクセストークンを取得する。
 * @param {bool} doRefresh トークンのリフレッシュを行うかどうか。
 *     一度当関数から返却されたアクセストークンを用いたAPI呼び出しが失敗した場合などに利用する。
 *     このケースは当プログラム外でアクセストークンが無効化された場合などに発生する可能性がある。
 *     [TODO] invalidateAccessToken()に処理を分離した方がいいか？
 *            そのあとアクセストークンを取得することを考えるとやはりこの関数でやった方がいい？
 * @return {string} アクセストークン
 */
async function getAccessToken(doRefresh = false, step, interactive = true) {
  // アクセストークンの有効期限は
  // https://ja.developer.box.com/guides/api-calls/permissions-and-errors/expiration/
  // によると60分(3600秒)。
  // なおトークンレスポンスの expires_in には基本的に4000秒以上のランダムな値となっていそうなので
  // 時刻のずれなどによる猶予期間の考慮はクライアント側では不要そう。
  const ACCESS_TOKEN_EXPIRATION_TIME = 60 * 60 * 1000; // アクセストークンの有効期間(ミリ秒)。

  if (!doRefresh) {
    const result = await chrome.storage.local.get([
      "access_token",
      "refreshDateTime",
    ]);
    const accessToken = result["access_token"];
    const refreshDateTime = result["refreshDateTime"] ?? 0;

    if (accessToken) {
      if (Date.now() - refreshDateTime < ACCESS_TOKEN_EXPIRATION_TIME) {
        return accessToken;
      }
    }
  }

  if (!doRefresh) step?.(chrome.i18n.getMessage("refreshToken"));
  return refreshAccessToken(step, interactive);
}

/**
 * アクセストークンのリフレッシュを行う。
 * @return {string} アクセストークン
 */
async function refreshAccessToken(step, interactive = true) {
  // 有効期限の切れたアクセストークンを利用して
  // 複数のAPIアクセスが同時に行われた場合などは、
  // そのAPIアクセス一つ一つ毎にリフレッシュの要求が発生して、
  // リフレッシュトークンとアクセストークンが次々に無効化される可能性がある。
  // それを回避するためにリフレッシュは排他処理を行い、
  // 一度リフレッシュが成功したのちはしばらくリフレッシュを禁止することとする。
  // つまりリフレッシュの要求があったとしても
  // 実際には既に直前にリフレッシュが完了している状態のため、
  // 余計なリフレッシュを行わないように
  // リフレッシュ直後のアクセストークンを返却する。
  // リフレッシュ禁止期間は同時に発生した
  // 無効なアクセストークンを用いたAPIアクセス全てに対して
  // ロックの確認とストレージに保存したアクセストークンを
  // 返し終わるのに十分な期間以上あればよい。
  // またアクセストークンの寿命(Boxの場合60分)より長すぎる期間とすると
  // アクセストークンが無効になっているのに
  // リフレッシュができなくなってしまう。
  // またその他のなんらかの要因でアクセストークンが無効化された場合も考えると
  // なるべく短い期間の方が望ましい。
  // ここでは仮に10秒とする。
  const minRefreshInterval = 10000; // リフレッシュ処理後、次のリフレッシュ処理をするまでの最低待ち時間(ミリ秒)

  // リフレッシュトークンの有効期限は
  // https://ja.developer.box.com/guides/api-calls/permissions-and-errors/expiration/
  // によると60日。
  const REFRESH_TOKEN_EXPIRATION_TIME = 60 * 24 * 60 * 60 * 1000; // リフレッシュトークンの有効期間(ミリ秒)。

  let accessToken;
  let refreshToken;
  let tokenResponse;
  let refreshDateTime;

  await navigator.locks.request("refreshAccessToken", async () => {
    const options = await chrome.storage.local.get(CLIENT_KEYS);
    const clientId = options["clientId"];
    const clientSecret = options["clientSecret"];
    if (!clientId || !clientSecret) {
      throw new OperationError(chrome.i18n.getMessage("checkAuth"));
    }
    const result = await chrome.storage.local.get([
      "access_token",
      "refresh_token",
      "refreshDateTime",
    ]);
    refreshToken = result["refresh_token"];
    accessToken = result["access_token"];
    refreshDateTime = result["refreshDateTime"] ?? 0;

    // 直前にリフレッシュされていれば有効なアクセストークンとなっているはずなため
    // ストレージに格納されているアクセストークンをそのまま返却する。
    if (accessToken && Date.now() - refreshDateTime < minRefreshInterval) {
      return;
    }

    if (
      !refreshToken ||
      Date.now() - refreshDateTime > REFRESH_TOKEN_EXPIRATION_TIME
    ) {
      if (!interactive) throw new OperationError(chrome.i18n.getMessage("checkAuth"));
      tokenResponse = await getTokensFromAuthorization(
        clientId,
        clientSecret,
        step,
      );
    } else {
      const params = new URLSearchParams();
      params.append("grant_type", "refresh_token");
      params.append("refresh_token", refreshToken);
      params.append("client_id", clientId);
      params.append("client_secret", clientSecret);

      const endpoint = "https://api.box.com/oauth2/token";
      step?.(chrome.i18n.getMessage("waitRefresh"));
      const res = await boxRequest(endpoint, {
        method: "post",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: params,
      });
      tokenResponse = await res.json();
    }

    if (!tokenResponse?.access_token || !tokenResponse.refresh_token) {
      throw new OperationError(chrome.i18n.getMessage("tokenMissing"));
    }
    step?.(chrome.i18n.getMessage("saveAuth"));
    accessToken = tokenResponse["access_token"];
    refreshToken = tokenResponse["refresh_token"];
    refreshDateTime = Date.now();

    await chrome.storage.local.set({
      access_token: accessToken,
      refresh_token: refreshToken,
      refreshDateTime: refreshDateTime,
    });

    return;
  });

  return accessToken;
}

function getRandomString() {
  const randArray = new Uint32Array(4);
  crypto.getRandomValues(randArray);

  return btoa(randArray.join(""))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

async function getTokensFromAuthorization(clientId, clientSecret, step) {
  const state = getRandomString();
  const redirectUri = chrome.identity.getRedirectURL();

  step?.(chrome.i18n.getMessage("waitAuth"));
  const responseUrl = await chrome.identity
    .launchWebAuthFlow({
      url: `https://account.box.com/api/oauth2/authorize?client_id=${encodeURIComponent(
        clientId,
      )}&redirect_uri=${encodeURIComponent(
        redirectUri,
      )}&response_type=code&state=${state}`,
      interactive: true,
    })
    .catch(() => {
      throw new OperationError(chrome.i18n.getMessage("authFailed"));
    });

  const returnedState = new URL(responseUrl).searchParams.get("state");

  if (returnedState !== state) {
    throw new OperationError(chrome.i18n.getMessage("stateMismatch"));
  }

  const code = new URL(responseUrl).searchParams.get("code");

  if (!code) throw new OperationError(chrome.i18n.getMessage("denied"));
  step?.(chrome.i18n.getMessage("exchange"));
  const params = new URLSearchParams();
  params.append("grant_type", "authorization_code");
  params.append("code", code);
  params.append("redirect_uri", redirectUri);
  params.append("client_id", clientId);
  params.append("client_secret", clientSecret);

  const endpoint = "https://api.box.com/oauth2/token";
  const res = await boxRequest(endpoint, {
    method: "post",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: params,
  });

  return await res.json();
}

async function getFileDirInfo(url, accessToken, step, signal, version) {
  step?.(chrome.i18n.getMessage("checkUrl"));
  let endpoint;
  try {
    endpoint = getApiEndpoint(url);
    if (version && getURLTypeAndIdentifier(url)[0] !== "folder")
      endpoint +=
        "?fields=id,type,name,size,path_collection,parent,created_at,modified_at,created_by,modified_by,version_number";
  } catch {
    throw new OperationError(chrome.i18n.getMessage("openItem"));
  }
  step?.(chrome.i18n.getMessage("waitApi"));
  const res = await boxRequest(endpoint, {
    signal,
    headers: {
      Authorization: "Bearer " + accessToken,
      "Content-Type": "application/json",
    },
  });
  step?.(chrome.i18n.getMessage("readApi"));
  try {
    return await res.json();
  } catch {
    throw new OperationError(chrome.i18n.getMessage("invalidResponse"));
  }
}

/**
 * ファイルのコンテンツの一部分を取得
 *
 * @param {string} accessToken - アクセストークン
 * @param {string} url - 取得対象のファイルのURL
 * @param {string} versionId - ファイルのバージョンID
 * @param {string} start - ファイルの範囲指定の開始位置。空文字列の場合はファイルの先頭からと見なされる。
 * @param {string} length - ファイルの範囲指定の長さ。空文字列の場合はファイルの終了までと見なされる。
 * @returns {Promise<Uint8Array>} - ファイルの指定された範囲のデータを表すUint8Array
 * @throws {Error} - ファイルの取得に失敗した場合に投げられるエラー
 */
async function getContent(accessToken, url, versionId, start, length) {
  // startが空文字列の場合はファイルの先頭から範囲指定したと見ます。
  // lengthが空文字列の場合はファイルの終了まで範囲指定したとみなす。
  // またrangeヘッダの開始値は省略不可のため0を指定する
  // (ちなみにrangaの範囲指定が `-` から始まった場合はRFC7233では末尾からの長さ指定とみなされるが、
  // Boxの場合はドキュメントに記載はないが400エラーとなるようだ)。
  // 一方、終了値は省略することで末尾までの指定とみなされる。
  const startStr = start === "" ? "0" : start;
  const endStr =
    length === "" ? "" : String(Number(startStr) + Number(length) - 1);

  const endpoint = getContentApiEndpoint(url) + "?version=" + versionId;
  const res = await boxRequest(endpoint, {
    headers: {
      Authorization: "Bearer " + accessToken,
      "Content-Type": "application/json",
      range: `bytes=${startStr}-${endStr}`,
    },
  });

  const dataBytes = new Uint8Array(await res.arrayBuffer());
  return dataBytes;
}

async function getVersions(accessToken, url) {
  const endpoint = getVersionsApiEndpoint(url);
  const res = await boxRequest(endpoint, {
    headers: {
      Authorization: "Bearer " + accessToken,
      "Content-Type": "application/json",
    },
  });

  return await res.json();
}

async function resolveVariable(name, taburl, context) {
  if (!taburl) [, taburl] = await getCurrentTabInfo();

  if (name === "url") {
    return taburl;
  } else if (name == "url_simple") {
    const urlobj = new URL(taburl);
    return urlobj.origin + urlobj.pathname;
  }

  context ??= createOutputContext(taburl, undefined, name === "version");
  if (name === "file_name" || metadataKeys.includes(name)) {
    const [kind, id] = getURLTypeAndIdentifier(taburl);
    const type = kind === "notes" ? "file" : kind;
    if (name === "file_id") return id ?? "";
    if (name === "item_type") return type;
    return itemVariables(await context.info(), type, id)[name];
  }
  if (!Object.hasOwn(DRIVE_DEFAULTS, name) && name !== "boxdrive_win_file_url")
    return "";

  const roots = await context.roots();
  if (
    ["boxdrive_win_absolute", "boxdrive_win_file_url"].includes(name) &&
    !driveRoot(name, roots)
  ) {
    roots.boxdrive_win_absolute = await context.detectRoot();
  }
  if (!driveRoot(name, roots)) {
    context.reportMissingRoot();
    throw new OperationError(chrome.i18n.getMessage("missingRoot"));
  }
  const info = await context.info();
  const parts = info.path_collection.entries
    .slice(1)
    .map((entry) => entry.name);
  // Box のルート自身の表示名はパスに含めない。
  if (info.id !== "0") parts.push(info.name);
  return drivePath(name, roots, parts);
}

async function replaceAsync(str, regex, asyncFn) {
  const promises = [];
  str.replace(regex, (match, ...args) => {
    const promise = asyncFn(match, ...args);
    promises.push(promise);
  });
  const data = await Promise.all(promises);
  return str.replace(regex, () => data.shift());
}

// プレーンテキストと HTML の両方で、同じ操作中の読み込み結果を共有する。
function createOutputContext(taburl, step, version) {
  let info, roots, detected;
  return {
    info() {
      return (info ??= getInfo(taburl, step, version).then((data) => {
        step?.(chrome.i18n.getMessage("processPath"));
        return data;
      }));
    },
    detectRoot() {
      if (!detected) step?.(chrome.i18n.getMessage("checkingHelper"));
      return (detected ??= probeHelper().then((result) => result.root || ""));
    },
    reportMissingRoot() {
      step?.(chrome.i18n.getMessage("checkRoot"));
    },
    roots() {
      if (!roots && !info) step?.(chrome.i18n.getMessage("loadRoots"));
      return (roots ??= chrome.storage.local
        .get("driveRoots")
        .then((data) => data.driveRoots ?? {}));
    },
  };
}

async function constructOutput(format, search, replace, step, taburl, context) {
  if (!taburl) [, taburl] = await getCurrentTabInfo();
  context ??= createOutputContext(taburl, step, format.includes("${version}"));
  let output;

  // エスケープシーケンスの置換
  output = format
    .replace(/\\n/g, "\n")
    .replace(/\\t/g, "\t")
    .replace(/\\\\/g, "\\");

  // 組み込み変数 ${xxx} を置換する。ただし $${xxx} の場合は置換しない。
  output = await replaceAsync(output, VARIABLE_PATTERN, async (_match, p1) => {
    const ret = await resolveVariable(p1, taburl, context);
    return ret;
  });

  step?.(chrome.i18n.getMessage("formatOutput"));
  // $$は$に置換
  output = output.replace(/\$\$/g, "$");

  // ユーザ指定の置換処理
  if (search) {
    output = output.replace(new RegExp(search), replace);
  }

  return output;
}

/**
 * chrome.storage.syncに格納されたルールに従ってパスを変換する。
 *
 * @param {string} path - 変換するパス
 * @returns {Promise<string>} - 変換後のパスを解決するPromise
 */
async function convertPath(path) {
  const options = await chrome.storage.sync.get();
  const pathConversionRules = options.pathConversionRules;
  if (pathConversionRules && pathConversionRules.length > 0) {
    for (let i = 0; i < pathConversionRules.length; i++) {
      const search = pathConversionRules[i].search;
      const replace = pathConversionRules[i].replace;

      if (search && replace) {
        const regex = new RegExp(search, "g");
        path = path.replace(regex, replace);
      }
    }
  }
  return path;
}

async function prepareCopy(setting, url, step, providedContext) {
  const { output, search, replace } = setting;
  const htmlOutput = setting.sheet ? "" : setting.htmlOutput;
  const reason = unavailableReason(url, output, htmlOutput);
  if (reason) throw new OperationError(reason);
  const context =
    providedContext ??
    createOutputContext(
      url,
      step,
      output.includes("${version}") || htmlOutput?.includes("${version}"),
    );
  async function resolveValues(format) {
    const values = Object.create(null);
    for (const [, key] of format.matchAll(VARIABLE_PATTERN)) {
      if (!Object.hasOwn(values, key))
        values[key] = await resolveVariable(key, url, context);
    }
    return values;
  }
  if (setting.sheet) {
    const sheet = sheetRow(setting, await resolveValues(output));
    return { message: sheetText(sheet), rich: { sheet } };
  }
  const message = await constructOutput(
    output,
    search,
    replace,
    step,
    url,
    context,
  );
  let rich;
  if (htmlOutput?.trim()) {
    step?.(chrome.i18n.getMessage("expandHtml"));
    const values = await resolveValues(htmlOutput);
    rich = { format: htmlOutput, values, search, replace };
  }
  return { message, rich };
}

// Resolve in order, with one metadata request at a time. Only a complete
// result is sent back to the originating document for a single clipboard write.
async function prepareBatch({ urls, index }, page, send, connected) {
  const { copySettings = [], rowActions = {} } = await chrome.storage.sync.get([
    "copySettings",
    "rowActions",
  ]);
  if (
    rowActions.mode === "off" ||
    rowActions.copy === false ||
    !Number.isInteger(index) ||
    !copySettings[index] ||
    copySettings[index].hidden ||
    !Array.isArray(urls) ||
    urls.length < 2 ||
    !urls.every(
      (url) =>
        typeof url === "string" &&
        url.startsWith(page.origin + "/") &&
        /^\/(file|folder)\/\d+$/.test(url.slice(page.origin.length)),
    )
  )
    throw new OperationError(chrome.i18n.getMessage("unsupported"));
  const items = [];
  for (const url of urls) {
    if (!connected()) return;
    items.push(await prepareCopy(copySettings[index], url));
    send({ completed: items.length });
  }
  send({ items });
}

async function writeTabClipboard(tabId, message, rich, step) {
  step(chrome.i18n.getMessage("copying"));
  const result = await chrome.tabs
    .sendMessage(
      tabId,
      { method: "copyToClipboard", message, rich },
      { frameId: 0 },
    )
    .catch(() => {
      throw new OperationError(chrome.i18n.getMessage("tabError"));
    });
  if (result?.invalidHtml)
    throw new OperationError(chrome.i18n.getMessage("htmlError"));
  if (!result?.ok)
    throw new OperationError(chrome.i18n.getMessage("copyError"));
}

async function runPopupAction({ method, index, text }, step, linkTarget) {
  if (method === "copyWebFromText") return openWebPath(text, step, true);
  if (method === "openWebFromText") return openWebPath(text, step);
  let path;
  if (method === "openFolderFromText" || method === "openFileFromText") {
    step(chrome.i18n.getMessage("convertPath"));
    path = await convertPath(text);
    method = method.replace("FromText", "");
  } else {
    step(chrome.i18n.getMessage("getTab"));
    const [tabId, url, reader] = linkTarget
      ? [linkTarget.tabId, linkTarget.url]
      : await getCurrentTabInfo();
    if (method === "versionList" && getURLTypeAndIdentifier(url)[0] === "file")
      return versionList(url, step);
    if (method === "folderList") return openFolderList(url);
    if (method === "noteConvert") return openNoteConversion(url);
    if (method === "sendCopyRequest") {
      step(chrome.i18n.getMessage("loadCopy"));
      const { copySettings } = await chrome.storage.sync.get("copySettings");
      if (linkTarget) {
        const direct = index === "quick";
        if (index === "default" || direct)
          index = defaultCopyIndex(copySettings);
        if (
          !copySettings[index] ||
          (!direct && !showInMenu(copySettings[index]))
        )
          throw new OperationError(chrome.i18n.getMessage("unsupported"));
      }
      const { message, rich } = await prepareCopy(
        copySettings[index],
        url,
        step,
      );
      if (reader) return { message, rich };
      await writeTabClipboard(tabId, message, rich, step);
      return;
    }
    if (method !== "openFile" && method !== "openFolder") {
      throw new OperationError(chrome.i18n.getMessage("unsupported"));
    }
    const reason = unavailableReason(url);
    if (reason) throw new OperationError(reason);
    const context = createOutputContext(url, step);
    await context.info();
    const roots = await context.roots();
    // 共有用のコピーには端末の絶対パスを混ぜない。開くときだけ自動検出する。
    if (!roots.boxdrive_win) {
      roots.boxdrive_win =
        roots.boxdrive_win_absolute || (await context.detectRoot());
    }
    path = await resolveVariable("boxdrive_win", url, context);
  }

  step(
    method === "openFile"
      ? chrome.i18n.getMessage("openFileStep")
      : chrome.i18n.getMessage("openFolderStep"),
  );
  const result = await chrome.runtime
    .sendNativeMessage("jp.toke.boxutils_helper", { method, path })
    .catch(() => {
      throw new OperationError(chrome.i18n.getMessage("helperError"));
    });
  if (
    !result ||
    result.error ||
    (result.status === "error" &&
      !result.message?.startsWith("Error in starting Explorer.")) ||
    result?.success === false ||
    result?.ok === false
  ) {
    throw new OperationError(chrome.i18n.getMessage("openFailed"));
  }
}

// 操作ごとに専用のポートを使い、別のタブやバックグラウンドの通信と分離する。
chrome.runtime.onConnect.addListener((port) => {
  if (port.name === "reader" || port.name === "readerVersion")
    return connectReader(port);
  if (port.name === "markdown" || port.name === "markdownCheck")
    return connectMarkdown(port);
  if (port.name === "folderTree") return connectFolderTree(port);
  if (port.name === "noteConvert") return connectNoteConversion(port);
  if (port.name === "folderList") return connectFolderList(port);
  const batch = port.name === "batchCopy";
  if (batch) {
    if (
      port.sender.frameId !== 0 ||
      !boxPage(port.sender.url) ||
      !new URL(port.sender.url).pathname.startsWith("/folder/")
    )
      return;
  } else if (
    port.name !== "popup" ||
    port.sender.url !== chrome.runtime.getURL("src/popup.html")
  )
    return;
  let connected = true;
  port.onDisconnect.addListener(() => {
    connected = false;
  });
  const send = (data) => {
    if (!connected) return;
    try {
      port.postMessage(data);
    } catch {
      // 認証画面などへのフォーカス移動でポップアップが閉じても操作は続ける。
      connected = false;
    }
  };
  async function start(request) {
    port.onMessage.removeListener(start);
    const step = (label, previousError) => send({ label, previousError });
    try {
      if (batch)
        return await prepareBatch(
          request,
          new URL(port.sender.url),
          send,
          () => connected,
        );
      const clipboard = await runPopupAction(request, step);
      send({ done: true, clipboard: clipboard?.message != null ? clipboard : undefined });
    } catch (error) {
      send({
        error:
          error instanceof OperationError
            ? error.message
            : error instanceof SyntaxError
            ? chrome.i18n.getMessage("syntaxError")
            : chrome.i18n.getMessage("operationError"),
        status: error instanceof OperationError ? error.status : undefined,
      });
    }
  }
  port.onMessage.addListener(start);
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  // addListenerで登録するイベントリスナ自体をasyncにしてしまうと
  // returnがPromiseになってしまい、
  // return trueができず非同期処理を待たなくなることに注意
  (async () => {
    if (message.method === "rowActionSettings") {
      if (_sender.frameId !== 0 || !boxPage(_sender.url)) {
        sendResponse(null);
        return;
      }
      const { rowActions = {}, copySettings = [] } =
        await chrome.storage.sync.get(["rowActions", "copySettings"]);
      const index = defaultCopyIndex(copySettings);
      const formats = copySettings
        .map((item, i) => ({
          index: i,
          sheet: item.sheet === true,
          name:
            item.name?.trim() ||
            chrome.i18n.getMessage("copySetting", String(i + 1)),
        }))
        .filter((item) => copySettings[item.index].hidden !== true);
      sendResponse({
        sourceId: (await chrome.storage.session.get("diffSource")).diffSource
          ?.id,
        mode: rowActions.mode ?? "hover",
        open: rowActions.open !== false,
        copy: rowActions.copy !== false,
        more: rowActions.more !== false,
        breadcrumbs: rowActions.breadcrumbs !== false,
        formats,
        defaultIndex: index,
        defaultName: formats.find((item) => item.index === index)?.name ?? null,
      });
    } else if (
      message.method === "boxRowMenu" ||
      message.method === "boxRowAction"
    ) {
      if (
        _sender.frameId !== 0 ||
        !boxPage(_sender.url) ||
        !boxPage(message.linkUrl) ||
        !_sender.tab ||
        new URL(_sender.url).origin !== new URL(message.linkUrl).origin ||
        !["file", "folder", "notes"].includes(
          getURLTypeAndIdentifier(message.linkUrl)[0],
        )
      ) {
        sendResponse(null);
        return;
      }
      if (message.method === "boxRowMenu") {
        const { copySettings = [] } = await chrome.storage.sync.get(
          "copySettings",
        );
        const [kind] = getURLTypeAndIdentifier(message.linkUrl);
        const folder = kind === "folder";
        const { diffSource, markdownBase } = await chrome.storage.session.get([
          "diffSource",
          "markdownBase",
        ]);
        sendResponse(
          menuActions(copySettings, diffSource, markdownBase).filter((item) =>
            ["mdRead", "mdBase", "mdImage"].includes(item.id)
              ? kind === "file"
              : item.id.startsWith("diff")
              ? kind === "file" && (item.id === "diffMark" || !!diffSource)
              : folder
              ? item.id !== "openFile"
              : item.id !== "folderList",
          ),
        );
      } else {
        await onBoxLink(message, _sender.tab);
        sendResponse(true);
      }
    } else if (
      message.method === "compareCurrent" &&
      _sender.url === chrome.runtime.getURL("src/popup.html")
    ) {
      try {
        const [, url] = await getCurrentTabInfo();
        if (url !== message.url)
          throw new OperationError(chrome.i18n.getMessage("diffPageChanged"));
        await diffMenu("diffCompare", url);
        sendResponse({ ok: true });
      } catch (e) {
        sendResponse({
          error:
            e instanceof OperationError
              ? e.message
              : chrome.i18n.getMessage("diffFailed"),
        });
      }
    } else if (message.method === "setup") {
      if (_sender.url !== chrome.runtime.getURL("src/options.html")) {
        sendResponse({ ok: false });
        return;
      }
      try {
        sendResponse({ ok: true, ...(await setupRequest(message)) });
      } catch (error) {
        sendResponse({
          ok: false,
          error:
            error instanceof OperationError
              ? error.message
              : chrome.i18n.getMessage("operationError"),
          status: error instanceof OperationError ? error.status : undefined,
        });
      }
    } else if (message.method === "readerCopy") {
      const url = readerSource(_sender.url);
      if (!url || _sender.frameId !== 0) return sendResponse(null);
      try {
        const { copySettings = [] } = await chrome.storage.sync.get("copySettings");
        const setting = copySettings[message.index];
        if (!Number.isInteger(message.index) || !setting || setting.hidden)
          return sendResponse(null);
        sendResponse({ item: await prepareCopy(setting, url) });
      } catch (error) {
        sendResponse({
          error: error instanceof OperationError
            ? error.message
            : chrome.i18n.getMessage("copyError"),
        });
      }
    } else if (message.method === "getPopupState") {
      sendResponse(await getPopupState(readerSource(_sender.url)).catch(() => null));
    } else if (message["method"] === "getInfo") {
      const info = await getInfo(message["url"]).catch(() => null);
      sendResponse({
        body: info
          ? {
              content_modified_at: info.content_modified_at ?? info.modified_at,
              modified_by: { name: info.modified_by?.name },
            }
          : null,
      });
    } else if (message["method"] === "getBadge") {
      const body = await getCachedBadge(message.url, message.versionNo).catch(
        () => ({}),
      );
      sendResponse({ body });
    } else if (message["method"] === "showDiff") {
      try {
        const page = diffPage(_sender, "file");
        const args = message.args;
        if (
          !Array.isArray(args) ||
          args.length !== 2 ||
          !args.every((arg) => arg?.url === page.origin + page.pathname)
        )
          throw new OperationError(chrome.i18n.getMessage("diffPageChanged"));
        const versions = args.map((arg) => arg.versionNo);
        if (
          !versions.every(
            (v) => typeof v === "string" && /^V[1-9][0-9]*$/.test(v),
          ) ||
          versions[0] === versions[1]
        )
          throw new OperationError(
            chrome.i18n.getMessage("diffInvalidVersions"),
          );
        await launchDiff([page.href, page.href], versions);
        sendResponse({ ok: true });
      } catch (error) {
        sendResponse({
          ok: false,
          error:
            error instanceof OperationError
              ? error.message
              : chrome.i18n.getMessage("diffFailed"),
        });
      }
    } else if (message.method === "compareFiles") {
      try {
        const page = diffPage(_sender, "folder");
        if (
          !Array.isArray(message.urls) ||
          message.urls.length !== 2 ||
          !message.urls.every((url) => new URL(url).origin === page.origin)
        )
          throw new Error();
        await launchDiff(message.urls);
        sendResponse({ ok: true });
      } catch (error) {
        sendResponse({
          ok: false,
          error: error instanceof OperationError ? error.message : null,
        });
      }
    } else if (message["method"] === "openOptionPage") {
      chrome.runtime.openOptionsPage();
      sendResponse({});
    }
  })();

  return true;
});

/**
 * バッジ情報をローカルストレージにキャッシュ
 *
 * @param {Object} badgeInfo - キャッシュするバッジ情報。
 */
async function cacheBadgeInfo(badgeInfo) {
  const url = badgeInfo.url;
  const versionNo = badgeInfo.versionNo;

  // 現在のキャッシュを取得
  const result = await chrome.storage.local.get("cache");
  const cache = result["cache"] ?? {};

  if (!cache.badgeInfo) {
    cache.badgeInfo = {};
  }

  if (!cache.badgeInfo[url]) {
    cache.badgeInfo[url] = {};
  }

  cache.badgeInfo[url][versionNo] = badgeInfo;

  // 古いバージョン番号のデータが存在する場合は削除
  Object.keys(cache.badgeInfo[url]).forEach((existingVersion) => {
    if (existingVersion !== versionNo) {
      delete cache.badgeInfo[url][existingVersion];
    }
  });

  // キャッシュを更新
  await chrome.storage.local.set({
    cache: cache,
  });
}

/**
 * 指定されたURLとバージョン番号に基づいて、バッジ情報をキャッシュから検索
 *
 * @param {string} url - 検索対象のURL。
 * @param {string} versionNo - 検索対象のバージョン番号。"V1" や "V2" という形式で表される。
 * @returns {Object} - バッジ情報。見つからない場合は空のオブジェクト。
 */
async function searchBadgeInfo(url, versionNo) {
  // 現在のキャッシュを取得
  const result = await chrome.storage.local.get("cache");

  if (!result || !result["cache"] || !result["cache"]["badgeInfo"]) {
    return {};
  }

  const bi = result["cache"]["badgeInfo"];

  if (bi[url] && bi[url][versionNo]) {
    return bi[url][versionNo];
  } else {
    return {};
  }
}

// Cache misses also depend on the rules and their order. Invalidate them
// for edits, imports and changes arriving from another Chrome profile.
let badgeRevision = 0;
const pendingBadges = new Map();
function invalidateBadges() {
  badgeRevision++;
  pendingBadges.clear();
  return navigator.locks.request("badgeCache", () =>
    chrome.storage.local.remove("cache"),
  );
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "sync" && changes.badgeSettings) void invalidateBadges();
});

async function loadBadge(url, versionNo, revision) {
  const cached = await navigator.locks.request("badgeCache", () =>
    searchBadgeInfo(url, versionNo),
  );
  if (Object.keys(cached).length) return cached;
  if (revision !== badgeRevision) return {};
  const value = await getBadge(url, versionNo);
  // Serialize read-modify-write so concurrent rows don't overwrite each other.
  await navigator.locks.request("badgeCache", async () => {
    if (revision === badgeRevision) await cacheBadgeInfo(value);
  });
  return value;
}

async function getCachedBadge(url, versionNo) {
  const key = JSON.stringify([url, versionNo]);
  const revision = badgeRevision;
  const job = pendingBadges.get(key) ?? loadBadge(url, versionNo, revision);
  pendingBadges.set(key, job);
  try {
    const value = await job;
    return revision === badgeRevision ? value : {};
  } finally {
    if (pendingBadges.get(key) === job) pendingBadges.delete(key);
  }
}

// Awaiting getContexts in a command handler loses the user gesture required
// by sidePanel.open(). Restore state on worker startup and track each window.
const outlineWindows = new Set();
if (chrome.sidePanel?.onClosed) {
  let changed = new Set();
  chrome.sidePanel.onOpened.addListener(({ windowId }) => {
    changed?.add(windowId);
    outlineWindows.add(windowId);
  });
  chrome.sidePanel.onClosed.addListener(({ windowId }) => {
    changed?.add(windowId);
    outlineWindows.delete(windowId);
  });
  chrome.runtime.getContexts({ contextTypes: ["SIDE_PANEL"] }).then((panels) => {
    for (const { windowId } of panels)
      if (!changed.has(windowId)) outlineWindows.add(windowId);
    changed = null;
  });
}

// Deliver only to an open popup. Never queue an action for the next toolbar click.
async function runShortcut(command, tab) {
  if (!tab?.id) return;
  if (command === "toggle-preview-controls") {
    if (!boxPage(tab.url)) return;
    // A preview may be in a Box frame. Only frames with controls respond.
    await chrome.tabs.sendMessage(tab.id, { method: "togglePreviewControls" }).catch(() => {});
    return;
  }
  if (command === "toggle-outline") {
    if (!chrome.sidePanel?.open) return;
    const windowId = tab.windowId;
    if (outlineWindows.has(windowId)) return chrome.sidePanel.close({ windowId });
    return chrome.sidePanel.open({ windowId });
  }
  if (!chrome.action.openPopup) return;
  await chrome.action.openPopup({ windowId: tab.windowId });
  await chrome.runtime.sendMessage({
    method: "popupShortcut",
    command,
    tabId: tab.id,
  });
}

chrome.commands.onCommand.addListener((command, tab) => {
  runShortcut(command, tab).catch(() => {
    // Chrome can refuse to open a popup while another surface has focus.
    console.warn("BoxUtils shortcut could not open or close the requested view.");
  });
});

"use strict";

// One pending operation per rendered item, even if Box updates other rows.
const rowRequests = new Map();
async function rowRequest(method, url, versionNo) {
  const key = JSON.stringify([method, url, versionNo]);
  if (rowRequests.has(key)) return rowRequests.get(key);
  const job = chrome.runtime
    .sendMessage({ method, url, versionNo })
    .then((reply) => reply?.body)
    .catch(() => null);
  rowRequests.set(key, job);
  try {
    return await job;
  } finally {
    rowRequests.delete(key);
  }
}

/**
 * ファイルリストのアイコンにバッジを追加
 *
 * @param {HTMLElement} row - 対象のHTML要素。ファイルリスト中の特定の1行を示す。
 * @param {string} sign - 追加するテキスト。半角文字2文字以内を想定。
 * @param {string} foregroundColor - テキストの色。
 * @param {string} backgroundColor - テキストの背景色。
 */
function addBadgeToSVG(row, sign, foregroundColor, backgroundColor) {
  // file-list-iconクラスを持つ要素を検索
  const fileIcon = row.querySelector(".file-list-icon");

  if (fileIcon) {
    // file-list-iconの直下にあるsvg要素を検索
    const svgElement = fileIcon.querySelector("svg");

    if (svgElement && !svgElement.dataset.badgeAdded) {
      // 新しいrect要素を作成
      const rectElement = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "rect",
      );
      rectElement.setAttribute("x", "16");
      rectElement.setAttribute("y", "16");
      rectElement.setAttribute("width", "16");
      rectElement.setAttribute("height", "16");
      rectElement.setAttribute("fill", backgroundColor);
      rectElement.setAttribute("fill-opacity", "0.8");
      rectElement.setAttribute("rx", "4");
      rectElement.setAttribute("ry", "4");

      // 新しいtext要素を作成
      const textElement = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "text",
      );
      textElement.setAttribute("x", "24");
      textElement.setAttribute("y", "24");
      textElement.setAttribute("font-size", "12");
      textElement.setAttribute("fill", foregroundColor);
      textElement.setAttribute("fill-opacity", "0.8");
      textElement.setAttribute("text-anchor", "middle");
      textElement.setAttribute("alignment-baseline", "middle");
      textElement.textContent = sign;

      // rectとtextをsvgに追加
      svgElement.appendChild(rectElement);
      svgElement.appendChild(textElement);

      // フラグをセットして重複追加を防ぐ
      svgElement.dataset.badgeAdded = true;
    }
  }
}

/**
 * 指定された要素からファイルバージョン番号を取得
 *
 * @param {Element} element - バージョン情報を検索する要素。
 * @returns {string | undefined} V1、V2 など。判定できない場合は未定義。
 */
function getFileVersionNo(element) {
  const badge = element.querySelector(".version-history-badge");
  if (badge) {
    const label = badge.querySelector("span")?.textContent;
    return label?.startsWith("V") ? label : undefined;
  }
  // バージョン表示は遅れて描画されるため、名前変更ボタンが出るまで V1 と判定しない。
  return element.querySelector(".rename-btn") ? "V1" : undefined;
}

let dismissFeedback;
function showLinkFeedback({ message, error, started }) {
  dismissFeedback?.();
  const notice = document.createElement("div");
  notice.setAttribute("role", error ? "alert" : "status");
  notice.textContent = "BoxUtils · " + message;
  Object.assign(notice.style, {
    position: "fixed",
    bottom: "24px",
    left: "50%",
    transform: "translateX(-50%)",
    zIndex: "2147483647",
    padding: "10px 16px",
    borderRadius: "8px",
    background: error ? "#962540" : "#193858",
    color: "white",
    font: "14px/1.5 system-ui",
    pointerEvents: "none",
    maxWidth: "80vw",
    boxShadow: "0 4px 16px #0003",
  });
  let ticker;
  if (started) {
    const clock = document.createElement("span");
    clock.setAttribute("aria-hidden", "true");
    const text = document.createTextNode("");
    clock.append(text);
    notice.append(clock);
    const tick = () => {
      const seconds = (Math.max(0, Date.now() - started) / 1000).toFixed(1);
      text.data = " · " + chrome.i18n.getMessage("seconds", seconds);
    };
    tick();
    ticker = setInterval(tick, 100);
  }
  document.body.append(notice);
  const dismiss = () => {
    clearInterval(ticker);
    clearTimeout(timeout);
    notice.remove();
    dismissFeedback = null;
  };
  const timeout = setTimeout(dismiss, started ? 120000 : error ? 6000 : 2500);
  dismissFeedback = dismiss;
}

// Keep Box in charge of its hover timer and fullscreen layout. The sheet
// survives control re-renders and can be removed without restoring inline CSS.
let previewSheet;
let previewPath;
function restorePreviewControls() {
  if (!previewSheet) return;
  const index = document.adoptedStyleSheets.indexOf(previewSheet);
  if (index >= 0) document.adoptedStyleSheets.splice(index, 1);
  previewSheet = null;
  window.navigation?.removeEventListener("currententrychange", previewRoute);
  window.removeEventListener("pagehide", restorePreviewControls);
}
function previewRoute() {
  if (location.pathname !== previewPath) restorePreviewControls();
}
function togglePreviewControls() {
  if (previewSheet) return restorePreviewControls();
  previewPath = location.pathname;
  previewSheet = new CSSStyleSheet();
  previewSheet.replaceSync(".bp-ControlsLayer { visibility: hidden !important; }");
  document.adoptedStyleSheets.push(previewSheet);
  window.navigation?.addEventListener("currententrychange", previewRoute);
  window.addEventListener("pagehide", restorePreviewControls);
}

// Only relay an editor image for this note to its own top-level Box page.
// Never put this temporary URL in the DOM, diagnostic report or storage.
function noteParentImage(src, origin, noteId, child) {
  try {
    const url = new URL(src);
    const parts = url.pathname.split("/");
    return url.protocol === "https:" && url.origin === origin &&
      !url.username && !url.password &&
      parts.length === 11 && parts[3] === "files" &&
      parts[4] === noteId && parts[5] === "notes" &&
      decodeURIComponent(parts[6]) === child &&
      parts[7] === "representations" && parts[9] === "content" &&
      parts.slice(1).every(part => part && !/%2f|%5c/i.test(part));
  } catch {
    return false;
  }
}

// Box may serve downloaded images as generic binary data. Never render
// response text or pass an arbitrary server-provided MIME type to a decoder.
function noteRasterType(bytes) {
  const starts = (...expected) => expected.every((v, i) => bytes[i] === v);
  if (starts(137, 80, 78, 71, 13, 10, 26, 10)) return "image/png";
  if (starts(255, 216, 255)) return "image/jpeg";
  const tag = String.fromCharCode(...bytes);
  if (/^GIF8[79]a/.test(tag)) return "image/gif";
  if (tag.startsWith("RIFF") && tag.slice(8, 12) === "WEBP") return "image/webp";
  return "";
}

async function noteFetchPNG(src, signal, img = null) {
  const url = new URL(src);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    !/(^|\.)(box\.com|boxcloud\.com|boxcdn\.net)$/.test(url.hostname)
  )
    return { error: "noteImageBlocked", delivery: "unsupported-origin" };
  let stage = "fetch";
  try {
    const response = await fetch(src, {
      mode: img ? "cors" : "same-origin",
      credentials: img ? "omit" : "same-origin",
      redirect: "error",
      referrerPolicy: "no-referrer",
      cache: "no-store",
      signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
    });
    if (!response.ok)
      return { error: "noteCorsFailed", delivery: "HTTP " + response.status };
    const mime = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    if (!response.body)
      return { error: "noteImageResponse", delivery: "empty" };
    if (mime && /^(text\/|application\/(json|xml|[^;]+\+(json|xml))$|image\/svg)/.test(mime)) {
      await response.body.cancel().catch(() => {});
      return {
        error: "noteImageResponse",
        delivery: mime === "text/html" ? "html" : mime.includes("json") ? "json" : "text-or-markup",
      };
    }
    const reader = response.body.getReader();
    let size = 0;
    const chunks = [];
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > 12000000) return { error: "noteImageLarge" };
        chunks.push(value);
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
    if (img && src !== (img.currentSrc || img.src))
      return { error: "noteImageMissing" };
    const data = new Blob(chunks);
    const type = noteRasterType(new Uint8Array(await data.slice(0, 12).arrayBuffer()));
    if (!type) {
      const category = !size ? "empty" : !mime ? "no-type" :
        mime === "application/octet-stream" ? "binary" :
        mime.startsWith("image/") ? "image" : "other";
      return { error: "noteImageResponse", delivery: "unsupported-" + category };
    }
    stage = "decode";
    const bitmap = await createImageBitmap(data.slice(0, size, type));
    try {
      return {
        ...noteCanvasPNG(bitmap, bitmap.width, bitmap.height),
        delivery: img ? "cors-ok" : "parent-ok",
      };
    } finally {
      bitmap.close();
    }
  } catch {
    return { error: "noteCorsFailed", delivery: stage + "-failed" };
  }
}

function noteImageMatches(raw, id) {
  try {
    const url = new URL(raw);
    return (
      url.pathname.split("/").some((p) => decodeURIComponent(p) === id) ||
      [...url.searchParams.values()].includes(id)
    );
  } catch {
    return false;
  }
}

// Use only origin-clean pixels already loaded by the editor. Do not retry
// through the service worker when canvas access is denied.
function displayedNoteImage(id, retry, signal, source, noteId) {
  const matches = Array.from(document.images).filter((img) =>
    noteImageMatches(img.currentSrc || img.src, id),
  );
  if (matches.length !== 1) return { error: "noteImageMissing" };
  const [img] = matches;
  const { naturalWidth: w, naturalHeight: h } = img;
  if (!img.complete || !w || !h) return { error: "noteImageMissing" };
  const result = noteCanvasPNG(img, w, h);
  if (!retry || result.error !== "noteImageBlocked") return result;
  const src = img.currentSrc || img.src;
  if (noteParentImage(src, source.origin, noteId, id)) return { parentSrc: src };
  return noteFetchPNG(src, signal, img);
}
function noteCanvasPNG(img, w, h) {
  if (w * h > 12000000 || w > 8192 || h > 8192)
    return { error: "noteImageLarge" };
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  try {
    canvas.getContext("2d").drawImage(img, 0, 0, w, h);
    const png = canvas.toDataURL("image/png");
    if (!png.startsWith("data:image/png;base64,") || png.length > 16000000)
      return { error: "noteImageLarge" };
    return { png: png.slice(22) };
  } catch (error) {
    return {
      error:
        error.name === "SecurityError" ? "noteImageBlocked" : "noteImageDecode",
    };
  } finally {
    canvas.width = 0;
  }
}

// A tab port can receive one response per matching Box frame.
chrome.runtime.onConnect.addListener((port) => {
  if (
    port.name !== "noteImageExport" ||
    !port.sender.url?.startsWith(chrome.runtime.getURL("src/note.html?"))
  )
    return;
  const source = new URL(new URL(port.sender.url).searchParams.get("source"));
  const match = source.pathname.match(/^\/(?:file|notes)\/(\d+)$/);
  if (!match) return;
  const frameKey = crypto.randomUUID();
  let checked;
  const controller = new AbortController();
  port.onDisconnect.addListener(() => controller.abort());
  port.onMessage.addListener(async ({ ids, frame, index, retry, parentSrc }) => {
    if (window === top) {
      if (
        location.origin !== source.origin ||
        location.pathname.replace(/\/$/, "") !== "/notes/" + match[1]
      )
        return;
    } else {
      const ancestors = location.ancestorOrigins;
      if (ancestors[ancestors.length - 1] !== source.origin) return;
    }
    if (
      frame === frameKey &&
      checked &&
      Number.isInteger(index) &&
      checked[index]
    ) {
      let result;
      if (parentSrc) {
        if (window !== top || !retry ||
          !noteParentImage(parentSrc, location.origin, match[1], checked[index])) return;
        result = await noteFetchPNG(parentSrc, controller.signal);
      } else {
        result = await displayedNoteImage(checked[index], retry === true,
          controller.signal, source, match[1]);
      }
      if (!controller.signal.aborted) port.postMessage({ index, ...result });
      return;
    }
    if (!Array.isArray(ids) || ids.length > 25) return;
    checked = ids;
    const sources = Array.from(document.images, img => img.currentSrc || img.src);
    port.postMessage({
      frameKey,
      top: window === top,
      counts: ids.map(id => sources.filter(src => noteImageMatches(src, id)).length),
    });
  });
});
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.method === "previewControls" || request.method === "togglePreviewControls") {
    if (!previewSheet && !document.querySelector(".bp-ControlsLayer")) return;
    if (request.method === "togglePreviewControls") togglePreviewControls();
    sendResponse({ hidden: Boolean(previewSheet) });
    return;
  }
  if (request.method === "linkFeedback") {
    showLinkFeedback(request);
    sendResponse({ ok: true });
    return;
  }
  if (request.method === "copyToClipboard") {
    let html;
    if (request.rich) {
      try {
        html = request.rich.sheet
          ? renderSheet([request.rich.sheet]).outerHTML
          : renderRichText(request.rich).innerHTML;
      } catch {
        sendResponse({ invalidHtml: true });
        return;
      }
    }
    try {
      sendResponse({ ok: copyText(request.message, html) });
    } catch {
      sendResponse({ ok: false });
    }
  }
});

const weekday = new Intl.DateTimeFormat(chrome.i18n.getMessage("language"), {
  weekday: "short",
});

function formatDate(dateString) {
  const date = new Date(dateString);

  const year = date.getFullYear();
  const month = ("00" + (date.getMonth() + 1)).slice(-2);
  const day = ("00" + date.getDate()).slice(-2);

  const dayOfWeek = weekday.format(date);

  const hour = ("00" + date.getHours()).slice(-2);
  const minute = ("00" + date.getMinutes()).slice(-2);
  const second = ("00" + date.getSeconds()).slice(-2);

  return `${year}/${month}/${day} (${dayOfWeek}) ${hour}:${minute}:${second}`;
}

function modifyPage() {
  if (location.pathname.startsWith("/folder/")) {
    modifyFolderView();
  }

  if (location.pathname.startsWith("/file/")) {
    modifyFileView();
  }
}

async function modifyFolderView() {
  // 列書換は時刻詳細表示機能かバッチ追加機能が有効なときのみ処理する
  const options = await chrome.storage.sync.get([
    "detailedDateTime",
    "badgeSettings",
  ]);
  const detailedDateTimeEnabled = options.detailedDateTime;
  const badgeEnabled = Object.keys(options.badgeSettings ?? {}).length > 0;
  if (!detailedDateTimeEnabled && !badgeEnabled) {
    return;
  }

  const rows = document.querySelectorAll(
    ".files-list .table-row, [role=row][data-resin-file_id], [role=row][data-resin-folder_id]",
  );
  for (const row of rows) {
    // バッジ追加処理
    if (badgeEnabled) {
      addBadge(row);
    }

    // 時刻詳細表示処理
    if (detailedDateTimeEnabled) {
      addDetailedDateTime(row);
    }
  }
}

function historyVersion(element) {
  const label = element.textContent.trim();
  const match = label.match(/^v?\s*([1-9]\d*)$/i);
  if (match) return "V" + match[1];
  // Box may add accessible status text next to the version span.
  const versions = new Set();
  for (const span of element.querySelectorAll("span")) {
    const version = span.textContent.trim().match(/^v\s*([1-9]\d*)$/i);
    if (version) versions.add("V" + version[1]);
  }
  return versions.size === 1 ? [...versions][0] : null;
}

async function modifyFileView() {
  const clickedElements = []; // クリックされたdiff対象バージョンを示す要素を保存する配列

  const elements = document.querySelectorAll(".bcs-VersionsItemBadge");

  // 各要素にクリックイベントを追加
  elements.forEach((element) => {
    // 既に同じイベントが追加されていない場合にのみ追加
    if (!element.hasClickListener) {
      addClickEvent(element);
      element.hasClickListener = true; // フラグを設定して重複追加を防ぐ
    }

    // xlsxファイルなどはバージョン履歴のバッジのpointerEventsが"none"にされていて
    // クリックが無効化されているので"auto"で上書きする
    element.style.pointerEvents = "auto";
    element.style.cursor = "pointer";
  });

  // クリックイベントを追加する関数
  function addClickEvent(element) {
    element.addEventListener("click", () => {
      if (clickedElements.includes(element)) {
        // 既にdiff対象として選択されたファイルがクリックされた場合は選択を外す
        const indexToRemove = clickedElements.indexOf(element);
        removeSVGAndElement(indexToRemove);
        updateDisplayIndexes();
        deleteDiffButton();
      } else {
        // 新規に選択されたファイルはdiff対象(clickedElements)に追加する
        clickedElements.push(element);
        // クリックされた要素の色を補色に変える
        toggleComplementaryColors(element);

        // 選択された順番を示す番号をSVGでバッジの左上に表示する
        addVersionNoSVGToElement(element, clickedElements.length);

        // diff対象は2個までとし3個目がクリックされたときは先頭の要素を削除する
        // [TBD] コマンドによっては3つ以上のファイルのdiffを表示してくれるものもある。
        //       ひとまずは簡単化のために2つ限定で実装する。
        if (clickedElements.length === 3) {
          removeSVGAndElement(0);
          updateDisplayIndexes();
        }

        // 2回目のクリックで diff ボタンを表示
        if (clickedElements.length < 2) {
          deleteDiffButton();
        } else {
          showDiffButton();
        }
      }
    });
  }

  // 表示インデックスを更新する関数
  function updateDisplayIndexes() {
    clickedElements.forEach((element, index) => {
      const svg = element.parentNode.firstChild;
      svg.lastChild.textContent = (index + 1).toString();
    });
  }

  // diff ボタンを表示する関数
  async function showDiffButton() {
    // イベントリスナでクロージャの古い要素が使われないように削除および新規作成とする
    deleteDiffButton();

    const element1 = clickedElements[0];
    const element2 = clickedElements[1];

    const rect2 = element2.getBoundingClientRect();

    // diff ボタンを動的に生成
    const diffButton = document.createElement("button");
    diffButton.id = "diff-button";

    const filePage = location.pathname;
    const options = await chrome.storage.sync.get("diffSettings");
    if (
      filePage !== location.pathname ||
      clickedElements[0] !== element1 ||
      clickedElements[1] !== element2
    )
      return;

    // オプション画面でDiff toolの設定がされていない場合はまずは設定を促す
    if (
      !options.diffSettings?.diffCommandOptions &&
      !options.diffSettings?.rules?.length
    ) {
      diffButton.textContent = chrome.i18n.getMessage("setupDiff") + " ";

      const optionLink = document.createElement("a");
      optionLink.href = "#";
      optionLink.id = "openOptionPageLink";
      optionLink.textContent = chrome.i18n.getMessage("options");

      optionLink.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (event.isTrusted)
          chrome.runtime.sendMessage({ method: "openOptionPage" });
      });

      diffButton.appendChild(optionLink);
    } else {
      diffButton.textContent = chrome.i18n.getMessage("showDiff");
    }

    // diff ボタンを表示する位置を計算
    const diffButtonX = rect2.right;
    const diffButtonY = rect2.bottom;

    // diff ボタンのスタイルを設定
    diffButton.style.position = "fixed";
    diffButton.style.left = diffButtonX + "px";
    diffButton.style.top = diffButtonY + "px";
    diffButton.style.zIndex = "999"; // 他の要素より手前に表示
    diffButton.style.color = "white";
    diffButton.style.backgroundColor = "seagreen";
    diffButton.style.border = "none";
    diffButton.style.borderRadius = "8px";
    diffButton.style.padding = "10px 15px";
    diffButton.style.fontSize = "16px";
    diffButton.style.fontWeight = "bold";
    diffButton.style.cursor = "pointer";

    // 差分ボタンの右上に閉じる操作を表示
    const closeButton = document.createElement("div");
    addIcon(closeButton, "close", 14);
    closeButton.title = chrome.i18n.getMessage("close");
    closeButton.style.position = "absolute";
    closeButton.style.top = "-3px";
    closeButton.style.right = "0";
    closeButton.style.padding = "0px";
    closeButton.style.cursor = "pointer";
    closeButton.style.color = "white";
    closeButton.style.fontSize = "12px";
    closeButton.style.fontWeight = "normal";

    // クローズボタンを diff ボタンに追加
    diffButton.appendChild(closeButton);

    // diff ボタンをドキュメントに追加
    document.body.appendChild(diffButton);

    // diff ボタンがクリックされたときの処理を追加
    diffButton.addEventListener("click", (event) => {
      if (
        !event.isTrusted ||
        filePage !== location.pathname ||
        (!options.diffSettings?.diffCommandOptions &&
          !options.diffSettings?.rules?.length) ||
        !element1.isConnected ||
        !element2.isConnected
      )
        return;
      const text1 = historyVersion(element1);
      const text2 = historyVersion(element2);
      if (!text1 || !text2 || text1 === text2)
        return showLinkFeedback({
          message: chrome.i18n.getMessage("diffInvalidVersions"),
          error: true,
        });
      diffButton.disabled = true;
      showLinkFeedback({
        message: chrome.i18n.getMessage("diffStarting"),
        started: Date.now(),
      });
      chrome.runtime.sendMessage(
        {
          method: "showDiff",
          args: [
            {
              url: location.origin + location.pathname,
              versionNo: text1,
            },
            {
              url: location.origin + location.pathname,
              versionNo: text2,
            },
          ],
        },
        (reply) => {
          diffButton.disabled = false;
          if (chrome.runtime.lastError || !reply?.ok)
            showLinkFeedback({
              message: reply?.error || chrome.i18n.getMessage("operationError"),
              error: true,
            });
          else showLinkFeedback({ message: chrome.i18n.getMessage("success") });
        },
      );
    });

    // クローズボタンがクリックされたときはdiffボタンの削除およびファイル選択をクリアする
    closeButton.addEventListener("click", (event) => {
      event.stopPropagation(); // クリックイベントが diff ボタンに伝播しないようにする
      deleteDiffButton();
      while (clickedElements.length > 0) {
        removeSVGAndElement(0);
      }
    });
  }

  // diffボタンを削除する関数
  function deleteDiffButton() {
    const existingDiffButton = document.getElementById("diff-button");
    if (existingDiffButton) {
      existingDiffButton.parentNode.removeChild(existingDiffButton);
    }
  }

  // クリックされた要素に選択された順番を示す番号をSVGでバッジの左上に表示する関数
  function addVersionNoSVGToElement(element, index) {
    const svgNS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("width", "16");
    svg.setAttribute("height", "16");
    svg.style.position = "absolute";

    svg.style.zIndex = "999"; // 他の要素より手前に表示

    const rectElement = document.createElementNS(svgNS, "rect");
    rectElement.setAttribute("width", "16");
    rectElement.setAttribute("height", "16");
    rectElement.setAttribute("fill", "rgba(255, 255, 255, 0.7)"); // 半透明の白
    rectElement.setAttribute("rx", "4"); // 角を丸める
    rectElement.setAttribute("ry", "4"); // 角を丸める

    const text = document.createElementNS(svgNS, "text");
    text.setAttribute("x", "4");
    text.setAttribute("y", "12");
    text.setAttribute("fill", "black");
    text.textContent = index.toString();

    svg.appendChild(rectElement);
    svg.appendChild(text);

    const parentNode = element.parentNode;
    parentNode.insertBefore(svg, parentNode.firstChild);
  }

  // 選択されたdiff対象ファイルに対応するSVGと要素を削除する関数
  function removeSVGAndElement(index) {
    // 要素を配列から削除
    const element = clickedElements.splice(index, 1)[0];
    // 対応するSVGを削除
    const svgToRemove = element.parentNode.firstChild;
    svgToRemove.parentNode.removeChild(svgToRemove);

    // 補色を戻す
    toggleComplementaryColors(element);
  }

  // 補色に変換する関数
  function toggleComplementaryColors(element) {
    // 現在のスタイルを取得
    const backgroundColor = getComputedStyle(element).backgroundColor;
    const color = getComputedStyle(element).color;

    // 背景色とテキスト色を補色に変換
    const complementaryBackgroundColor = getComplementaryColor(backgroundColor);
    const complementaryColor = getComplementaryColor(color);

    // 新しいスタイルを設定
    element.style.backgroundColor = complementaryBackgroundColor;
    element.style.color = complementaryColor;
  }

  // 補色を取得する関数
  function getComplementaryColor(color) {
    // 色の形式をRGBに変換
    const rgb = color.match(/\d+/g);
    // 各色を255から引いて補色を計算
    const complementaryRgb = rgb.map((value) => {
      return 255 - parseInt(value);
    });
    // RGBを16進数に変換
    const complementaryColor =
      "#" +
      complementaryRgb
        .map((value) => {
          return value.toString(16).padStart(2, "0");
        })
        .join("");
    return complementaryColor;
  }
}

/**
 * 指定された行から情報を取得します。
 *
 * @param {HTMLElement} row - 行を表す HTML 要素。
 * @returns {Object} 行に関する情報を含むオブジェクト。
 * @property {string} type - リソースの種類。"folder" または "file"。
 * @property {string} id - リソースタイプ毎のID。
 * @property {string} url - リソースのURL。
 */
function getRowInfo(row) {
  let type;
  if (row.hasAttribute("data-resin-folder_id")) {
    type = "folder";
  } else if (row.hasAttribute("data-resin-file_id")) {
    type = "file";
  } else {
    // 多分存在しないはず
    return {};
  }

  const id = row.getAttribute(`data-resin-${type}_id`);
  if (!/^\d+$/.test(id)) return {};
  const url = `${location.origin}/${type}/${id}`;

  return {
    type: type,
    id: id,
    url: url,
  };
}

/**
 * 指定された行にコンテンツに応じたバッジを追加
 *
 * @param {HTMLElement} row - バッジが追加される行を表す HTML 要素。
 * @throws {Error} バッジの追加中に問題が発生した場合にエラーをスローする。
 * @returns {void}
 */
async function addBadge(row) {
  const rowInfo = getRowInfo(row);

  // コンテンツに応じたバッジをつける対象はファイルだけ
  if (rowInfo.type !== "file") {
    return;
  }

  const versionNo = getFileVersionNo(row);
  if (!versionNo) return;
  const icon = row.querySelector(".file-list-icon svg");
  if (!icon || icon.dataset.badgeAdded) return;
  const badgeInfo = await rowRequest("getBadge", rowInfo.url, versionNo);
  const current = getRowInfo(row);
  if (
    badgeInfo?.matched &&
    row.isConnected &&
    current.url === rowInfo.url &&
    getFileVersionNo(row) === versionNo
  )
    addBadgeToSVG(row, badgeInfo.sign, badgeInfo.fgColor, badgeInfo.bgColor);
}

async function addDetailedDateTime(row) {
  const elem = row.querySelector("[data-testid='item-last-updated']");
  if (!elem || elem.textContent.startsWith("☆")) return;
  const { url } = getRowInfo(row);
  if (!url) return;
  const info = await rowRequest("getInfo", url);
  const current = getRowInfo(row);
  if (
    !info?.content_modified_at ||
    !elem.isConnected ||
    !row.contains(elem) ||
    current.url !== url ||
    elem.textContent.startsWith("☆")
  )
    return;
  const modifiedTime = new Date(info.content_modified_at);
  if (!Number.isFinite(modifiedTime.getTime())) return;
  elem.textContent = chrome.i18n.getMessage("updatedBy", [
    formatDate(modifiedTime),
    info.modified_by?.name ?? "",
  ]);
  const age = Date.now() - modifiedTime.getTime();
  if (age < 3600000) elem.style.color = "red";
  else if (age < 86400000) elem.style.color = "orange";
}

function observe() {
  let scheduled;
  function schedule() {
    if (scheduled) return;
    scheduled = requestAnimationFrame(() => {
      scheduled = null;
      modifyPage();
    });
  }
  const observer = new MutationObserver((records) => {
    // Row controls do not change the file list or its metadata.
    if (
      records.every(
        (record) =>
          record.type === "childList" &&
          [...record.addedNodes, ...record.removedNodes].every((node) =>
            node.hasAttribute?.("data-boxutils-actions"),
          ),
      )
    )
      return;
    schedule();
  });

  const config = {
    childList: true,
    subtree: true,
    attributeFilter: ["data-resin-file_id", "data-resin-folder_id"],
  };
  observer.observe(document.body, config);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync" && changes.detailedDateTime?.newValue) schedule();
  });
  schedule();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", observe);
} else {
  observe();
}

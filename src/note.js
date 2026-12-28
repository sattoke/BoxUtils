import { noteZip } from "./note-zip.js";
import { convertLinks } from "./note-links.js";
const msg = chrome.i18n.getMessage;
const get = (id) => document.getElementById(id);
const nameInput = get("name"),
  content = get("content"),
  start = get("start");
let destination;
function status(text, error = false) {
  get("status").textContent = text;
  get("status").classList.toggle("error", error);
}
function request(data) {
  return new Promise((resolve) => {
    const port = chrome.runtime.connect({ name: "noteConvert" });
    port.onMessage.addListener((reply) => {
      port.disconnect();
      resolve(reply);
    });
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      resolve({
        error: msg(data.create ? "noteUnknown" : "operationError"),
        uncertain: data.create,
      });
    });
    port.postMessage(data);
  });
}
function update() {
  const length = Array.from(content.value).length;
  get("count").textContent =
    length.toLocaleString() + (start.hidden ? "" : " / 1,048,576");
  const empty = !content.value.trim();
  get("copy").disabled = get("download").disabled = empty;
  start.disabled = empty || length > 1048576 || !nameInput.value.trim();
}
content.oninput = nameInput.oninput = update;
get("copy").onclick = async () => {
  try {
    await navigator.clipboard.writeText(content.value);
    status(msg("copied"));
  } catch {
    status(msg("copyError"), true);
  }
};
get("download").onclick = () => {
  const a = document.createElement("a");
  a.download =
    (nameInput.value.trim() || "BoxNote").replace(/[\\/:*?"<>|]/g, "_") + ".md";
  a.href = URL.createObjectURL(
    new Blob([content.value], { type: "text/markdown;charset=utf-8" }),
  );
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
};
async function rewrite(reverse) {
  get("work").inert = true;
  status(msg("treeLoading"));
  try {
    const result = await convertLinks(
      content.value,
      get("folder").origin,
      reverse,
      async (links) => {
        const reply = await request({ links, parent: destination });
        if (reply.error) throw Error(reply.error);
        return reply.targets;
      },
      reverse || get("resolveImages").checked,
    );
    const report = chrome.i18n.getMessage("noteLinkCounts", [
      String(result.changed),
      String(result.missing),
    ]);
    status(report);
    return { ...result, report };
  } catch (error) {
    status(error.message, true);
    return null;
  } finally {
    get("work").inert = false;
  }
}
get("relative").onclick = async () => {
  const result = await rewrite(true);
  if (result) {
    content.value = result.text;
    update();
  }
};
start.onclick = async () => {
  const result = get("resolveLinks").checked
    ? await rewrite(false)
    : { text: content.value };
  if (!result) return;
  const name = nameInput.value.trim();
  if (
    !confirm(
      msg("noteConfirm") +
        "\n" +
        get("folder").textContent +
        " / " +
        name +
        ".boxnote" +
        (result.report ? "\n" + result.report : "") +
        (result.missing ? "\n" + msg("noteLinkLoss") : ""),
    )
  )
    return;
  get("work").inert = true;
  status(msg("noteCreating"));
  const reply = await request({
    create: true,
    parent: destination,
    name,
    content: result.text,
  });
  get("work").inert = false;
  if (reply.suggestion) {
    nameInput.value = reply.suggestion;
    update();
    nameInput.focus();
    nameInput.select();
    return status(msg("noteSuggested"));
  }
  if (reply.error) {
    if (reply.uncertain) start.hidden = true;
    return status(reply.error, true);
  }
  start.hidden = true;
  get("result").href = reply.created;
  get("result").hidden = false;
  status(msg("noteDone"));
};
request({}).then((reply) => {
  if (reply.error) return status(reply.error, true);
  const { note, name, text, parent, folderName, origin } = reply;
  destination = parent;
  get("autoLinks").hidden = note;
  const toggleImages = () => {
    get("imageOption").hidden = note || !get("resolveLinks").checked;
  };
  get("resolveLinks").onchange = toggleImages;
  toggleImages();
  get("relative").hidden = get("relativeHint").hidden = !note;
  get("folder").textContent = folderName + " (" + parent + ")";
  get("folder").href = origin + "/folder/" + parent;
  get("destination").hidden = start.hidden = note;
  get("extension").textContent = note ? ".md" : ".boxnote";
  nameInput.value = name;
  get("hint").textContent = msg(note ? "noteExportHint" : "noteImportHint");
  if (note) {
    try {
      const data = JSON.parse(text);
      const refs = new Set();
      const ids = [];
      const result = noteMarkdown(
        data,
        origin,
        (ref) => {
          refs.add(ref);
        },
        (id) => {
          ids.push(id);
        },
      );
      setupImageProbe([...new Set(ids)], data, result.text, reply.version);
      if (refs.size) {
        const button = get("restoreImages");
        button.hidden = false;
        button.onclick = async () => {
          if (content.value !== result.text)
            return status(msg("noteEdited"), true);
          const keys = [...refs].slice(0, 100);
          get("work").inert = true;
          status(msg("treeLoading"));
          const response = await request({ images: keys, parent });
          get("work").inert = false;
          if (response.error) return status(response.error, true);
          const paths = new Map(
            keys.map((key, i) => [key, response.restored[i]]),
          );
          const converted = noteMarkdown(data, origin, (ref) => paths.get(ref));
          content.value = converted.text;
          get("warnings").textContent = converted.omitted.length
            ? msg("noteOmitted") + " " + converted.omitted.join(", ")
            : "";
          const count = response.restored.filter(Boolean).length;
          status(
            chrome.i18n.getMessage("noteImageResult", [
              String(count),
              String(refs.size - count),
            ]),
          );
          button.hidden = true;
          button.onclick = null;
          update();
        };
      }
      content.value = result.text;
      if (result.stats) {
        const { links, tables, images } = result.stats;
        get("stats").textContent = msg(
          "noteStats",
          [links, tables, images].map(String),
        );
        get("report").hidden = false;
      }
      if (result.legacy) get("warnings").textContent = msg("noteLegacy");
      else if (result.omitted.length)
        get("warnings").textContent =
          msg("noteOmitted") + " " + result.omitted.join(", ");
    } catch {
      return status(msg("noteFormat"), true);
    }
  } else content.value = text;
  get("work").hidden = false;
  update();
  status("");
  (name ? content : nameInput).focus();
});

function manualImages(count) {
  const rows = get("imageInputs");
  const images = new Map();
  for (let index = 0; index < count; index++) {
    const row = document.createElement("div");
    row.setAttribute("role", "group");
    row.tabIndex = 0;
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/png,image/jpeg,image/gif,image/webp";
    const title = chrome.i18n.getMessage("noteImageSlot", String(index + 1));
    row.setAttribute("aria-label", title);
    input.setAttribute("aria-label", title);
    const preview = document.createElement("img");
    preview.alt = title;
    const clear = document.createElement("button");
    clear.type = "button";
    clear.textContent = msg("noteRemoveImage");
    preview.hidden = clear.hidden = true;
    function assign(file) {
      if (preview.src) URL.revokeObjectURL(preview.src);
      preview.removeAttribute("src");
      preview.hidden = clear.hidden = true;
      images.delete(index);
      if (!file) return;
      if (
        file.size > 12000000 ||
        !input.accept.split(",").includes(file.type)
      ) {
        input.value = "";
        return status(
          msg(file.size > 12000000 ? "noteImageLarge" : "noteImageDecode"),
          true,
        );
      }
      images.set(index, file);
      preview.src = URL.createObjectURL(file);
      preview.hidden = clear.hidden = false;
      status("");
    }
    input.onchange = () => assign(input.files[0]);
    clear.onclick = (e) => {
      e.preventDefault();
      input.value = "";
      assign(null);
    };
    row.onpaste = (e) => {
      e.preventDefault();
      const file = e.clipboardData.files[0];
      if (!file) return status(msg("noteImageDecode"), true);
      input.value = "";
      assign(file);
    };
    row.append(title, input, preview, clear);
    rows.append(row);
  }
  return images;
}

async function localPNG(file) {
  const bitmap = await createImageBitmap(file);
  try {
    const { width, height } = bitmap;
    if (width * height > 12000000 || width > 8192 || height > 8192)
      throw Error("noteImageLarge");
    const canvas = new OffscreenCanvas(width, height);
    canvas.getContext("2d").drawImage(bitmap, 0, 0);
    const png = await canvas.convertToBlob({ type: "image/png" });
    if (png.size > 12000000) throw Error("noteImageLarge");
    return new Uint8Array(await png.arrayBuffer());
  } finally {
    bitmap.close();
  }
}

function setupImageProbe(ids, data, initial, version) {
  if (!ids.length) return;
  const source = new URL(new URL(location.href).searchParams.get("source"));
  const match = source.pathname.match(/^\/(?:notes|file)\/(\d+)$/);
  if (!match) return;
  const debug = (stage) => console.debug("[BoxUtils Note]", stage);
  const save = get("exportImages");
  save.hidden = false;
  let local = new Map();
  function imageFailure(message, index) {
    const panel = get("manualImages");
    if (panel.hidden) local = manualImages(ids.length);
    panel.hidden = false;
    panel.open = true;
    status(
      index === undefined
        ? message
        : msg("noteImageSlot", String(index + 1)) + " · " + message,
      true,
    );
  }
  save.onclick = async () => {
    if (content.value !== initial) return status(msg("noteEdited"), true);
    if (ids.length > 25) return status(msg("noteImageLarge"), true);
    const path = "/notes/" + match[1];
    get("work").inert = true;
    status(msg("treeLoading"));
    let port;
    let matching = false;
    try {
      const permission = await request({ exportVersion: version });
      if (!permission.ok) {
        debug("export-denied");
        return status(permission.error || msg("mdReadDenied"), true);
      }
      let target;
      const frames = [];
      if (local.size !== ids.length) {
        matching = true;
        const tabs = await chrome.tabs.query({ currentWindow: true });
        target = tabs.find(
          (tab) =>
            tab.url?.startsWith(source.origin + "/") &&
            new URL(tab.url).pathname.replace(/\/$/, "") === path,
        );
        if (!target) throw Error();
        port = chrome.tabs.connect(target.id, { name: "noteImageExport" });

        port.onDisconnect.addListener(() => {
          void chrome.runtime.lastError;
        });
        port.onMessage.addListener((frame) => {
          if (frame.frameKey) frames.push(frame);
        });
        port.postMessage({ ids });
        await new Promise((resolve) => setTimeout(resolve, 1000));
        if (!frames.some((frame) => frame.top)) throw Error();
        matching = false;
      }
      const files = [],
        paths = new Map();
      let size = 0;
      for (const [index, id] of ids.entries()) {
        status(
          msg("noteImageProgress", [String(index + 1), String(ids.length)]),
        );
        let bytes;
        if (local.has(index)) {
          try {
            bytes = await localPNG(local.get(index));
          } catch (error) {
            return status(
              msg(
                error.message === "noteImageLarge"
                  ? "noteImageLarge"
                  : "noteImageDecode",
              ),
              true,
            );
          }
        } else {
          const matches = frames.filter((frame) => frame.counts[index]);
          if (matches.length !== 1 || matches[0].counts[index] !== 1) {
            debug("image-missing-or-ambiguous");
            return imageFailure(msg("noteImageMissing"), index);
          }
          let reply = await readFrameImage(port, matches[0].frameKey, index);
          if (reply.parentSrc) {
            reply = await readFrameImage(
              port,
              frames.find((frame) => frame.top).frameKey,
              index,
              reply.parentSrc,
            );
          }
          debug(
            reply.error
              ? reply.delivery || reply.error
              : reply.delivery || "canvas-ok",
          );
          if (reply.error) return imageFailure(msg(reply.error), index);
          bytes = Uint8Array.from(atob(reply.png), (c) => c.charCodeAt(0));
        }
        size += bytes.length;
        if (size > 48000000) return status(msg("noteImageLarge"), true);
        const path = "images/image-" + (index + 1) + ".png";
        paths.set(id, "./" + path);
        files.push([path, bytes]);
      }
      if (target && (await chrome.tabs.get(target.id)).url !== target.url)
        throw Error();
      const converted = noteMarkdown(data, source.origin, null, (id) =>
        paths.get(id),
      );
      files.push(["README.md", new TextEncoder().encode(converted.text)]);
      const a = document.createElement("a");
      a.download =
        (nameInput.value.trim() || "BoxNote").replace(/[\\/:*?"<>|]/g, "_") +
        ".zip";
      a.href = URL.createObjectURL(noteZip(files));
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      status(msg("noteImageSaved"));
    } catch {
      debug(matching ? "matching-failed" : "export-failed");
      if (matching) imageFailure(msg("noteProbeError"));
      else status(msg("noteProbeError"), true);
    } finally {
      port?.disconnect();
      get("work").inert = false;
    }
  };
}
function readFrameImage(port, frame, index, parentSrc) {
  return new Promise((resolve) => {
    function finish(reply) {
      if (reply.index !== index) return;
      clearTimeout(timer);
      port.onMessage.removeListener(finish);
      resolve(reply);
    }
    const timer = setTimeout(
      () => finish({ index, error: "noteImageMissing" }),
      15000,
    );
    port.onMessage.addListener(finish);
    port.postMessage({
      frame,
      index,
      parentSrc,
      retry: true,
    });
  });
}

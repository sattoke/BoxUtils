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
      const result = noteMarkdown(JSON.parse(text), origin);
      content.value = result.text;
      if (result.stats) {
        const { links, relative, skipped, right } = result.stats;
        get("stats").textContent = chrome.i18n.getMessage(
          "noteStats",
          [links, relative, skipped, right].map(String),
        );
        const { total, file, shared, id } = result.images;
        get("imageStats").textContent = chrome.i18n.getMessage(
          "noteImageStats",
          [total, file, shared, id].map(String),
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

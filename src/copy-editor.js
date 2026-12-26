"use strict";

const copyList = byId("copy-settings-container");
const removedCopies = [];
const copyFields = {
  name: "name",
  output: "output",
  html: "htmlOutput",
  search: "search",
  replace: "replace",
};

function readCopy(row) {
  const copy = { icon: row.querySelector(".copy-setting-input-icon").value };
  for (const [field, key] of Object.entries(copyFields))
    copy[key] = row.querySelector(".copy-setting-input-" + field).value;
  if (row.querySelector(".sheet-mode").checked) {
    copy.sheet = true;
    copy.sheetHeader = row.querySelector(".sheet-header").checked;
  }
  if (!copy.htmlOutput) delete copy.htmlOutput;
  if (!row.querySelector(".copy-visible").checked) copy.hidden = true;
  else if (row.querySelector(".copy-default").checked) copy.isDefault = true;
  const menu = row.querySelector(".copy-menu").value;
  if (menu !== "auto") copy.menuVisible = menu === "show";
  const width = row.querySelector(".copy-width").value;
  if (width !== "auto") copy.width = width;
  return copy;
}

function renumberCopies() {
  const rows = copyList.querySelectorAll(".copy-setting");
  const selected = defaultCopyIndex(Array.from(rows, readCopy));
  rows.forEach((row, i) => {
    row.querySelector(".copy-setting-title").textContent = msg(
      "copySetting",
      String(i + 1),
    );
    const label = row.querySelector(".copy-setting-title");
    if (i === selected) {
      label.textContent += " · " + msg("copyDefaultLabel");
      if (!row.querySelector(".copy-default").checked)
        label.textContent += " (" + msg("widthAuto") + ")";
    }
    const visible = row.querySelector(".copy-visible").checked;
    const menu = row.querySelector(".copy-menu").value;
    if (!visible)
      label.textContent +=
        " · " + msg(menu === "show" ? "menuOnly" : "copyHidden");
    else if (menu === "hide") label.textContent += " · " + msg("popupOnly");
    row.querySelector(".up").disabled = i === 0;
    row.querySelector(".down").disabled = i === rows.length - 1;
  });
  byId("undo-remove").hidden = !removedCopies.length;
}

function expandCopy(row, open) {
  row.querySelector(".toggle").setAttribute("aria-expanded", String(open));
  row.querySelector(".row-editor").hidden = !open;
}

function moveCopy(row, before) {
  copyList.insertBefore(row, before);
  renumberCopies();
  row.querySelector(".toggle").focus({ preventScroll: true });
  row.querySelector(".row-head").scrollIntoView({ block: "nearest" });
}

function setupIconPicker(row, initial) {
  const picker = row.querySelector(".icon-picker");
  const grid = picker.querySelector(".icon-grid");
  const preview = picker.querySelector(".icon-preview");
  const field = picker.querySelector("input");
  const header = row.querySelector(".toggle");
  function select(id) {
    field.value = id;
    preview.textContent = msg("icon_" + id);
    addIcon(preview, id, 20);
    header.querySelector(".selected-icon")?.remove();
    addIcon(header, id)?.classList.add("selected-icon");
    for (const choice of grid.children)
      choice.setAttribute("aria-pressed", String(id === choice.value));
  }
  select(initial);
  // Build the choices only when this row is edited.
  picker.ontoggle = () => {
    if (!picker.open || grid.childElementCount) return;
    for (const id of ["none", ...Object.keys(iconPaths)]) {
      const choice = document.createElement("button");
      choice.type = "button";
      choice.value = id;
      choice.title = msg("icon_" + id);
      choice.setAttribute("aria-label", choice.title);
      choice.setAttribute("aria-pressed", String(id === field.value));
      if (id === "none") choice.textContent = choice.title;
      else addIcon(choice, id, 20);
      choice.onclick = () => {
        select(id);
        field.dispatchEvent(new Event("input", { bubbles: true }));
      };
      grid.append(choice);
    }
  };
}

function addCopySetting(preset = {}, before = null, open = true) {
  const row = byId("copy-setting-template").content.firstElementChild.cloneNode(
    true,
  );
  for (const [field, key] of Object.entries(copyFields)) {
    const input = row.querySelector(".copy-setting-input-" + field);
    input.value = preset[key] ?? "";
    input.setAttribute(
      "aria-label",
      input.parentElement.querySelector(".label-for-text").textContent,
    );
  }
  for (const id of ["grip", "up", "down"])
    addIcon(row.querySelector("." + id), id, 16);
  addIcon(row.querySelector(".toggle"), "chevron", 16);
  setupIconPicker(row, copyIcon(preset));
  row.querySelector(".sheet-mode").checked = preset.sheet === true;
  row.querySelector(".sheet-header").checked = preset.sheetHeader !== false;
  const visible = row.querySelector(".copy-visible");
  const primary = row.querySelector(".copy-default");
  visible.checked = preset.hidden !== true;
  primary.disabled = !visible.checked;
  primary.checked =
    visible.checked &&
    preset.isDefault === true &&
    !copyList.querySelector(".copy-default:checked");
  row.querySelector(".copy-width").value = copyWidth(preset);
  const menu = row.querySelector(".copy-menu");
  menu.value =
    typeof preset.menuVisible === "boolean"
      ? preset.menuVisible
        ? "show"
        : "hide"
      : "auto";
  menu.onchange = renumberCopies;
  visible.oninput = () => {
    primary.disabled = !visible.checked;
    if (!visible.checked) primary.checked = false;
    renumberCopies();
  };
  primary.oninput = () => {
    if (primary.checked)
      for (const other of copyList.querySelectorAll(".copy-default:checked"))
        if (other !== primary) other.checked = false;
    renumberCopies();
  };
  const name = row.querySelector(".copy-setting-input-name");
  const syncName = () =>
    (row.querySelector(".row-name").textContent = name.value);
  name.addEventListener("input", syncName);
  syncName();
  expandCopy(row, open);
  row.querySelector(".toggle").onclick = () =>
    expandCopy(row, row.querySelector(".row-editor").hidden);
  row.querySelector(".up").onclick = () =>
    moveCopy(row, row.previousElementSibling);
  row.querySelector(".down").onclick = () =>
    moveCopy(row, row.nextElementSibling.nextElementSibling);
  row.querySelector(".duplicate").onclick = () => {
    const duplicate = addCopySetting(readCopy(row), row.nextElementSibling);
    duplicate.querySelector("input").select();
    duplicate.querySelector(".row-head").scrollIntoView({ block: "start" });
  };
  row.querySelector(".copy-setting-remove").onclick = () => {
    removedCopies.push({
      row,
      index: Array.from(copyList.children).indexOf(row),
    });
    row.remove();
    renumberCopies();
  };
  for (const button of row.querySelectorAll(".up,.down"))
    button.setAttribute("aria-label", button.title);
  setupRichPreview(row);
  copyList.insertBefore(row, before);
  renumberCopies();
  return row;
}

byId("undo-remove").onclick = () => {
  const { row, index } = removedCopies.pop();
  showTab("pathCopy");
  row.dispatchEvent(new Event("rootsChanged"));
  if (copyList.querySelector(".copy-default:checked"))
    row.querySelector(".copy-default").checked = false;
  moveCopy(row, copyList.children[index] ?? null);
};

let dragging;
copyList.addEventListener("dragstart", (event) => {
  if (!event.target.matches(".grip")) return;
  dragging = event.target.closest(".copy-setting");
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData(
    "text/plain",
    dragging.querySelector(".copy-setting-title").textContent,
  );
  event.dataTransfer.setDragImage(dragging.querySelector(".row-head"), 10, 12);
});
function clearDrop() {
  copyList.querySelector("[data-drop]")?.removeAttribute("data-drop");
}
copyList.addEventListener("dragover", (event) => {
  if (!dragging) return;
  event.preventDefault();
  const target = event.target.closest(".copy-setting");
  clearDrop();
  if (!target || target === dragging) return;
  const rect = target.getBoundingClientRect();
  target.dataset.drop =
    event.clientY < rect.top + rect.height / 2 ? "before" : "after";
});
copyList.addEventListener("drop", (event) => {
  if (!dragging) return;
  event.preventDefault();
  const target = copyList.querySelector("[data-drop]");
  if (target)
    moveCopy(
      dragging,
      target.dataset.drop === "before" ? target : target.nextElementSibling,
    );
  clearDrop();
  dragging = null;
});
copyList.addEventListener("dragend", () => {
  clearDrop();
  dragging = null;
});

function setupRichPreview(row) {
  const output = row.querySelector(".copy-setting-input-output");
  const html = row.querySelector(".copy-setting-input-html");
  const insert = row.querySelector(".insert-link");
  const plain = row.querySelector(".plain-preview");
  const rich = row.querySelector(".preview-body");
  const paths = [...Object.keys(DRIVE_DEFAULTS), "boxdrive_win_file_url"];
  const values = {
    url: "https://app.box.com/file/123?example=1",
    url_simple: "https://app.box.com/file/123",
    ...itemVariables(
      {
        name: msg("sampleFile"),
        size: 1310720,
        parent: { name: msg("sampleFolder") },
        created_at: "2026-01-12T10:30:00",
        modified_at: "2026-02-18T15:20:00",
        created_by: { name: "Alex" },
        modified_by: { name: "Sam" },
        version_number: "3",
      },
      "file",
      "123",
    ),
  };
  row.querySelectorAll(".variable").forEach((select, index) => {
    const input = index === 0 ? output : html;
    select.add(new Option(msg("insertVar"), ""));
    for (const key of [...Object.keys(values), ...paths])
      select.add(new Option("${" + key + "}"));
    select.onchange = () => {
      if (!select.value) return;
      input.setRangeText(
        select.value,
        input.selectionStart,
        input.selectionEnd,
        "end",
      );
      select.selectedIndex = 0;
      input.focus();
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
  });
  function update() {
    insert.disabled = Boolean(html.value.trim());
    row.querySelector(".rich-preview").hidden = !insert.disabled;
    const roots = readDriveRoots();
    if (!driveRoot("boxdrive_win_absolute", roots) && detectedRoot)
      roots.boxdrive_win_absolute = detectedRoot;
    for (const key of paths)
      values[key] = drivePath(key, roots, [
        msg("sampleFolder"),
        values.file_name,
      ]);
    const setting = readCopy(row);
    const { search, replace, sheet } = setting;
    row.querySelector(".sheet-header").parentElement.hidden = !sheet;
    row.querySelector(".sheet-sample").hidden = !sheet;
    row.querySelector(".rich-setting").hidden = !!sheet;
    if (sheet) {
      const table = row.querySelector(".sheet-preview");
      table.replaceChildren();
      try {
        if (
          Array.from(output.value.matchAll(/(?<!\$)\$\{(.*?)\}/g)).some(
            ([, name]) => paths.includes(name) && !values[name],
          )
        ) {
          plain.textContent = msg("previewRoot");
          return;
        }
        const sample = sheetRow(setting, values);
        plain.textContent = sheetText(sample);
        table.append(renderSheet([sample]));
      } catch {
        plain.textContent = msg("previewError");
      }
      return;
    }
    for (const [input, preview] of [
      [output, plain],
      [html, rich],
    ]) {
      try {
        const missing = Array.from(
          input.value.matchAll(/(?<!\$)\$\{(.*?)\}/g),
        ).some(([, name]) => paths.includes(name) && !values[name]);
        if (missing) preview.textContent = msg("previewRoot");
        else if (input === html) {
          if (insert.disabled)
            rich.replaceChildren(
              renderRichText({ format: html.value, values, search, replace }),
            );
        } else {
          const expanded = output.value
            .replace(/\\n/g, "\n")
            .replace(/\\t/g, "\t")
            .replace(/\\\\/g, "\\")
            .replace(/(?<!\$)\$\{(.*?)\}/g, (_, key) =>
              Object.hasOwn(values, key) ? values[key] : "",
            )
            .replace(/\$\$/g, "$");
          plain.textContent = search
            ? expanded.replace(new RegExp(search), replace)
            : expanded;
        }
      } catch {
        preview.textContent = msg("previewError");
      }
    }
  }
  insert.onclick = () => {
    html.value = '<a href="${url_simple}">${boxdrive_win}</a>';
    html.dispatchEvent(new Event("input", { bubbles: true }));
  };
  row.addEventListener("input", update);
  row.addEventListener("rootsChanged", update);
  update();
}

async function showShortcuts() {
  const commands = await chrome.commands.getAll();
  const list = byId("key-list");
  list.replaceChildren();
  for (const { name, description, shortcut } of commands) {
    if (name.startsWith("_")) continue;
    const label = document.createElement("dt");
    const key = document.createElement("dd");
    label.textContent = description;
    key.textContent = shortcut || msg("keyMissing");
    list.append(label, key);
    if (name === "copy-default")
      byId("key-summary").textContent =
        msg("shortcutLabel") + " · " + description + " " + key.textContent;
  }
}
byId("edit-keys").onclick = () =>
  chrome.tabs.create({ url: "chrome://extensions/shortcuts" });
window.addEventListener("focus", showShortcuts);
showShortcuts();

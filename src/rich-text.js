"use strict";

// プレビューとコピーで同じ許可リストを使う。入力したノードを直接挿入しない。
function renderRichText({ format, values, search, replace }) {
  const template = document.createElement("template");
  template.innerHTML = format;
  const result = document.createElement("div");
  const allowed = new Set([
    "a",
    "b",
    "strong",
    "i",
    "em",
    "u",
    "br",
    "p",
    "ul",
    "ol",
    "li",
    "code",
  ]);
  const pattern = search ? new RegExp(search) : null;

  function expand(text) {
    return text.replace(
      /\$\$|\$\{(.*?)\}|\\([nt\\])/g,
      (match, name, escape) => {
        if (match === "$$") return "$";
        if (escape) return { n: "\n", t: "\t", "\\": "\\" }[escape];
        return Object.hasOwn(values, name) ? values[name] : "";
      },
    );
  }

  function appendChildren(source, target) {
    for (const node of source.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) {
        const text = expand(node.data);
        const lines = (pattern ? text.replace(pattern, replace) : text).split(
          "\n",
        );
        lines.forEach((line, index) => {
          if (index) target.append(document.createElement("br"));
          target.append(line);
        });
        continue;
      }
      if (!(node instanceof HTMLElement)) continue;
      const tag = node.localName;
      if (!allowed.has(tag)) {
        if (tag === "span" || tag === "div") appendChildren(node, target);
        continue;
      }
      const element = document.createElement(tag);
      if (tag === "a") {
        const sourceHref = node.getAttribute("href") ?? "";
        const url = URL.parse(expand(sourceHref));
        // ファイル名などの値が意図せず file リンクになるのを防ぐ。
        const fileLink =
          url?.protocol === "file:" &&
          (sourceHref === "${boxdrive_win_file_url}" ||
            /^file:\/\//i.test(sourceHref));
        if (
          !url ||
          (url.protocol !== "https:" && !fileLink) ||
          url.username ||
          url.password
        ) {
          appendChildren(node, target);
          continue;
        }
        element.href = url.href;
      }
      appendChildren(node, element);
      target.append(element);
    }
  }
  appendChildren(template.content, result);
  if (!result.textContent.trim()) throw new Error("Empty HTML output");
  return result;
}

// Build the table from text nodes; user-supplied HTML is never inserted here.
function renderSheet(rows) {
  const table = document.createElement("table");
  function append(values, header) {
    const tr = table.insertRow();
    for (const value of values) {
      const cell = document.createElement(header ? "th" : "td");
      tr.append(cell);
      if (!header && /^https:\/\//i.test(value)) {
        const url = URL.parse(value);
        if (url && !url.username && !url.password) {
          const link = document.createElement("a");
          link.href = url.href;
          link.textContent = value;
          cell.append(link);
          continue;
        }
      }
      cell.textContent = value;
    }
  }
  if (rows[0].headers.length) append(rows[0].headers, true);
  for (const row of rows) append(row.cells, false);
  return table;
}

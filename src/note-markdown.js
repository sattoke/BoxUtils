"use strict";

// Recognize only known document structures. Never evaluate or embed note HTML.
function noteMarkdown(data, origin, resolveImage, inspectChild) {
  const omitted = new Set();
  const escape = (s) =>
    s
      .replace(/[\\`*_{}[\]<>~#$|!]/g, "\\$&")
      .replace(
        /^(\s*)([-+]|\d+[.)])(?=\s)/gm,
        (_, indent, prefix) =>
          indent + prefix.slice(0, -1) + "\\" + prefix.at(-1),
      );
  if (typeof data?.atext?.text === "string")
    return { text: escape(data.atext.text), legacy: true, omitted: [] };
  if (!Array.isArray(data?.doc?.content)) throw Error("format");
  const stats = { links: 0, tables: 0, images: 0 };
  // Never export shared links, signed URLs, data URLs or arbitrary image hosts.
  function imageReference(node) {
    stats.images++;
    const a = node.attrs ?? {};
    let local;
    if (
      !a.boxFileId &&
      !a.fileId &&
      !a.file_id &&
      !a.boxSharedLink &&
      typeof a.childId === "string" &&
      a.childId.length <= 512 &&
      a.childId
    )
      local = inspectChild?.(a.childId);
    const raw = [a.boxFileId, a.file_id, a.fileId].find(
      (value) =>
        Number.isSafeInteger(value) ||
        (typeof value === "string" && /^\d+$/.test(value)),
    );
    const id = Number.isSafeInteger(raw) ? String(raw) : raw;
    const hasId = typeof id === "string" && /^\d+$/.test(id);
    const urls = [
      a.src,
      a.url,
      a.href,
      a.shared_link,
      a.sharedLink,
      a.boxSharedLink,
    ].filter((value) => typeof value === "string");
    const shared = urls.find((value) =>
      /^https:\/\/(?:[\w-]+\.)*box\.com\/(?:s|shared)\//i.test(value),
    );
    const direct = urls.find(
      (url) =>
        origin &&
        url.startsWith(origin + "/file/") &&
        /^\/file\/\d+\/?$/.test(url.slice(origin.length)),
    );
    const url =
      local ||
      direct ||
      ((hasId || shared) && resolveImage?.(hasId ? id : shared));
    if (url) {
      return (
        "![" + escape(typeof a.alt === "string" ? a.alt : "") + "](" + url + ")"
      );
    }
    omitted.add("image");
    return "";
  }
  function separator(cells) {
    const values = new Set();
    // The first row becomes the Markdown header. Its styling can differ
    // from the alignment of the data rows.
    for (const cell of cells.slice(1)) {
      for (const node of [cell, ...(cell?.content ?? [])]) {
        for (const entry of [node, ...(node?.marks ?? [])]) {
          const a = entry?.attrs;
          const align = a?.alignment ?? a?.textAlign ?? a?.align;
          if (["left", "center", "right"].includes(align)) values.add(align);
        }
      }
    }
    if (values.size > 1) omitted.add("mixed_alignment");
    if (values.size !== 1) return "---";
    if (values.has("right")) return "---:";
    return values.has("center") ? ":---:" : ":---";
  }
  function inline(node) {
    // Keep simple, paired math delimiters without treating prices as math.
    let text = node.text
      .split(/(\$[^$\s\n][^$\n]*?\$)/g)
      .map((part, i) =>
        i % 2 && /[=^_+]|\\[a-z]+/i.test(part) && !/[<>\x60\[\]]/.test(part)
          ? part
          : escape(part),
      )
      .join("");
    for (const { type, attrs } of node.marks ?? []) {
      if (type === "author_id") continue;
      if (type === "link") stats.links++;
      if (type === "code" || type === "inline_code") {
        let width = 1;
        for (const match of node.text.matchAll(/`+/g))
          width = Math.max(width, match[0].length + 1);
        const fence = "`".repeat(width);
        const pad = /^`|`$|^ .* $/.test(node.text) ? " " : "";
        text = fence + pad + node.text + pad + fence;
      } else if (type === "strong") text = "**" + text + "**";
      else if (type === "em") text = "*" + text + "*";
      else if (type === "strikethrough") text = "~~" + text + "~~";
      else if (type === "link") {
        try {
          const href = attrs?.href ?? attrs?.url;
          if (typeof href !== "string") throw Error("link");
          const absolute = /^https?:\/\//i.test(href);
          if (!absolute && !markdownPath(href)) {
            throw Error("link");
          }
          text =
            "[" +
            text +
            "](" +
            (absolute
              ? new URL(href).href
              : href.replace(/[\s<>]/g, encodeURIComponent)
            )
              .replaceAll("(", "%28")
              .replaceAll(")", "%29") +
            ")";
        } catch {
          omitted.add(type);
        }
      } else omitted.add(type);
    }
    return text;
  }
  function render(node, depth = 0) {
    if (depth > 64) throw Error("depth");
    const { type, content = [], attrs = {} } = node;
    if (type === "image" || type === "inline_image" || type === "block_image")
      return imageReference(node);
    if (typeof node.text === "string") return inline(node);
    if (type === "code_block") {
      const code = content.map((n) => n.text ?? "").join("");
      let width = 3;
      for (const match of code.matchAll(/`+/g))
        width = Math.max(width, match[0].length + 1);
      const fence = "`".repeat(width);
      const language = attrs?.language ?? attrs?.lang;
      const label =
        typeof language === "string" && /^[a-z0-9_+#.-]{1,40}$/i.test(language)
          ? language
          : "";
      return (
        fence + label + "\n" + code + (code.endsWith("\n") ? "" : "\n") + fence
      );
    }
    const parts = content.map((child) => render(child, depth + 1));
    const body = parts.join("");
    switch (type) {
      case "paragraph":
        return body;
      case "heading":
        return (
          "#".repeat(
            [1, 2, 3, 4, 5, 6].includes(attrs.level) ? attrs.level : 2,
          ) +
          " " +
          body
        );
      case "hard_break":
        return "  \n";
      case "horizontal_rule":
        return "---";
      case "blockquote":
        return parts.join("\n\n").replace(/^/gm, "> ");
      case "check_list_item":
      case "list_item":
        return parts.join("\n");
      case "ordered_list":
      case "bullet_list":
      case "check_list":
        let number = 0;
        let indent = "";
        return parts
          .map((part, i) => {
            // Box can put a nested list next to the parent item, or in
            // a wrapper item that contains only that list.
            const child = content[i];
            const nested =
              child.type === "list_item" || child.type === "check_list_item"
                ? child.content?.[0]
                : child;
            if (
              indent &&
              ["ordered_list", "bullet_list", "check_list"].includes(
                nested?.type,
              )
            )
              return indent + part.replaceAll("\n", "\n" + indent);
            const prefix = type === "ordered_list" ? ++number + ". " : "- ";
            indent = " ".repeat(prefix.length);
            const checked = content[i].attrs?.checked;
            if (type === "check_list" && typeof checked !== "boolean")
              omitted.add("check_list");
            return (
              prefix +
              (type === "check_list" && typeof checked === "boolean"
                ? checked
                  ? "[x] "
                  : "[ ] "
                : "") +
              part.replaceAll("\n", "\n" + " ".repeat(prefix.length))
            );
          })
          .join("\n");
      case "table_cell":
      case "table_header":
        if (attrs.colspan > 1 || attrs.rowspan > 1) omitted.add("merged_cells");
        return parts.join(" ").replace(/\n/g, " ");
      case "table_row":
        return "| " + parts.join(" | ") + " |";
      case "table":
        stats.tables++;
        if (!parts.length) return "";
        omitted.add("table_header");
        const columns = content[0].content.map((_, i) =>
          separator(content.map((row) => row.content?.[i])),
        );
        parts.splice(1, 0, "| " + columns.join(" | ") + " |");
        return parts.join("\n");
      default:
        omitted.add(type);
        return parts.join("\n\n");
    }
  }
  const text = data.doc.content
    .map((node) => render(node))
    .filter((part) => part.trim())
    .join("\n\n");
  return {
    text,
    stats,
    omitted: [...omitted].map((t) => (/^[a-z_]{1,40}$/i.test(t) ? t : "?")),
  };
}

import { marked } from "./vendor/marked.esm.js";

// Locate only Markdown link destinations. Re-rendering the parsed document
// would also change whitespace, code fences and unsupported syntax.
export async function convertLinks(
  text,
  origin,
  reverse,
  lookup,
  images = false,
) {
  // Box strips image destinations. Mark ordinary links so that only
  // intentional images are restored after checking the target extension.
  const marker = "🖼";
  const edits = [];
  const keys = new Map();
  function scan(tokens, source, offset) {
    let cursor = 0;
    for (const token of tokens) {
      if (!token.raw) continue;
      const pos = source.indexOf(token.raw, cursor);
      if (pos < 0) continue;
      cursor = pos + token.raw.length;
      if (token.type === "link" || (images && token.type === "image"))
        record(token, offset + pos);
      else if (token.type === "table")
        scan(
          [...token.header, ...token.rows.flat()].flatMap(
            (cell) => cell.tokens,
          ),
          token.raw,
          offset + pos,
        );
      else if (token.type !== "image" && (token.tokens || token.items))
        scan(token.tokens ?? token.items, token.raw, offset + pos);
    }
  }
  function record(token, pos) {
    const href = token.href;
    if (reverse) {
      if (
        !href.startsWith(origin + "/") ||
        !/^\/(file|folder)\/\d+\/?(?:#.*)?$/.test(href.slice(origin.length))
      )
        return;
    } else if (!markdownPath(href)) return;
    const restore =
      reverse &&
      token.type === "link" &&
      (token.raw.startsWith("[" + marker + " ") ||
        token.raw.startsWith("[" + marker + "]"));
    const image = token.type === "image" || restore;
    if (
      image &&
      !reverse &&
      !/\.(png|jpe?g|gif|webp)$/i.test(markdownPath(href)?.steps.at(-1))
    )
      return;
    const match = /^!?\[[\s\S]*?\]\(\s*<?/.exec(token.raw);
    if (!match || !token.raw.startsWith(href, match[0].length)) return;
    const from = pos + match[0].length;
    if (!keys.has(href) && keys.size < 100) keys.set(href, keys.size);
    edits.push({ pos, from, href, image, restore });
  }
  scan(marked.lexer(text), text, 0);
  const targets = keys.size ? await lookup([...keys.keys()]) : [];
  let changed = 0;
  const parts = [];
  let cursor = 0;
  for (const { pos, from, href, image, restore } of edits) {
    const target = targets[keys.get(href)];
    if (!target) continue;
    if (
      image &&
      (reverse
        ? !/\.(png|jpe?g|gif|webp)$/i.test(markdownPath(target)?.steps.at(-1))
        : !target.startsWith(origin + "/file/"))
    )
      continue;
    if (image && !reverse) {
      const space = text[pos + 2] === "]" ? "" : " ";
      parts.push(
        text.slice(cursor, pos),
        "[" + marker + space,
        text.slice(pos + 2, from),
        target,
      );
    } else if (restore) {
      const label = pos + 1 + marker.length;
      parts.push(
        text.slice(cursor, pos),
        "![",
        text.slice(label + (text[label] === " " ? 1 : 0), from),
        target,
      );
    } else parts.push(text.slice(cursor, from), target);
    cursor = from + href.length;
    changed++;
  }
  parts.push(text.slice(cursor));
  return { text: parts.join(""), changed, missing: edits.length - changed };
}

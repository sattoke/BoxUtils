import { marked } from "./vendor/marked.esm.js";

// Locate only Markdown link destinations. Re-rendering the parsed document
// would also change whitespace, code fences and unsupported syntax.
export async function convertLinks(text, origin, reverse, lookup) {
  const edits = [];
  const keys = new Map();
  function scan(tokens, source, offset) {
    let cursor = 0;
    for (const token of tokens) {
      if (!token.raw) continue;
      const pos = source.indexOf(token.raw, cursor);
      if (pos < 0) continue;
      cursor = pos + token.raw.length;
      if (token.type === "link") record(token, offset + pos);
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
    const match = /^\[[\s\S]*?\]\(\s*<?/.exec(token.raw);
    if (!match || !token.raw.startsWith(href, match[0].length)) return;
    const from = pos + match[0].length;
    if (!keys.has(href) && keys.size < 100) keys.set(href, keys.size);
    edits.push({ from, href });
  }
  scan(marked.lexer(text), text, 0);
  const targets = keys.size ? await lookup([...keys.keys()]) : [];
  let changed = 0;
  const parts = [];
  let cursor = 0;
  for (const { from, href } of edits) {
    const target = targets[keys.get(href)];
    if (!target) continue;
    parts.push(text.slice(cursor, from), target);
    cursor = from + href.length;
    changed++;
  }
  parts.push(text.slice(cursor));
  return { text: parts.join(""), changed, missing: edits.length - changed };
}

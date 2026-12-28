import { Marked } from "./vendor/marked.esm.js";

export const parser = new Marked({
  extensions: [
    {
      name: "footnoteDef",
      level: "block",
      start(src) {
        return src.match(/(?:^|\n) {0,3}\[\^[^\]\s]+\]:/)?.index;
      },
      tokenizer(src) {
        const match =
          /^ {0,3}\[\^([^\]\s]+)\]:[ \t]*([^\n]*(?:\n(?: {4}|\t)[^\n]*)*)(?:\n|$)/.exec(
            src,
          );
        if (match)
          return {
            type: "footnoteDef",
            raw: match[0],
            key: match[1],
            tokens: this.lexer.inline(match[2].replace(/\n(?: {4}|\t)/g, " ")),
          };
      },
    },
    {
      name: "footnoteRef",
      level: "inline",
      start(src) {
        return src.indexOf("[^");
      },
      tokenizer(src) {
        const match = /^\[\^([^\]\s]+)\](?!\()/.exec(src);
        if (match) return { type: "footnoteRef", raw: match[0], key: match[1] };
      },
    },
    {
      name: "math",
      level: "block",
      start(src) {
        return src.match(/(?:^|\n) *\$\$/)?.index;
      },
      tokenizer(src) {
        const m = /^ {0,3}\$\$([^$][\s\S]*?)\$\$[ \t]*(?:\n|$)/.exec(src);
        if (m) return { type: "math", raw: m[0], text: m[1].trim() };
      },
    },
    {
      name: "inlineMath",
      level: "inline",
      start(src) {
        return src.indexOf("$");
      },
      tokenizer(src) {
        // Keep delimiters inside a code span separate from adjacent prices.
        const m = /^([$]{1,2})(?!\$)((?:\\[^\n]|[^$`\\\n])+?)\1(?![\d$])/.exec(
          src,
        );
        if (!m) return;
        const text = m[2].trim();
        if (!text || (m[1] === "$" && /^\s/.test(m[2]) !== /\s$/.test(m[2])))
          return;
        return { type: "inlineMath", raw: m[0], text };
      },
    },
  ],
});

// Keep parsing and layout work off the reader thread. A stuck job must not
// prevent the remaining document from being read.
export function formatting() {
  return Boolean(worker || jobs.length);
}
let worker;
const jobs = [];
let timer;
function next() {
  clearTimeout(timer);
  if (!jobs.length) {
    worker?.terminate();
    worker = null;
    return;
  }
  const { lang, text, node, apply } = jobs.shift();
  if (!node.isConnected) return next();
  worker ??= new Worker(new URL("./vendor/reader-worker.js", import.meta.url));
  const active = worker;
  function done(result) {
    if (active !== worker) return;
    try {
      if (result && node.isConnected) apply(result);
    } finally {
      next();
    }
  }
  function stop() {
    if (active !== worker) return;
    worker.terminate();
    worker = null;
    next();
  }
  worker.onmessage = (e) => done(e.data);
  worker.onerror = stop;
  timer = setTimeout(stop, 2500);
  const scheme = getComputedStyle(document.documentElement).colorScheme;
  const dark =
    scheme === "dark" ||
    (scheme !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
  worker.postMessage({ lang, text, dark });
}
window.addEventListener(
  "pagehide",
  () => {
    jobs.length = 0;
    clearTimeout(timer);
    worker?.terminate();
    worker = null;
  },
  { once: true },
);

export function format(node, lang, text, diagram) {
  if (
    !lang ||
    !text ||
    text.length >
      (lang === "mermaid"
        ? 12000
        : lang === "math" || lang === "inlineMath"
        ? 4096
        : 50000) ||
    jobs.length >= 500
  )
    return;
  jobs.push({
    node,
    lang,
    text,
    apply(result) {
      if (lang === "mermaid") return diagram(result);
      const math = lang === "math" || lang === "inlineMath";
      const doc = new DOMParser().parseFromString(
        math
          ? result
          : '<code xmlns="http://www.w3.org/1999/xhtml">' + result + "</code>",
        "application/xml",
      );
      const root = doc.documentElement;
      if (math) {
        if (
          root.localName !== "math" ||
          [root, ...root.querySelectorAll("*")].some(
            (el) =>
              el.namespaceURI !== "http://www.w3.org/1998/Math/MathML" ||
              !/^m[a-z]+$/.test(el.localName),
          )
        )
          return;
        for (const el of [root, ...root.querySelectorAll("*")]) {
          for (const a of [...el.attributes])
            if (
              !/^(display|mathvariant|stretchy|fence|accent|columnalign|rowalign|linethickness|displaystyle|form|scriptlevel|separator|largeop|movablelimits|lspace|rspace|width|height|depth|minsize|maxsize)$/.test(
                a.name,
              )
            )
              el.removeAttribute(a.name);
        }
        node.replaceChildren(document.importNode(root, true));
      } else {
        if (
          root.localName !== "code" ||
          [...root.querySelectorAll("*")].some(
            (el) =>
              el.localName !== "span" ||
              [...el.attributes].some((a) => a.name !== "class"),
          ) ||
          root.textContent !== text
        )
          return;
        node.replaceChildren(
          ...Array.from(root.childNodes, (n) => document.importNode(n, true)),
        );
      }
    },
  });
  if (!worker && jobs.length === 1) queueMicrotask(next);
}

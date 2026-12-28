import temml from "temml";
import hljs from "highlight.js/lib/common";

// All inputs are untrusted. Return only data, never executable markup.
self.onmessage = async ({ data: { lang, text, dark } }) => {
  let result = null;
  try {
    if (lang === "mermaid") {
      if (!self.drawDiagram) importScripts("reader-mermaid.js");
      result = await self.drawDiagram(text, dark);
    } else if (lang === "math" || lang === "inlineMath") {
      result = temml.renderToString(text, {
        xml: true,
        displayMode: lang === "math",
        trust: false,
        throwOnError: true,
        maxExpand: 300,
      });
    } else if (hljs.getLanguage(lang)) {
      result = hljs.highlight(text, { language: lang }).value;
    }
  } catch {
    // Keep the original text on syntax errors.
  } finally {
    self.postMessage(result);
  }
};

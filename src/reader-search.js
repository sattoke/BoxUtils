// CSS highlights keep links, code spans and the original source intact.
export function setupSearch(article, raw) {
  const get = (id) => document.getElementById(id);
  const query = get("query"),
    pop = get("search"),
    count = get("count");
  get("find").textContent = query.placeholder =
    chrome.i18n.getMessage("mdSearch");
  query.setAttribute("aria-label", query.placeholder);
  get("prev").setAttribute("aria-label", chrome.i18n.getMessage("mdPrevious"));
  get("next").setAttribute("aria-label", chrome.i18n.getMessage("mdNext"));
  get("closeSearch").setAttribute(
    "aria-label",
    chrome.i18n.getMessage("close"),
  );
  get("closeSearch").onclick = () => pop.hidePopover();
  let results = [],
    lastTerm = "",
    index = 0,
    timer;
  function show(delta) {
    index = results.length
      ? (index + delta + results.length) % results.length
      : 0;
    count.textContent = results.length
      ? index +
        1 +
        " / " +
        results.length +
        (results.length === 5000 ? "+" : "")
      : "0 / 0";
    CSS.highlights.delete("current");
    const match = results[index];
    if (!match) return;
    CSS.highlights.set("current", new Highlight(match));
    const start = match.startContainer.parentElement;
    start.scrollIntoView({ block: "nearest", inline: "nearest" });
    window.scrollBy(0, match.getBoundingClientRect().top - innerHeight / 2);
  }
  function update() {
    results = [];
    const term = query.value;
    if (lastTerm !== term) index = 0;
    lastTerm = term;
    if (term) {
      const root = raw.hidden ? article : raw;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const pattern = new RegExp(
        term.replace(/[.*+?^$\x7b\x7d()|[\]\\]/g, "\\$&"),
        "giu",
      );
      // Search a paragraph or code block as one string, even across styled spans.
      let block,
        nodes = [],
        value = "";
      function flush() {
        let i = 0,
          offset = 0;
        for (const match of value.matchAll(pattern)) {
          function point(pos) {
            while (i + 1 < nodes.length && pos > offset + nodes[i].length)
              offset += nodes[i++].length;
            return [nodes[i], pos - offset];
          }
          const range = new Range();
          range.setStart(...point(match.index));
          range.setEnd(...point(match.index + match[0].length));
          results.push(range);
          if (results.length >= 5000) break;
        }
        nodes = [];
        value = "";
      }
      for (let node; (node = walker.nextNode()); ) {
        if (!node.length || node.parentElement.closest("button")) continue;
        const parent = node.parentElement.closest(
          "p,li,pre,th,td,h1,h2,h3,h4,h5,h6,blockquote,div",
        );
        if (block !== parent) {
          flush();
          block = parent;
        }
        if (results.length >= 5000) break;
        nodes.push(node);
        value += node.data;
      }
      if (results.length < 5000) flush();
    }
    CSS.highlights.set("matches", new Highlight(...results));
    show(0);
  }
  function move(delta) {
    if (timer) {
      clearTimeout(timer);
      timer = null;
      const changed = lastTerm !== query.value;
      update();
      if (changed) return;
    }
    show(delta);
  }
  const observer = new MutationObserver(schedule);
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      update();
    }, 130);
  }
  query.oninput = schedule;
  query.onkeydown = (e) => {
    if (e.key === "Escape" && !e.isComposing) {
      e.preventDefault();
      pop.hidePopover();
      return;
    }
    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      move(e.shiftKey ? -1 : 1);
    }
  };
  get("prev").onclick = () => move(-1);
  get("next").onclick = () => move(1);
  pop.ontoggle = (e) => {
    if (e.newState === "open") {
      query.focus();
      query.select();
      update();
      observer.observe(article, { childList: true, subtree: true });
    } else {
      observer.disconnect();
      clearTimeout(timer);
      timer = null;
      results = [];
      CSS.highlights.delete("matches");
      CSS.highlights.delete("current");
    }
  };
}

"use strict";
(() => {
  if (window !== top || !/(^|\.)app\.box\.com$/.test(location.hostname)) return;
  const editor =
    ".MarkdownPreviewContent .MarkdownPreviewContent-editor .ProseMirror.ProseMirror-example-setup-style";
  const placeholder = 'span[data-image-placeholder][contenteditable="false"]';
  // A placeholder has no usable img.src. Only accept one complete raster path
  // shared by both accessible descriptions, excluding the visible label.
  function imagePath(node) {
    const label = node
      .querySelector(".markdown-editor-image-placeholder__label")
      ?.textContent.trim();
    const title = node.title;
    const prefix = label + " (";
    // Box prepends a localized status to the complete title in aria-label.
    if (
      !label ||
      title.length > 8192 ||
      !title.startsWith(prefix) ||
      !title.endsWith(")") ||
      !node.getAttribute("aria-label")?.endsWith(title)
    )
      return null;
    const raw = title.slice(prefix.length, -1);
    return /\.(?:png|gif|jpe?g|webp)(?:#.*)?$/i.test(raw) && markdownPath(raw)
      ? raw
      : null;
  }
  let settings = {},
    session,
    timer,
    generation = 0;
  function route() {
    return /^\/file\/\d+\/?$/.test(location.pathname) && !location.search
      ? location.pathname
      : null;
  }
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(scan, 140);
  }
  const discovery = new MutationObserver((records) => {
    if (session && !session.root.isConnected) stop();
    if (
      !session &&
      records.some((r) =>
        Array.from(r.addedNodes).some(
          (n) =>
            n.nodeType === 1 && (n.matches(editor) || n.querySelector(editor)),
        ),
      )
    )
      schedule();
  });
  function stop() {
    clearTimeout(timer);
    session?.close();
    session = null;
  }
  function navigate() {
    stop();
    discovery.disconnect();
    if (route() && (settings.images || settings.links)) {
      discovery.observe(document.body, { childList: true, subtree: true });
      schedule();
    }
  }
  async function reload() {
    const id = ++generation;
    stop();
    discovery.disconnect();
    const s = await chrome.storage.sync.get([
      "markdownImages",
      "markdownLinks",
    ]);
    if (generation !== id) return;
    settings = {
      images: s.markdownImages !== false,
      links: s.markdownLinks !== false,
    };
    navigate();
  }
  function scan() {
    const path = route();
    if (!path) return stop();
    const root = [...document.querySelectorAll(editor)].find(
      (n) => !n.querySelector(".cm-editor") && n.getClientRects().length,
    );
    if (session?.root !== root) stop();
    if (!root) return;
    session ??= bind(root, path);
    session.update();
  }
  function bind(root, path) {
    let port,
      seq = 0,
      closed = false;
    const pending = new Map(),
      records = new Map();
    const sheet = new CSSStyleSheet();
    const debug = (stage) => console.debug("[BoxUtils Markdown]", stage);
    debug("preview");
    const valid = () => !closed && path === route() && root.isConnected;
    function clear() {
      for (const done of pending.values()) done(null);
      pending.clear();
      port = null;
    }
    const near = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const r = records.get(entry.target);
          if (r && entry.isIntersecting && !r.started) {
            r.started = true;
            void apply(entry.target, r);
          }
        }
      },
      { rootMargin: "600px" },
    );
    function lookup(raw, image) {
      if (!port) {
        port = chrome.runtime.connect({ name: "markdown" });
        port.onDisconnect.addListener(clear);
        port.onMessage.addListener(({ id, result, reset }) => {
          if (reset) {
            void reload();
            return;
          }
          pending.get(id)?.(result);
          pending.delete(id);
        });
      }
      return new Promise((done) => {
        const id = ++seq;
        pending.set(id, done);
        port.postMessage({ id, raw, image, path });
      });
    }
    function draw() {
      if (!valid()) return;
      const rules = [];
      const seen = new Set();
      for (const [node, r] of records) {
        if (
          !r.width ||
          !r.blob ||
          !root.contains(node) ||
          node.title !== r.title
        )
          continue;
        if (seen.has(r.title)) continue;
        seen.add(r.title);
        // Generated selectors contain escaped attribute values only. No editor mutations.
        const selector =
          editor + " " + placeholder + '[title="' + CSS.escape(r.title) + '"]';
        rules.push(
          selector +
            "{display:flex!important;flex-direction:column!important;align-items:center!important;height:auto!important;max-height:none!important;padding:0!important;}",
          selector +
            '::before{content:"";display:block;width:min(100%,' +
            r.width +
            "px);aspect-ratio:" +
            r.width +
            "/" +
            r.height +
            ';background:center/contain no-repeat url("' +
            r.blob +
            '");}',
          selector +
            ">button," +
            selector +
            ">span:first-child{display:none!important;}",
        );
      }
      sheet.replaceSync(rules.join("\n"));
      if (rules.length && !document.adoptedStyleSheets.includes(sheet))
        document.adoptedStyleSheets.push(sheet);
    }
    async function apply(node, r) {
      try {
        const result = await lookup(r.raw, r.image);
        const current = () =>
          valid() &&
          root.contains(node) &&
          records.get(node) === r &&
          read(node) === r.raw;
        if (!current()) return;
        if (!result) {
          debug("unavailable");
          r.retry = Date.now() + 3000;
          return;
        }
        if (!r.image) {
          debug("link");
          r.url = result;
          return;
        }
        const bytes = Uint8Array.from(atob(result.base64), (c) =>
          c.charCodeAt(0),
        );
        r.blob = URL.createObjectURL(new Blob([bytes], { type: result.type }));
        const img = new Image();
        await new Promise((resolve, reject) => {
          img.onload = resolve;
          img.onerror = reject;
          img.src = r.blob;
        });
        if (img.naturalWidth * img.naturalHeight > 25000000)
          throw Error("dimensions");
        await img.decode();
        if (!current()) return;
        r.width = img.naturalWidth;
        r.height = img.naturalHeight;
        debug("image");
        draw();
      } catch {
        if (r.blob) URL.revokeObjectURL(r.blob);
        r.blob = null;
      }
    }
    function read(node) {
      if (node.localName === "a") return node.getAttribute("href");
      return imagePath(node);
    }
    function update() {
      if (!valid()) return;
      const nodes = new Set();
      if (settings.images)
        for (const n of root.querySelectorAll(placeholder)) nodes.add(n);
      if (settings.links)
        for (const n of root.querySelectorAll("a[href]")) nodes.add(n);
      for (const [node, r] of records) {
        if (
          nodes.has(node) &&
          !(r.retry <= Date.now()) &&
          r.raw === read(node) &&
          r.title === node.title
        )
          continue;
        if (r.blob) URL.revokeObjectURL(r.blob);
        near.unobserve(node);
        records.delete(node);
      }
      draw();
      for (const node of nodes) {
        if (records.has(node)) continue;
        const raw = read(node);
        if (!markdownPath(raw)) continue;
        debug("relative");
        const r = { raw, title: node.title, image: node.localName !== "a" };
        records.set(node, r);
        if (r.image) near.observe(node);
        else void apply(node, r);
      }
    }
    function click(event) {
      if (
        !event.isTrusted ||
        !valid() ||
        event.altKey ||
        event.button > 1 ||
        event.target.closest("button")
      )
        return;
      const node = event.target.closest("a");
      const r = records.get(node);
      if (!r?.url || read(node) !== r.raw) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.button === 1 ||
        node.target === "_blank"
      )
        window.open(r.url, "_blank", "noopener");
      else location.assign(r.url);
    }
    const observer = new MutationObserver(schedule);
    observer.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: [
        "href",
        "title",
        "aria-label",
        "data-image-placeholder",
      ],
    });
    for (const type of ["click", "auxclick"])
      root.addEventListener(type, click, true);
    return {
      root,
      update,
      close() {
        closed = true;
        observer.disconnect();
        near.disconnect();
        for (const type of ["click", "auxclick"])
          root.removeEventListener(type, click, true);
        port?.disconnect();
        clear();
        for (const r of records.values())
          if (r.blob) URL.revokeObjectURL(r.blob);
        records.clear();
        const i = document.adoptedStyleSheets.indexOf(sheet);
        if (i >= 0) document.adoptedStyleSheets.splice(i, 1);
      },
    };
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (
      (area === "sync" && (changes.markdownImages || changes.markdownLinks)) ||
      (area === "local" &&
        (changes.access_token || changes.clientId || changes.clientSecret))
    )
      void reload();
  });
  window.navigation?.addEventListener("currententrychange", navigate);
  window.addEventListener("popstate", navigate);
  window.addEventListener("pagehide", () => {
    generation++;
    stop();
    discovery.disconnect();
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) void reload();
  });
  void reload();
})();

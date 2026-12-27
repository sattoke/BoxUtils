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
  let outline,
    settings = {},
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
    outline?.close();
    outline = null;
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
  function previewRoot() {
    return [...document.querySelectorAll(editor)].find(
      (n) => !n.closest(".cm-editor") && n.getClientRects().length,
    );
  }
  function scan() {
    const path = route();
    if (!path) return stop();
    const root = previewRoot();
    if (session?.root !== root) stop();
    if (!root) return;
    session ??= bind(root, path);
    session.update();
  }
  // Keep the dialog outside ProseMirror and reuse the existing object URL.
  function showImage(record, label) {
    const host = document.createElement("div");
    const shadow = host.attachShadow({ mode: "open" });
    const css = new CSSStyleSheet();
    css.replaceSync(`
      dialog {color-scheme:light dark; color:CanvasText; background:Canvas;
        padding:0; border:0; border-radius:12px; box-shadow:0 16px 64px #0005;
        width: min(94vw, 1600px); height:90vh; font:14px system-ui;}
      dialog[open]{display:flex;flex-direction:column}
      dialog.maximized{width:100vw;height:100dvh;max-width:none;max-height:none;margin:0;border-radius:0}
      input{width:clamp(90px,17vw,240px);accent-color:#155bbf;cursor:pointer}
      output{min-width:5ch;text-align:right;font-variant-numeric:tabular-nums}
      dialog::backdrop{background:#080f1dcc}
      header{display:flex;align-items:center;gap:6px;padding:10px;flex-wrap:wrap}
      strong{flex:1;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;padding-inline:6px}
      button{font:inherit;cursor:pointer;background:transparent;color:inherit;border:0;border-radius:6px;padding:6px 10px}
      button:hover{background:color-mix(in srgb,CanvasText 10%,Canvas)}
      button[aria-pressed=true]{color:white;background:#155bbf}
      section{display:flex;min-height:0;flex:1;overflow:auto;overscroll-behavior:contain;background:color-mix(in srgb,CanvasText 5%,Canvas)}
      img{margin:auto;flex:none;cursor:zoom-in}
    `);
    shadow.adoptedStyleSheets = [css];
    const dialog = document.createElement("dialog");
    const header = document.createElement("header");
    const title = document.createElement("strong");
    const stage = document.createElement("section");
    const image = new Image();
    dialog.setAttribute("aria-label", label);
    title.textContent = image.alt = label;
    image.src = record.blob;
    header.append(title);
    const controls = [];
    const slider = document.createElement("input");
    slider.type = "range";
    slider.min = "1";
    slider.max = "800";
    slider.setAttribute("aria-label", chrome.i18n.getMessage("markdownZoom"));
    const output = document.createElement("output");
    let current = 100,
      fitting = true;
    function zoom(percent, pointer) {
      fitting = percent === 0;
      const area = stage.getBoundingClientRect();
      if (!area.width || !area.height) return;
      // Keep the same point under the cursor, or center on slider changes.
      const x = pointer?.clientX ?? area.left + area.width / 2;
      const y = pointer?.clientY ?? area.top + area.height / 2;
      const before = image.getBoundingClientRect();
      const u = before.width
        ? Math.min(1, Math.max(0, (x - before.left) / before.width))
        : 0.5;
      const v = before.height
        ? Math.min(1, Math.max(0, (y - before.top) / before.height))
        : 0.5;
      current = fitting
        ? 100 *
          Math.min(
            area.width / record.width,
            area.height / record.height,
            dialog.classList.contains("maximized") ? Infinity : 1,
          )
        : Math.min(Number(slider.max), Math.max(1, Math.round(percent)));
      if (fitting) slider.max = String(Math.max(800, Math.ceil(current * 2)));
      image.style.width = (record.width * current) / 100 + "px";
      image.style.height = (record.height * current) / 100 + "px";
      image.style.cursor = fitting ? "zoom-in" : "zoom-out";
      if (!fitting) {
        const after = image.getBoundingClientRect();
        stage.scrollBy(
          after.left + u * after.width - x,
          after.top + v * after.height - y,
        );
      }
      slider.value = String(Math.round(current));
      output.textContent =
        (current < 1 ? current.toFixed(2) : Math.round(current)) + "%";
      slider.setAttribute("aria-valuetext", output.textContent);
      for (const [button, value] of controls)
        button.setAttribute(
          "aria-pressed",
          String(value === (fitting ? 0 : current)),
        );
    }
    slider.oninput = () => zoom(slider.valueAsNumber);
    stage.addEventListener(
      "wheel",
      (event) => {
        if (!event.deltaY || event.ctrlKey || event.metaKey) return;
        event.preventDefault();
        event.stopPropagation();
        const step =
          event.deltaMode === 0 ? Math.min(1, Math.abs(event.deltaY) / 100) : 1;
        const delta = Math.max(1, Math.round(current * 0.1 * step));
        zoom(current - Math.sign(event.deltaY) * delta, event);
      },
      { passive: false },
    );
    image.onclick = (e) => zoom(fitting ? Math.max(200, current * 2) : 0, e);
    const resize = new ResizeObserver(() => {
      if (fitting) zoom(0);
    });
    for (const scale of [0, 100, 200]) {
      const button = document.createElement("button");
      button.textContent = scale
        ? scale + "%"
        : chrome.i18n.getMessage("markdownFit");
      button.onclick = () => zoom(scale);
      controls.push([button, scale]);
      header.append(button);
    }
    const maximize = document.createElement("button");
    maximize.textContent = chrome.i18n.getMessage("markdownMaximize");
    maximize.onclick = () => {
      const full = dialog.classList.toggle("maximized");
      maximize.textContent = chrome.i18n.getMessage(
        full ? "markdownRestore" : "markdownMaximize",
      );
      zoom(0);
    };
    header.append(slider, output, maximize);
    const close = document.createElement("button");
    close.textContent = chrome.i18n.getMessage("close");
    close.onclick = () => dialog.close();
    header.append(close);
    stage.append(image);
    dialog.append(header, stage);
    shadow.append(dialog);
    dialog.onclick = (e) => {
      if (e.target === dialog || e.target === stage) dialog.close();
    };
    dialog.onclose = () => {
      resize.disconnect();
      host.remove();
      record.dialog = null;
    };
    document.body.append(host);
    dialog.showModal();
    zoom(0);
    resize.observe(stage);
    record.dialog = dialog;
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
        rules.push(`
          ${selector}{
            display:block!important;box-sizing:border-box!important;
            width:min(100%,${r.width}px)!important;height:auto!important;
            min-width:0!important;min-height:0!important;max-height:none!important;
            background:transparent!important;border:none!important;box-shadow:none!important;
            padding:0!important;margin:0 auto!important;cursor:zoom-in!important;
          }
          ${selector}:is(a *){cursor:pointer!important}
          ${selector}::before{content:"";display:block;aspect-ratio:${r.width}/${r.height};
            background:center/contain no-repeat url("${r.blob}");}
          ${selector}>button,${selector}>span{display:none!important}
        `);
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
    function references() {
      const selectors = [];
      if (settings.images) selectors.push(placeholder);
      if (settings.links) selectors.push("a[href]");
      const refs = new Map();
      for (const node of root.querySelectorAll(selectors.join(","))) {
        if (node.closest(".cm-editor")) continue;
        const raw = read(node);
        if (markdownPath(raw))
          refs.set(node, { raw, image: node.localName !== "a" });
      }
      return refs;
    }
    let check;
    function inspect() {
      if (!valid() || !root.getClientRects().length) return false;
      check?.close();
      check = showMarkdownCheck(path, references(), reload);
      check.addEventListener(
        "close",
        (event) => {
          if (check === event.target) check = null;
        },
        { once: true },
      );
      return true;
    }
    function update() {
      if (!valid()) return;
      const refs = references();
      for (const [node, r] of records) {
        if (
          refs.get(node)?.raw === r.raw &&
          !(r.retry <= Date.now()) &&
          r.title === node.title
        )
          continue;
        if (r.blob) URL.revokeObjectURL(r.blob);
        r.dialog?.close();
        near.unobserve(node);
        records.delete(node);
      }
      draw();
      for (const [node, { raw, image }] of refs) {
        if (records.has(node)) continue;
        debug("relative");
        const r = { raw, title: node.title, image };
        records.set(node, r);
        if (r.image) near.observe(node);
        else void apply(node, r);
      }
    }
    // Keep native href and selection inside ProseMirror untouched.
    let dismiss;
    function contextMenu(event) {
      dismiss?.();
      if (
        !event.isTrusted ||
        event.shiftKey ||
        !valid() ||
        event.target.closest("button")
      )
        return;
      const link = event.target.closest("a");
      const record = records.get(link);
      if (!record?.url) return;
      const current = () =>
        valid() &&
        root.contains(link) &&
        records.get(link) === record &&
        read(link) === record.raw;
      if (!current()) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const host = document.createElement("div");
      const shadow = host.attachShadow({ mode: "open" });
      const style = new CSSStyleSheet();
      style.replaceSync(`
        [popover]{position:fixed;inset:auto;margin:0;padding:5px;max-width:calc(100vw - 26px);
          border:1px solid #8291a455;border-radius:10px;background:Canvas;color:CanvasText;
          color-scheme:light dark;font:14px/1.4 system-ui;box-shadow:0 6px 24px #0003}
        [popover]{width:310px;max-height:calc(100vh - 26px);overflow:auto;overflow-wrap:anywhere}
        header{font-weight:600;padding:6px 12px}
        section{margin:4px 0;padding:0 12px 10px;border-block:1px solid #8291a455}
        strong,small,footer{display:block;font-size:12px;opacity:.82}
        strong{margin:9px 0 2px}
        small{margin-top:4px}
        footer{margin-top:5px;border-top:1px solid #8291a455;padding:8px 12px 4px}
        a{color:LinkText;text-underline-offset:2px}
        button{box-sizing:border-box;text-decoration:none;display:flex;align-items:center;gap:9px;padding:9px 12px;border:0;border-radius:6px;
          width:100%;font:inherit;color:inherit;background:none;text-align:left;cursor:pointer}
        :is(button,a):is(:hover,:focus-visible){background:rgba(60,133,226,.16)}
      `);
      shadow.adoptedStyleSheets = [style];
      const panel = document.createElement("div");
      panel.popover = "auto";
      panel.setAttribute("role", "group");
      const heading = document.createElement("header");
      heading.textContent = chrome.i18n.getMessage("markdownLinkMenu");
      panel.setAttribute("aria-label", heading.textContent);
      const details = document.createElement("section");
      const pathLabel = document.createElement("strong");
      pathLabel.textContent = chrome.i18n.getMessage("markdownPathLabel");
      const path = document.createElement("div");
      path.dir = "auto";
      path.textContent = record.raw;
      const destination = document.createElement("strong");
      destination.textContent = chrome.i18n.getMessage("markdownDestination");
      const linkUrl = document.createElement("a");
      linkUrl.dir = "ltr";
      linkUrl.href = linkUrl.textContent = record.url;
      linkUrl.target = "_blank";
      linkUrl.rel = "noopener";
      const hint = document.createElement("small");
      hint.textContent = chrome.i18n.getMessage("markdownNativeBox");
      details.append(pathLabel, path, destination, linkUrl, hint);
      panel.append(heading, details);
      let timeout;
      const close = () => {
        clearTimeout(timeout);
        if (dismiss === close) dismiss = null;
        host.remove();
      };
      dismiss = close;
      panel.ontoggle = (e) => {
        if (e.newState === "closed") close();
      };
      // Keep the native link outside the editable Markdown.
      linkUrl.onclick = (e) => {
        if (!e.isTrusted || dismiss !== close || !current()) e.preventDefault();
        setTimeout(close, 0);
      };
      const open = document.createElement("button");
      open.textContent = chrome.i18n.getMessage("markdownOpenTab");
      addIcon(open, "external", 17);
      open.onclick = (e) => {
        if (!e.isTrusted || dismiss !== close || !current()) return close();
        window.open(record.url, "_blank", "noopener");
        close();
      };
      const copy = document.createElement("button");
      copy.textContent = chrome.i18n.getMessage("markdownCopyUrl");
      addIcon(copy, "pathCopy", 17);
      copy.onclick = async (e) => {
        if (!e.isTrusted || dismiss !== close || !current()) return close();
        try {
          await navigator.clipboard.writeText(record.url);
          copy.textContent = chrome.i18n.getMessage("copied");
          timeout = setTimeout(close, 800);
        } catch {
          copy.textContent = chrome.i18n.getMessage("copyError");
        }
      };
      const footer = document.createElement("footer");
      footer.textContent = chrome.i18n.getMessage("markdownNativeOriginal");
      panel.append(open, copy, footer);
      shadow.append(panel);
      document.body.append(host);
      panel.showPopover();
      panel.style.left =
        Math.max(
          4,
          Math.min(event.clientX, innerWidth - panel.offsetWidth - 6),
        ) + "px";
      panel.style.top =
        Math.max(
          4,
          Math.min(event.clientY, innerHeight - panel.offsetHeight - 6),
        ) + "px";
      open.focus({ preventScroll: true });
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
      if (!node) {
        const spot = event.target.closest(placeholder);
        const image = records.get(spot);
        if (
          event.button !== 0 ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey ||
          !image?.width ||
          !image.blob ||
          read(spot) !== image.raw
        )
          return;
        event.preventDefault();
        event.stopImmediatePropagation();
        showImage(
          image,
          spot.querySelector(".markdown-editor-image-placeholder__label")
            .textContent,
        );
        return;
      }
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
    root.addEventListener("contextmenu", contextMenu, true);
    const observer = new MutationObserver(() => {
      dismiss?.();
      check?.close();
      schedule();
    });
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
      inspect,
      close() {
        closed = true;
        check?.close();
        dismiss?.();
        root.removeEventListener("contextmenu", contextMenu, true);
        observer.disconnect();
        near.disconnect();
        for (const type of ["click", "auxclick"])
          root.removeEventListener(type, click, true);
        port?.disconnect();
        clear();
        for (const r of records.values()) {
          r.dialog?.close();
          if (r.blob) URL.revokeObjectURL(r.blob);
        }
        records.clear();
        const i = document.adoptedStyleSheets.indexOf(sheet);
        if (i >= 0) document.adoptedStyleSheets.splice(i, 1);
      },
    };
  }
  // Only observe the preview while this window's side panel is connected.
  chrome.runtime.onConnect.addListener((port) => {
    if (
      port.name !== "outline" ||
      port.sender.url !== chrome.runtime.getURL("src/outline.html")
    )
      return;
    let root,
      path,
      timer,
      scrollTimer,
      revision = 0,
      current = -1,
      headings = [];
    function position() {
      clearTimeout(scrollTimer);
      scrollTimer = null;
      if (!root?.isConnected || path !== route()) return;
      const index = markdownPosition(root, headings);
      if (index === current) return;
      current = index;
      port.postMessage({ current });
    }
    function scroll() {
      scrollTimer ??= setTimeout(position, 90);
    }
    const resize = new ResizeObserver(scheduleRefresh);
    function refresh() {
      clearTimeout(timer);
      const next = route() && previewRoot();
      const changed = next !== root || path !== route();
      if (changed) {
        observer.disconnect();
        resize.disconnect();
        root = next;
        path = route();
        if (root) {
          resize.observe(root);
          observer.observe(root, {
            subtree: true,
            childList: true,
            characterData: true,
            attributeFilter: ["hidden", "class", "style"],
          });
          // Detect removal of the preview without tracking edits in other panes.
          for (
            let parent = root.parentElement;
            parent;
            parent = parent.parentElement
          )
            observer.observe(parent, { childList: true });
        } else if (path) {
          observer.observe(document.body, { subtree: true, childList: true });
          for (const candidate of document.querySelectorAll(editor))
            resize.observe(candidate);
        }
      }
      const entries = root ? markdownHeadings(root) : [];
      if (
        !changed &&
        entries.length === headings.length &&
        entries.every(
          ({ node, text, level }, i) =>
            node === headings[i].node &&
            text === headings[i].text &&
            level === headings[i].level,
        )
      )
        return position();
      headings = entries;
      current = root ? markdownPosition(root, entries) : -1;
      port.postMessage({
        revision: ++revision,
        changed,
        current,
        headings: root
          ? entries.map(({ text, level }) => ({ text, level }))
          : null,
      });
    }
    function scheduleRefresh() {
      clearTimeout(timer);
      timer = setTimeout(refresh, 120);
    }
    const observer = new MutationObserver((records) => {
      if (root && !root.isConnected) return refresh();
      if (root) return scheduleRefresh();
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node.nodeType !== 1) continue;
          const candidate = node.matches(editor)
            ? node
            : node.querySelector(editor);
          if (candidate) {
            resize.observe(candidate);
            scheduleRefresh();
          }
        }
      }
    });
    port.onMessage.addListener((msg) => {
      const entry = headings[msg.index];
      if (
        msg.revision === revision &&
        entry &&
        path === route() &&
        root === previewRoot() &&
        root.contains(entry.node) &&
        entry.node.textContent.trim() === entry.text
      )
        markdownJump(entry.node);
    });
    function dispose() {
      clearTimeout(timer);
      clearTimeout(scrollTimer);
      observer.disconnect();
      resize.disconnect();
      window.removeEventListener("scroll", scroll, true);
      window.navigation?.removeEventListener("currententrychange", refresh);
      window.removeEventListener("pagehide", dispose);
      port.disconnect();
    }
    port.onDisconnect.addListener(dispose);
    window.addEventListener("pagehide", dispose);
    window.addEventListener("scroll", scroll, true);
    window.navigation?.addEventListener("currententrychange", refresh);
    refresh();
  });
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (
      sender.url !== chrome.runtime.getURL("src/popup.html") ||
      !["markdownTools", "markdownCheck", "markdownOutline"].includes(
        message.method,
      )
    )
      return;
    const path = route();
    const root = path && path === message.path && previewRoot();
    const check = Boolean(root && (settings.images || settings.links));
    if (message.method === "markdownTools")
      return respond(root ? { check } : null);
    if (!root) return respond(false);
    if (message.method === "markdownOutline") {
      outline?.close();
      outline = showMarkdownOutline(root);
      outline.addEventListener(
        "close",
        (event) => {
          if (outline === event.target) outline = null;
        },
        { once: true },
      );
      return respond(true);
    }
    if (!check) return respond(false);
    if (session?.root !== root) {
      stop();
      session = bind(root, path);
      schedule();
    }
    respond(session.inspect());
  });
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

"use strict";

// Capture before Box handles contextmenu. Keep the target in this document only.
const boxRowMenu = (() => {
  const menus =
    '[role="menu"], .bdl-Menu, .menu-list, .context-menu, [data-testid="context-menu"]';
  const rowSelector = "[data-resin-file_id], [data-resin-folder_id]";
  let current, mounted, stopWatching, expiration, pressed;

  function rowURL(row) {
    if (!row?.isConnected) return;
    const file = row.getAttribute("data-resin-file_id");
    const folder = row.getAttribute("data-resin-folder_id");
    if (!!file === !!folder || !/^\d+$/.test(file || folder)) return;
    return location.origin + "/" + (file ? "file/" + file : "folder/" + folder);
  }

  // Capture only an unmodified activation of the displayed Markdown name.
  // Row selection, rename actions and modifier clicks remain under Box control.
  let readMarkdown = false;
  chrome.storage.sync.get("markdownReader").then(({ markdownReader }) => {
    readMarkdown = markdownReader !== false;
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync" && changes.markdownReader)
      readMarkdown = changes.markdownReader.newValue !== false;
  });
  window.addEventListener(
    "click",
    (event) => {
      if (
        !readMarkdown ||
        !chrome.runtime?.id ||
        !event.isTrusted ||
        event.defaultPrevented ||
        event.button !== 0 ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.shiftKey ||
        !/^\/folder\/\d+\/?$/.test(location.pathname)
      )
        return;
      const target = event.target;
      if (
        !(target instanceof Element) ||
        target.closest(
          'input,textarea,select,label,.rename-btn,[contenteditable="true"],[role="menu"],[role="checkbox"],[aria-haspopup="menu"]',
        )
      )
        return;
      const row = target.closest(rowSelector);
      const linkUrl = rowURL(row);
      if (!linkUrl || !row.hasAttribute("data-resin-file_id")) return;
      const anchor = target.closest("a[href]");
      if (
        anchor &&
        (anchor.origin !== location.origin ||
          anchor.pathname.replace(/\/$/, "") !== new URL(linkUrl).pathname)
      )
        return;
      let name = target;
      while (name && name !== row) {
        if (
          [
            name.textContent,
            name.getAttribute("title"),
            name.getAttribute("aria-label"),
          ].some((value) => value && /\.md$/i.test(value.trim()))
        ) {
          event.preventDefault();
          event.stopImmediatePropagation();
          chrome.runtime
            .sendMessage({
              method: "boxRowAction",
              menuItemId: "mdRead",
              linkUrl,
            })
            .catch(() => {});
          return;
        }
        if (name.matches('button,a,[role="button"],[role="link"]')) return;
        name = name.parentElement;
      }
    },
    true,
  );

  function valid(target) {
    return (
      target &&
      target === current &&
      target.page === location.href &&
      performance.now() - target.time < 60000 &&
      (target.background ||
        (target.resolve ?? rowURL)(target.row) === target.url)
    );
  }

  function clear() {
    pressed = null;
    current?.anchor?.setAttribute("aria-expanded", "false");
    clearTimeout(expiration);
    stopWatching?.();
    mounted?.remove();
    mounted = current = null;
  }

  chrome.runtime.onMessage.addListener((request, sender, respond) => {
    if (request.method !== "boxRowTarget") return;
    respond(valid(current) ? current.url : null);
    clear();
  });

  function matchMenuColors(menu, panel, anchor) {
    // Box may use a light surface even when Chrome prefers dark mode.
    const item = anchor
      ? menu
      : menu.querySelector('[role="menuitem"], button, a') || menu;
    panel.style.color = getComputedStyle(item).color;
    for (let node = menu; node; node = node.parentElement) {
      const bg = getComputedStyle(node).backgroundColor;
      if (bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") {
        panel.style.backgroundColor = bg;
        return;
      }
    }
    panel.style.backgroundColor = "Canvas";
  }

  function attach(menu, target, anchor) {
    const host = document.createElement(menu.matches("ul,ol") ? "li" : "div");
    host.setAttribute("data-boxutils-menu", "");
    host.style.listStyle = "none";
    const container = document.createElement("div");
    host.append(container);
    const shadow = container.attachShadow({ mode: "open" });
    const css = `
      :host { display:block; font:14px/1.4 system-ui; color:inherit; }
      button { width:100%; padding:9px 14px; display:flex; align-items:center; gap:9px; border:0; background:none; font:inherit; color:inherit; cursor:pointer; text-align:left; overflow-wrap:anywhere; }
      button:hover,button:focus-visible {background:rgba(60,133,226,.16);}
      svg {flex:none}
      #trigger {border-top:1px solid #8291a455; font-weight:600}
      #trigger::after { content:"›"; margin-left:auto; font-size:18px; }
      [popover] { position:fixed; inset:auto; margin:0; padding:5px; width:min(260px,calc(100vw - 32px)); max-height:calc(100vh - 30px); overflow:auto; border:1px solid #899bb755; color-scheme:inherit; color:inherit; background:Canvas; border-radius:10px; box-shadow:0 6px 24px #0003; }
      hr {border:0;border-top:1px solid #8291a455;}
    `;
    const trigger = document.createElement("button");
    trigger.id = "trigger";
    trigger.type = "button";
    trigger.textContent = "BoxUtils";
    trigger.setAttribute("role", "menuitem");
    trigger.setAttribute("aria-haspopup", "menu");
    trigger.setAttribute("aria-expanded", "false");
    const panel = document.createElement("div");
    panel.popover = "manual";
    panel.setAttribute("role", "menu");
    panel.setAttribute("aria-label", "BoxUtils");
    // Constructed styles also work when the page disallows inline styles.
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    shadow.adoptedStyleSheets = [sheet];
    shadow.append(trigger, panel);
    mounted = host;
    if (anchor) {
      host.style.position = "fixed";
      trigger.style.display = "none";
      document.body.append(host);
    } else {
      target.menu = menu;
      menu.append(host);
    }
    for (const name of ["pointerdown", "mousedown", "click"])
      host.addEventListener(name, (e) => e.stopPropagation());
    let openTimer,
      closeTimer,
      generation = 0;
    const close = () => {
      clearTimeout(openTimer);
      clearTimeout(closeTimer);
      generation++;
      if (panel.matches(":popover-open")) panel.hidePopover();
      trigger.setAttribute("aria-expanded", "false");
    };
    const open = async (focus) => {
      clearTimeout(openTimer);
      clearTimeout(closeTimer);
      if (panel.matches(":popover-open")) {
        if (focus) panel.querySelector("button").focus({ preventScroll: true });
        return;
      }
      const attempt = ++generation;
      if (current !== target) return;
      if (!valid(target)) return clear();
      const actions = await chrome.runtime
        .sendMessage({ method: "boxRowMenu", linkUrl: target.url })
        .catch(() => null);
      if (
        attempt !== generation ||
        !actions ||
        !host.isConnected ||
        !valid(target)
      )
        return;
      panel.replaceChildren();
      for (const item of actions) {
        if (item.type === "separator") {
          panel.append(document.createElement("hr"));
          continue;
        }
        const button = document.createElement("button");
        button.type = "button";
        button.setAttribute("role", "menuitem");
        button.textContent = item.title;
        if (typeof addIcon === "function") addIcon(button, item.icon, 17);
        button.onclick = (e) => {
          if (!e.isTrusted || !valid(target)) return;
          chrome.runtime
            .sendMessage({
              method: "boxRowAction",
              linkUrl: target.url,
              menuItemId: item.id,
            })
            .catch(() => {});
          close();
          clear();
        };
        panel.append(button);
      }
      const rect = (anchor ?? trigger).getBoundingClientRect();
      matchMenuColors(
        menu.matches("a") ? menu.parentElement : menu,
        panel,
        anchor,
      );
      panel.showPopover();
      const top = anchor
        ? rect.bottom + panel.offsetHeight + 8 <= innerHeight
          ? rect.bottom + 4
          : rect.top - panel.offsetHeight - 4
        : rect.top;
      const x = anchor
        ? rect.right - panel.offsetWidth
        : rect.right + panel.offsetWidth + 8 <= innerWidth
        ? rect.right + 4
        : rect.left - panel.offsetWidth - 4;
      panel.style.left =
        Math.max(6, Math.min(x, innerWidth - panel.offsetWidth - 6)) + "px";
      panel.style.top =
        Math.max(6, Math.min(top, innerHeight - panel.offsetHeight - 6)) + "px";
      (anchor ?? trigger).setAttribute("aria-expanded", "true");
      if (focus) panel.querySelector("button").focus({ preventScroll: true });
    };
    trigger.onpointerenter = (event) => {
      if (!event.isTrusted || event.pointerType === "touch") return;
      clearTimeout(closeTimer);
      openTimer = setTimeout(() => open(false), 120);
    };
    for (const node of anchor ? [] : [trigger, panel]) {
      node.onpointerleave = (event) => {
        if (event.pointerType === "touch") return;
        clearTimeout(openTimer);
        clearTimeout(closeTimer);
        closeTimer = setTimeout(close, 260);
      };
    }
    panel.onpointerenter = () => clearTimeout(closeTimer);
    trigger.onclick = (event) => {
      if (event.isTrusted) open(true);
    };
    trigger.onkeydown = (event) => {
      if (!event.isTrusted || event.key !== "ArrowRight") return;
      event.preventDefault();
      event.stopPropagation();
      open(true);
    };
    if (anchor) open(true);
    panel.onkeydown = (e) => {
      if (!["Escape", "ArrowDown", "ArrowUp", "ArrowLeft"].includes(e.key))
        return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape" || e.key === "ArrowLeft") {
        close();
        if (anchor) clear();
        (anchor ?? trigger).focus();
        return;
      }
      const buttons = [...panel.querySelectorAll("button")];
      buttons[
        (buttons.indexOf(e.target) +
          (e.key === "ArrowUp" ? -1 : 1) +
          buttons.length) %
          buttons.length
      ].focus();
    };
  }

  function watch(target, x, y) {
    // Only consider a menu opened close to this click, never unrelated toolbars.
    const find = () => {
      if (!valid(target)) return stop();
      for (const menu of document.querySelectorAll(menus)) {
        const rect = menu.getBoundingClientRect();
        if (
          !rect.width ||
          !rect.height ||
          getComputedStyle(menu).visibility === "hidden" ||
          x < rect.left - 48 ||
          x > rect.right + 48 ||
          y < rect.top - 48 ||
          y > rect.bottom + 48 ||
          !menu.querySelector('[role="menuitem"],li,button,a')
        )
          continue;
        stop();
        attach(menu, target);
        return;
      }
    };
    const observer = new MutationObserver(find);
    const timer = setTimeout(stop, 1500);
    function stop() {
      clearTimeout(timer);
      observer.disconnect();
      stopWatching = null;
    }
    stopWatching = stop;
    observer.observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["aria-hidden", "hidden", "class", "style"],
    });
  }

  // On Windows, Box can dismiss its menu between right-button down and
  // contextmenu. Resolve the hit before dismissal, including the backdrop
  // covering the original row. Never take an unrelated row from behind it.
  function hit(event) {
    const row = event.target.closest?.(rowSelector);
    const url = rowURL(row);
    if (url) return { row, url };
    // An unrecognized list item is not the folder background.
    if (row || event.target.closest?.(".table-row,[role=row]"))
      return { invalid: true };
    if (!valid(current) || !current.menu?.isConnected) return;
    if (current.menu.contains(event.target)) return current;
    const beneath = document
      .elementsFromPoint(event.clientX, event.clientY)
      .find((node) => node.matches(rowSelector));
    if (beneath && beneath === current.row) return current;
    if (beneath) return { invalid: true };
  }

  window.addEventListener(
    "pointerdown",
    (event) => {
      if (!event.isTrusted) return;
      if (event.button !== 2) {
        if (!mounted?.contains(event.target)) clear();
        return;
      }
      pressed = {
        target: hit(event),
        x: event.clientX,
        y: event.clientY,
        time: performance.now(),
      };
    },
    true,
  );

  window.addEventListener(
    "contextmenu",
    (event) => {
      if (!event.isTrusted) return;
      const down = pressed;
      pressed = null;
      const samePress =
        down &&
        performance.now() - down.time < 2000 &&
        Math.hypot(event.clientX - down.x, event.clientY - down.y) < 8;
      const target = (samePress && down.target) || hit(event);
      if (target === current && valid(current)) return;
      clear();
      if (!location.pathname.startsWith("/folder/") || target?.invalid) return;
      if (target && rowURL(target.row) !== target.url) return;
      // Only a fresh click on empty space can select the folder. An expired
      // or recycled file row must never silently resolve to its parent.
      current = {
        background: !target,
        url: target?.url ?? location.href,
        row: target?.row,
        time: performance.now(),
        page: location.href,
      };
      expiration = setTimeout(clear, 60000);
      if (target) watch(current, event.clientX, event.clientY);
    },
    true,
  );
  window.navigation?.addEventListener("currententrychange", () => {
    if (current && current.page !== location.href) clear();
  });
  window.addEventListener("pagehide", clear);
  window.addEventListener("popstate", clear);
  function openForButton(row, url, anchor, resolve) {
    clear();
    current = {
      row,
      url,
      anchor,
      resolve,
      time: performance.now(),
      page: location.href,
    };
    expiration = setTimeout(clear, 60000);
    attach(row, current, anchor);
  }
  function closeButtonMenu() {
    if (current?.anchor) clear();
  }
  window.addEventListener(
    "scroll",
    (event) => {
      if (current?.anchor && !mounted?.contains(event.target)) clear();
    },
    true,
  );
  return {
    rowURL,
    openForButton,
    closeButtonMenu,
    get buttonRow() {
      return current?.anchor ? current.row : null;
    },
  };
})();

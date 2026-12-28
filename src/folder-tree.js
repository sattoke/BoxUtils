"use strict";

function folderTree(msg) {
  const get = (id) => document.getElementById(id);
  const branches = get("branches"),
    status = get("treeStatus"),
    menu = get("actions");
  const root = { id: "0", name: msg("treeAll") };
  let base = root,
    favorites = [],
    accountKey,
    tab,
    source,
    selected,
    revision = 0;
  const expanded = new Set(),
    cache = new Map(),
    pending = new Set();
  const url = (id) => new URL("/folder/" + id, source).href;

  function request(action, id, index) {
    const port = chrome.runtime.connect({ name: "folderTree" });
    status.textContent = msg("treeLoading");
    return new Promise((resolve, reject) => {
      function finish({ result, error }) {
        pending.delete(cancel);
        port.disconnect();
        if (!pending.size) status.textContent = "";
        if (error) reject(new Error(error));
        else resolve(result);
      }
      const cancel = () => finish({ error: msg("operationError") });
      pending.add(cancel);
      port.onDisconnect.addListener(() => {
        void chrome.runtime.lastError;
        cancel();
      });
      port.onMessage.addListener(finish);
      port.postMessage({
        action,
        url: id ? url(id) : action === "account" ? url("0") : source,
        index,
      });
    });
  }
  function run(task) {
    const rev = revision;
    task(rev).catch((error) => {
      if (rev === revision) status.textContent = error.message;
    });
  }
  function stop() {
    revision++;
    for (const cancel of pending) cancel();
    for (const [id, item] of cache) if (!item.rows) cache.delete(id);
    menu.hidden = true;
    branches.replaceChildren();
    selected = null;
    source = null;
    status.textContent = "";
  }
  function load(id) {
    let item = cache.get(id);
    if (item && (!item.rows || Date.now() - item.time < 120000))
      return item.promise;
    item = {};
    cache.set(id, item);
    item.promise = request("children", id)
      .then((rows) => {
        item.rows = rows.sort((a, b) =>
          a.name.localeCompare(b.name, undefined, { numeric: true }),
        );
        item.time = Date.now();
      })
      .catch((error) => {
        if (cache.get(id) === item) cache.delete(id);
        throw error;
      });
    return item.promise;
  }
  async function toggle(folder) {
    const { id } = folder;
    if (expanded.delete(id)) return draw(id);
    expanded.add(id);
    draw(id);
    const rev = revision;
    try {
      await load(id);
    } catch (error) {
      if (rev === revision) expanded.delete(id);
      throw error;
    } finally {
      if (rev === revision) draw(id);
    }
  }
  function link(folder, depth, favorite = false) {
    const { id, name } = folder;
    const row = document.createElement("div");
    row.className = "branch";
    row.dataset.depth = depth;
    row.style.paddingInlineStart = depth * 15 + "px";
    if (!favorite) {
      const button = document.createElement("button");
      button.tabIndex = -1;
      button.setAttribute("aria-label", msg("mdToggle") + " " + name);
      button.setAttribute("aria-expanded", expanded.has(id));
      const item = cache.get(id);
      button.disabled = item?.rows?.length === 0;
      button.textContent = button.disabled
        ? ""
        : item && !item.rows
        ? "…"
        : expanded.has(id)
        ? "▾"
        : "▸";
      button.onclick = () => run(() => toggle(folder));
      row.append(button);
    }
    const anchor = document.createElement("a");
    anchor.href = url(id);
    anchor.title = anchor.textContent = name;
    if (favorite) anchor.prepend("★ ");
    else {
      anchor.dataset.id = id;
      addIcon(anchor, "folder", 16);
      if (id === selected) anchor.setAttribute("aria-current", "location");
    }
    function open(newTab) {
      if (newTab) chrome.tabs.create({ url: anchor.href, active: false });
      else chrome.tabs.update(tab.id, { url: anchor.href });
    }
    anchor.onclick = (e) => {
      e.preventDefault();
      open(e.ctrlKey || e.metaKey || e.shiftKey);
    };
    anchor.onauxclick = (e) => {
      if (e.button === 1) {
        e.preventDefault();
        open(true);
      }
    };
    row.oncontextmenu = (e) => {
      e.preventDefault();
      showMenu(e, folder, open);
    };
    row.append(anchor);
    branches.append(row);
  }
  function draw(focusId) {
    const focused = document.activeElement.dataset.id;
    branches.replaceChildren();
    get("home").hidden = base === root;
    if (favorites.length) {
      const title = document.createElement("small");
      title.textContent = msg("treeFavorites");
      branches.append(title);
      for (const folder of favorites) link(folder, 0, true);
      branches.append(document.createElement("hr"));
    }
    const seen = new Set();
    function visit(folder, depth) {
      if (seen.has(folder.id)) return;
      seen.add(folder.id);
      link(folder, depth);
      if (expanded.has(folder.id))
        for (const child of cache.get(folder.id)?.rows ?? [])
          visit(child, depth + 1);
    }
    visit(base, 0);
    const id = focusId || focused;
    if (id) branches.querySelector('[data-id="' + id + '"]')?.focus();
  }
  function showMenu(event, folder, open) {
    const { id } = folder;
    menu.replaceChildren();
    const action = (label, fn) => {
      const button = document.createElement("button");
      button.textContent = label;
      button.onclick = () => {
        menu.hidden = true;
        run(async () => fn());
      };
      menu.append(button);
    };
    action(msg("treeOpen"), () => open(false));
    action(msg("treeTab"), () => open(true));
    action(msg("treeDrive"), () => request("openFolder", id));
    action(msg("folderList"), () => request("folderList", id));
    const pinned = favorites.some((f) => f.id === id);
    action(msg(pinned ? "treeRemove" : "treeAdd"), async () => {
      favorites = pinned
        ? favorites.filter((f) => f.id !== id)
        : [...favorites, folder];
      draw();
      await chrome.storage.local.set({ [accountKey]: favorites });
    });
    action(msg("treeBase"), () => {
      base = id === "0" ? root : folder;
      follow(true);
    });
    const token = revision;
    const point = event.currentTarget.getBoundingClientRect();
    function position() {
      menu.style.left =
        Math.max(
          4,
          Math.min(
            event.clientX || point.left,
            innerWidth - menu.offsetWidth - 4,
          ),
        ) + "px";
      menu.style.top =
        Math.max(
          4,
          Math.min(
            event.clientY || point.top,
            innerHeight - menu.offsetHeight - 4,
          ),
        ) + "px";
    }
    menu.hidden = false;
    position();
    menu.firstChild.focus();
    const first = menu.firstChild;
    chrome.storage.sync.get("copySettings").then(({ copySettings = [] }) => {
      if (token !== revision || menu.firstChild !== first || menu.hidden)
        return;
      copySettings.forEach((setting, index) => {
        if (!showInMenu(setting)) return;
        action(
          msg("treeCopy") +
            " · " +
            (setting.name || msg("copySetting", String(index + 1))),
          async () => {
            const data = await request("copy", id, index);
            if (token === revision)
              status.textContent = copyItems([data]) || msg("copied");
          },
        );
      });
      position();
    });
  }
  document.addEventListener("pointerdown", (e) => {
    if (!menu.contains(e.target)) menu.hidden = true;
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") menu.hidden = true;
  });
  menu.onfocusout = (e) => {
    if (!menu.contains(e.relatedTarget)) menu.hidden = true;
  };
  branches.onkeydown = (e) => {
    const links = [...branches.querySelectorAll("a")];
    const i = links.indexOf(e.target);
    if (i < 0 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const { id } = e.target.dataset;
    let next = {
      ArrowUp: i - 1,
      ArrowDown: i + 1,
      Home: 0,
      End: links.length - 1,
    }[e.key];
    if (id && ["ArrowLeft", "ArrowRight"].includes(e.key)) {
      const right = e.key === "ArrowRight";
      const toggle = e.target.previousSibling;
      if (!toggle.disabled && right !== expanded.has(id)) toggle.click();
      else if (right) {
        if (
          Number(links[i + 1]?.parentNode.dataset.depth) >
          Number(e.target.parentNode.dataset.depth)
        )
          next = i + 1;
      } else
        next = links.findLastIndex(
          (a, j) =>
            j < i &&
            Number(a.parentNode.dataset.depth) <
              Number(e.target.parentNode.dataset.depth),
        );
    } else if (next === undefined) return;
    e.preventDefault();
    links[next]?.focus();
  };
  function follow(onlyBase = false) {
    if (!source) return;
    const page = source;
    // stop() removes the focused link. Keep keyboard navigation in the tree
    // unless the user moves to another control while the path loads.
    const focus =
      !branches.childElementCount || branches.contains(document.activeElement);
    stop();
    source = page;
    run(async (rev) => {
      if (!accountKey) {
        const key = "treeFavorites." + (await request("account"));
        if (rev !== revision) return;
        const stored = await chrome.storage.local.get(key);
        if (rev !== revision) return;
        accountKey = key;
        favorites = stored[key] ?? [];
      }
      const pathname = new URL(source).pathname;
      const hasItem = /^\/(file|folder|notes)\/\d+(?:\/|$)/.test(pathname);
      const path =
        onlyBase || !hasItem
          ? [base]
          : pathname === "/folder/0"
          ? [root]
          : await request("path");
      if (rev !== revision) return;
      selected = onlyBase || !hasItem ? null : path.at(-1).id;
      const index = path.findIndex((f) => f.id === base.id);
      const route = index >= 0 ? path.slice(index) : [base];
      if (index < 0 && base === root) route.push(...path);
      draw();
      for (const folder of route) {
        expanded.add(folder.id);
        try {
          await load(folder.id);
        } catch (error) {
          if (rev === revision) {
            expanded.delete(folder.id);
            draw();
          }
          throw error;
        }
        if (rev !== revision || !expanded.has(folder.id)) return;
        draw();
      }
      const current =
        branches.querySelector("[aria-current]") ||
        branches.querySelector("[data-id]");
      current?.scrollIntoView({ block: "nearest" });
      if (focus && document.activeElement === document.body) current?.focus();
      if (index < 0 && base !== root) status.textContent = msg("treeOutside");
    });
  }
  get("home").textContent = msg("treeAll");
  get("home").onclick = () => {
    base = root;
    follow();
  };
  get("locate").textContent = msg("treeHere");
  get("locate").onclick = () => {
    base = root;
    follow();
  };
  get("reload").textContent = msg("treeReload");
  get("reload").onclick = () => {
    cache.clear();
    expanded.clear();
    follow();
  };
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.access_token || changes.clientId) {
      accountKey = null;
      favorites = [];
      base = root;
      expanded.clear();
      cache.clear();
      if (source) follow();
    } else if (accountKey && changes[accountKey] && source) {
      favorites = changes[accountKey].newValue ?? [];
      draw();
    }
  });
  return {
    stop,
    show(active, href) {
      tab = active;
      if (!href) {
        stop();
        status.textContent = msg("treeWait");
        return;
      }
      const parsed = new URL(href);
      href = parsed.origin + parsed.pathname;
      if (source === href) return;
      source = href;
      follow();
    },
  };
}

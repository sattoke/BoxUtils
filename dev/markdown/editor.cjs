// Run from BoxUtils. Builds a disposable MV3 test extension, with no live Box calls.
const { chromium, expect } = require("@playwright/test");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "bu-md-"));
async function main() {
  const manifest = JSON.parse(fs.readFileSync("manifest.json"));
  for (const item of ["src", "_locales", "icons"])
    fs.cpSync(item, path.join(root, item), { recursive: true });
  fs.writeFileSync(path.join(root, "manifest.json"), JSON.stringify(manifest));
  // Native side panels aren't Playwright pages. Report only a row count
  // from the disposable extension when the native panel is opened.
  fs.appendFileSync(
    path.join(root, "src/outline.js"),
    `
    new MutationObserver(() => {
      if (list.children.length) chrome.storage.session.set({
        panelCount:list.children.length, panelFocus:list.contains(document.activeElement)
      });
    }).observe(list, {childList:true});
  `,
  );
  const c = await chromium.launchPersistentContext("", {
    channel: "chromium",
    headless: true,
    args: ["--disable-extensions-except=" + root, "--load-extension=" + root],
  });
  try {
    const w = c.serviceWorkers()[0] || (await c.waitForEvent("serviceworker"));
    const samples = Object.fromEntries(
      fs
        .readdirSync(path.join(__dirname, "Project/images"))
        .map((name) => [
          name,
          fs.readFileSync(
            path.join(__dirname, "Project/images", name),
            "base64",
          ),
        ]),
    );
    await w.evaluate(async (samples) => {
      const paths = Object.keys(samples);
      globalThis.hits = {};
      globalThis.getAccessToken = async () => "";
      globalThis.fetch = async (url, options) => {
        if (options?.method && options.method !== "GET") throw Error();
        const u = new URL(url);
        if (u.origin !== "https://api.box.com") throw Error();
        const p = u.pathname;
        hits[p] = (hits[p] || 0) + 1;
        if (p === "/2.0/files/10")
          return Response.json({
            id: "10",
            name: "README.md",
            parent: { id: "30" },
            path_collection: { entries: [{ id: "0" }, { id: "30" }] },
          });
        if (p === "/2.0/folders/30/items")
          return Response.json({
            entries: [
              { type: "folder", name: "images", id: "31" },
              { type: "file", name: "notes.md", id: "32" },
              { type: "folder", name: "private", id: "33" },
              { type: "folder", name: "offline", id: "34" },
              ...(globalThis.addMissing
                ? [{ type: "file", name: "missing.md", id: "35" }]
                : []),
            ],
          });
        if (p === "/2.0/folders/33/items")
          return new Response(null, { status: 403 });
        if (p === "/2.0/folders/34/items") throw Error("offline");
        if (p === "/2.0/folders/31/items")
          return Response.json({
            entries: paths.map((name, i) => ({
              id: String(i + 100),
              name,
              type: "file",
            })),
          });
        const name = paths[Number(p.split("/")[3]) - 100];
        if (!name || !p.endsWith("/content")) throw Error();
        if (name === "alternate.png")
          await new Promise((done) => setTimeout(done, 500));
        return new Response(
          Uint8Array.from(atob(samples[name]), (x) => x.charCodeAt(0)),
        );
      };
    }, samples);
    await expect
      .poll(() =>
        c.pages().some((page) => page.url().endsWith("/src/options.html")),
      )
      .toBe(true);
    const options = c
      .pages()
      .find((page) => page.url().endsWith("/src/options.html"));
    await expect(options.locator("#markdown-images")).toBeChecked();
    await expect(options.locator("#markdown-links")).toBeChecked();
    await expect(options.locator("#markdown-updates")).toBeChecked();
    await expect(options.locator("#markdown-reader")).toBeChecked();
    const markdownTab = options.locator('.tab[data-i18n="markdown"]');
    await markdownTab.click();
    await expect(options.locator("#markdown-images")).toBeVisible();
    await expect(options.locator("#markdown-panel a")).toBeVisible();
    await options.locator("#markdown-updates").uncheck();
    await options.locator("#markdown-reader").uncheck();
    await expect(markdownTab).toHaveClass(/modified/);
    await expect(options.locator("#unsaved")).toBeVisible();
    await options.locator("#save").click();
    await expect(options.locator("#unsaved")).toBeHidden();
    await options.reload();
    await expect(options.locator("#markdown-reader")).not.toBeChecked();
    await expect(options.locator("#markdown-updates")).not.toBeChecked();
    const values = {
      markdownImages: false,
      markdownLinks: true,
      markdownReader: true,
      markdownUpdates: false,
    };
    expect(
      await options.evaluate(
        (data) => portableSettings(JSON.parse(JSON.stringify(data))),
        values,
      ),
    ).toEqual(values);
    const p = await c.newPage();
    const html = `<meta charset="utf-8"><div class="MarkdownPreviewContent"><div class="MarkdownPreviewContent-editor">
    <div class="ProseMirror" contenteditable="true"><div class="cm-editor"><div class="cm-content"><div class="cm-line">![BU-MD-D](images/architecture.png)</div></div></div></div>
    <div class="ProseMirror ProseMirror-example-setup-style" contenteditable="true" id="preview">
    <div class="cm-editor"><div class="cm-content"><h2>Code sample</h2><a href="./sample.md">sample</a></div></div>
    <p><span data-image-placeholder contenteditable="false" title="BU-MD-D (images/architecture.png)" aria-label="Image not loaded: BU-MD-D (images/architecture.png)"><span></span><span class="markdown-editor-image-placeholder__label">BU-MD-D</span><button>Load Image</button></span><img alt=""></p>
    <p><a id="file" href="./notes.md#heading">Notes</a><a href="./images/" id="folder">Folder</a><a href="https://example.org">outside</a></p>
    </div></div></div>`;
    await c.route("https://app.box.com/**", (r) =>
      r.fulfill({ contentType: "text/html", body: html }),
    );
    await p.goto("https://app.box.com/file/10");
    const spot = p.locator("[data-image-placeholder]");
    const visual = () =>
      spot.evaluate((n) => getComputedStyle(n, "::before").backgroundImage);
    const markup = () => p.locator(".MarkdownPreviewContent").innerHTML();
    await p
      .locator("#preview")
      .evaluate((n) =>
        n.insertAdjacentHTML(
          "beforeend",
          `<p id="extra"><a href="./missing.md">missing</a><a href="./missing.md">again</a><a href="#here">local</a><a href="private/item">denied</a><a href="offline/item">offline</a></p>`,
        ),
      );
    await expect.poll(visual).toContain("blob:");
    // Load the real popup while the Box tab remains the active tab.
    async function popup() {
      const tab = await c.newPage();
      await p.bringToFront();
      await tab.goto(new URL("popup.html", w.url()).href);
      return tab;
    }
    const checkButton = "#markdown-check";
    const report = p.getByRole("dialog", { name: /Markdown/ });
    async function inspect() {
      const tab = await popup();
      await expect(tab.locator(checkButton)).toBeVisible();
      if (process.env.MARKDOWN_POPUP_SHOT)
        await tab.locator("body").screenshot({
          path: process.env.MARKDOWN_POPUP_SHOT,
          caret: "initial",
        });
      await tab.locator(checkButton).dispatchEvent("click");
      await expect(report).toBeVisible();
      if (!tab.isClosed()) await tab.close();
    }
    const downloads = () =>
      w.evaluate(() =>
        Object.entries(hits).filter(([key]) => key.endsWith("/content")),
      );
    const beforeCheck = await downloads();
    await p.locator("#extra").evaluate((n) => {
      const missing = document
        .querySelector("[data-image-placeholder]")
        .cloneNode(true);
      missing.title = "missing (./images/missing.png)";
      missing.setAttribute("aria-label", "Image not loaded: " + missing.title);
      missing.querySelector(
        ".markdown-editor-image-placeholder__label",
      ).textContent = "missing";
      n.append(missing);
    });
    const checkMarkup = await markup();
    await inspect();
    await expect(report.locator("li")).toHaveCount(7);
    await expect(report.locator("li[data-state=mdFound]")).toHaveCount(3);
    await expect(report.locator("li[data-state=mdNotFound]")).toContainText([
      "./missing.md",
      "./images/missing.png",
    ]);
    await expect(report.locator("li[data-state=mdDenied]")).toContainText([
      "private/item",
    ]);
    await expect(report.locator("li[data-state=mdUnknown]")).toContainText([
      "offline/item",
    ]);
    await expect(report.locator("li").first()).not.toHaveAttribute(
      "data-state",
      "mdFound",
    );
    await expect(
      report.locator("li").filter({ hasText: "./missing.md" }),
    ).toContainText("×2");
    expect(await downloads()).toEqual(beforeCheck);
    if (process.env.MARKDOWN_REPORT_SHOT)
      await report.screenshot({
        path: process.env.MARKDOWN_REPORT_SHOT,
        caret: "initial",
      });

    await w.evaluate(() => (globalThis.addMissing = true));
    await report
      .getByRole("button", { name: /再チェック|Check again/ })
      .click();
    await expect(report.locator("li[data-state=mdFound]")).toHaveCount(4);
    await report
      .locator("li")
      .filter({ hasText: "./missing.md" })
      .locator("button")
      .click();
    await expect(report).toHaveCount(0);
    expect(await markup()).toBe(checkMarkup);
    await inspect();
    await p.locator("#extra").evaluate((n) => n.remove());
    await expect(report).toHaveCount(0);
    const original = await markup();
    await expect.poll(visual).toContain("blob:");
    expect(await markup()).toBe(original);
    await expect(spot.locator("button")).toBeHidden();
    await expect(
      spot.locator(".markdown-editor-image-placeholder__label"),
    ).toBeHidden();
    await expect(spot).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    const dialog = p.getByRole("dialog", { name: "BU-MD-D" });
    await spot.click();
    await expect(dialog).toBeVisible();
    const enlarged = dialog.locator("img");
    await dialog.getByRole("button", { name: "200%" }).click();
    await expect
      .poll(() => enlarged.evaluate((n) => n.width / n.naturalWidth))
      .toBe(2);
    await dialog.getByRole("button", { name: "100%" }).click();
    await expect
      .poll(() => enlarged.evaluate((n) => n.width / n.naturalWidth))
      .toBe(1);
    const maximize = dialog.getByRole("button", { name: /Maximize|最大化/ });
    await maximize.click();
    await expect
      .poll(() =>
        dialog.evaluate(
          (d) => d.clientWidth === innerWidth && d.clientHeight === innerHeight,
        ),
      )
      .toBe(true);
    await expect
      .poll(() => enlarged.evaluate((n) => n.width > n.naturalWidth))
      .toBe(true);
    const slider = dialog.getByRole("slider");
    await slider.fill("237");
    await expect(dialog.locator("output")).toHaveText("237%");
    await enlarged.hover();
    await p.mouse.wheel(0, -100);
    await expect(slider).toHaveValue("261");
    await p.mouse.wheel(0, 100);
    await expect(slider).toHaveValue("235");
    await dialog.getByRole("button", { name: /Restore|元に戻す/ }).click();
    await expect(maximize).toBeVisible();
    await expect(slider).toHaveValue("100");
    await p.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    expect(await markup()).toBe(original);
    const originalURL = await visual();
    const change = async (
      path,
      label = "BU-MD-D",
      status = "Image not loaded: ",
    ) =>
      spot.evaluate(
        (n, [path, label, status]) => {
          n.querySelector(
            ".markdown-editor-image-placeholder__label",
          ).textContent = label;
          n.title = label + " (" + path + ")";
          n.setAttribute("aria-label", status + n.title);
        },
        [path, label, status],
      );
    await change("./images/alternate.png", "BU-MD-A");
    await expect.poll(visual).toBe("none");
    await expect.poll(visual).toContain("blob:");
    await change("https://example.org/images/architecture.png");
    await expect.poll(visual).toBe("none");
    await change("./images/alternate.png", "BU-MD-A");
    await p.waitForTimeout(250);
    await change("./images/demo.webp", "図 (1)", "未読み込み: ");
    await expect.poll(visual).toContain("blob:");
    const next = await visual();
    expect(next).not.toBe(originalURL);
    await p.waitForTimeout(600);
    expect(await visual()).toBe(next);
    await change("./images/missing.png");
    await expect.poll(visual).toBe("none");
    await change("images/architecture.png");
    await expect.poll(visual).toContain("blob:");
    expect(await markup()).toBe(original);
    const settings = (images, links) =>
      w.evaluate(
        ([markdownImages, markdownLinks]) =>
          chrome.storage.sync.set({ markdownImages, markdownLinks }),
        [images, links],
      );
    await spot.click();
    await expect(dialog).toBeVisible();
    await settings(false, false);
    await expect(dialog).toHaveCount(0);
    await expect(spot.locator("button")).toBeVisible();
    await expect.poll(visual).toBe("none");
    const hits = () => w.evaluate(() => globalThis.hits);
    const disabledPopup = await popup();
    await expect(disabledPopup.locator("#markdown-outline")).toBeVisible();
    await expect(disabledPopup.locator(checkButton)).toBeHidden();
    await expect(disabledPopup.locator("#markdown-panel")).toBeVisible();
    await disabledPopup.close();
    const outlineButton = "#markdown-outline";
    const toc = p.getByRole("dialog", { name: /Markdown (目次|outline)/ });
    async function outline() {
      const tab = await popup();
      await expect(tab.locator(outlineButton)).toBeVisible();
      await tab.locator(outlineButton).dispatchEvent("click");
      await expect(toc).toBeVisible();
      if (!tab.isClosed()) await tab.close();
    }
    const callsBeforeToc = await hits();
    await outline();
    await expect(toc.locator("output")).toHaveText(
      /見出しがありません|No headings/,
    );
    await p.locator("#preview").evaluate((n) => {
      n.insertAdjacentHTML(
        "beforeend",
        `<section id="toc-fixture"><h1>プロジェクト設計書</h1>
        <h2>概要</h2><h3>目的と対象範囲</h3><h2>システム構成</h2>
        <h3>API <em>仕様</em></h3><h4>認証</h4><h2>運用</h2>
        <div style="height:150vh"></div><h3>認証</h3><h3 hidden>Hidden</h3><h4></h4></section>`,
      );
    });
    const rows = toc.locator("li:visible");
    await expect(rows).toHaveCount(8);
    const indent = (i) =>
      rows
        .nth(i)
        .locator("button")
        .evaluate((b) => parseInt(getComputedStyle(b).paddingInlineStart));
    expect(await indent(2)).toBeGreaterThan(await indent(1));
    expect(await indent(1)).toBe(await indent(3));
    if (process.env.MARKDOWN_OUTLINE_SHOT)
      await toc.screenshot({
        path: process.env.MARKDOWN_OUTLINE_SHOT,
        caret: "initial",
      });
    if (process.env.MARKDOWN_DARK_SHOT) {
      await p.emulateMedia({ colorScheme: "dark" });
      await toc.screenshot({
        path: process.env.MARKDOWN_DARK_SHOT,
        caret: "initial",
      });
      await p.emulateMedia({ colorScheme: "light" });
    }
    const beforeJump = await markup();
    const search = toc.getByRole("searchbox");
    await search.fill("no result");
    await expect(rows).toHaveCount(0);
    await search.fill("ａｐｉ");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("API 仕様");
    await search.fill("認証");
    await expect(rows).toHaveCount(2);
    await search.press("ArrowDown");
    await p.keyboard.press("ArrowDown");
    await expect(rows.last().locator("button")).toBeFocused();
    await p.keyboard.press("Enter");
    await expect(toc).toHaveCount(0);
    await expect(p.locator("#toc-fixture h3").nth(2)).toBeInViewport();
    expect(await markup()).toBe(beforeJump);
    await outline();
    await p
      .locator("#toc-fixture h1")
      .evaluate((n) => (n.textContent = "変更後"));
    await expect(rows.first()).toContainText("変更後");
    await p.locator("#toc-fixture").evaluate((n) => {
      n.insertAdjacentHTML("beforeend", "<h5>詳細</h5><h6>補足</h6>");
    });
    await expect(rows.last()).toContainText("H6");
    await expect(rows.last()).toContainText("補足");
    await p.keyboard.press("Escape");
    await expect(toc).toHaveCount(0);
    // Exercise the panel document in a background extension tab so the
    // simulated Box page stays active in headless Chromium.
    const panel = await c.newPage();
    await p.bringToFront();
    await panel.goto(new URL("outline.html", w.url()).href);
    const links = panel.locator("li:visible button:last-child");
    await expect(links).toHaveCount(10);
    await expect(panel.locator("[aria-current]")).toBeFocused();
    if (process.env.MARKDOWN_PANEL_SHOT) {
      await panel.setViewportSize({ width: 340, height: 530 });
      await panel.screenshot({ path: process.env.MARKDOWN_PANEL_SHOT });
    }
    await p.locator("#preview").evaluate((n) => (n.hidden = true));
    await expect(links).toHaveCount(0);
    await p.locator("#preview").evaluate((n) => (n.hidden = false));
    await expect(links).toHaveCount(10);
    await p.evaluate(() => window.scrollTo(0, 0));
    await expect(links.first()).toHaveAttribute("aria-current", "location");
    await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect(links.first()).not.toHaveAttribute("aria-current", "location");
    const query = panel.locator("input");
    await query.press("ArrowDown");
    await expect(links.first()).toBeFocused();
    await panel.keyboard.press("ArrowRight");
    await expect(links.nth(1)).toBeFocused();
    await panel.keyboard.press("ArrowLeft");
    await expect(links).toHaveCount(9);
    await panel.keyboard.press("ArrowDown");
    await expect(links.nth(2)).toBeFocused();
    await panel.keyboard.press("ArrowUp");
    await panel.keyboard.press("ArrowRight");
    await expect(links).toHaveCount(10);
    await panel.keyboard.press("ArrowRight");
    await expect(links.nth(2)).toBeFocused();
    await panel.keyboard.press("ArrowLeft");
    await expect(links.nth(1)).toBeFocused();
    await panel.keyboard.press("ArrowUp");
    await panel.keyboard.press("ArrowUp");
    await expect(query).toBeFocused();
    await panel.locator("[aria-expanded]").first().dispatchEvent("click");
    await expect(links).toHaveCount(1);
    await panel.locator("input").fill("認証");
    await expect(links).toHaveCount(2);
    await p.evaluate(() => window.scrollTo(0, 0));
    await query.press("ArrowDown");
    await panel.keyboard.press("ArrowDown");
    await expect(links.last()).toBeFocused();
    await panel.keyboard.press("Enter");
    await expect(p.locator("#toc-fixture h3").nth(2)).toBeInViewport();
    await panel.locator("input").fill("");
    await panel.locator("[aria-expanded]").first().dispatchEvent("click");
    await p
      .locator("#toc-fixture h1")
      .evaluate((n) => (n.textContent = "Live"));
    await expect(links.first()).toContainText("Live");
    await options.bringToFront();
    await expect(links).toHaveCount(0);
    await p.bringToFront();
    await expect(links).toHaveCount(10);
    await p.evaluate(() => history.pushState({}, "", "/folder/1"));
    await expect(links).toHaveCount(0);
    await p.evaluate(() => history.pushState({}, "", "/file/10"));
    await expect(links).toHaveCount(10);
    await panel.close();
    await w.evaluate(() => chrome.storage.session.remove("panelCount"));
    const launcher = await popup();
    await expect(launcher.locator("#markdown-panel")).toBeVisible();
    await launcher.evaluate(() =>
      document.querySelector("#markdown-panel").click(),
    );
    await expect
      .poll(() =>
        w.evaluate(
          async () =>
            (await chrome.runtime.getContexts({ contextTypes: ["SIDE_PANEL"] }))
              .length,
        ),
      )
      .toBe(1);
    await expect
      .poll(() =>
        w.evaluate(
          async () =>
            (await chrome.storage.session.get("panelCount")).panelCount,
        ),
      )
      .toBe(10);
    expect(
      await w.evaluate(
        async () => (await chrome.storage.session.get("panelFocus")).panelFocus,
      ),
    ).toBe(true);
    const toggleOutline = () =>
      w.evaluate(async () => {
        const [tab] = await chrome.tabs.query({
          active: true,
          lastFocusedWindow: true,
        });
        await runShortcut("toggle-outline", tab);
      });
    const panelCount = () =>
      w.evaluate(
        async () =>
          (await chrome.runtime.getContexts({ contextTypes: ["SIDE_PANEL"] }))
            .length,
      );
    await toggleOutline();
    await expect.poll(panelCount).toBe(0);
    // A direct worker.evaluate cannot grant the gesture needed to open.
    // Use the popup again and check that shortcut tracking follows it.
    const reopen = await popup();
    await expect(reopen.locator("#markdown-panel")).toBeVisible();
    await reopen.evaluate(() =>
      document.querySelector("#markdown-panel").click(),
    );
    await expect.poll(panelCount).toBe(1);
    // The panel context may exist before Chrome delivers onOpened.
    await expect.poll(() => w.evaluate(() => outlineWindows.size)).toBe(1);
    await toggleOutline();
    await expect.poll(panelCount).toBe(0);
    await outline();
    await p.evaluate(() => history.pushState({}, "", "/file/11"));
    await expect(toc).toHaveCount(0);
    await p.evaluate(() => history.pushState({}, "", "/file/10"));
    await p.locator("#toc-fixture").evaluate((n) => n.remove());
    expect(await hits()).toEqual(callsBeforeToc);
    const before = await hits();
    const baseline = await p.evaluate(() => document.adoptedStyleSheets.length);
    await change("./images/demo.gif");
    await p.waitForTimeout(400);
    expect(await hits()).toEqual(before);
    await settings(true, false);
    await expect.poll(visual).toContain("blob:");
    await inspect();
    await expect(report.locator("li")).toHaveCount(1);
    await expect(report.locator("li")).toContainText("demo.gif");
    await p.keyboard.press("Escape");
    await expect(report).toHaveCount(0);
    await settings(false, true);
    await expect.poll(visual).toBe("none");
    await inspect();
    await expect(report.locator("li")).toHaveCount(2);
    await settings(true, true);
    await expect(report).toHaveCount(0);
    await expect.poll(visual).toContain("blob:");
    await outline();
    await p.evaluate(() => {
      window.view = document.querySelector("#preview");
      view.remove();
    });
    await expect(toc).toHaveCount(0);
    const codePopup = await popup();
    await expect(codePopup.locator(outlineButton)).toBeHidden();
    await codePopup.close();
    await expect
      .poll(() => p.evaluate(() => document.adoptedStyleSheets.length))
      .toBe(baseline);
    await p.evaluate(() =>
      document.querySelector(".MarkdownPreviewContent-editor").append(view),
    );
    await expect.poll(visual).toContain("blob:");
    await p.evaluate(() => history.pushState({}, "", "/folder/31"));
    await expect.poll(visual).toBe("none");
    const folderPopup = await popup();
    await expect(folderPopup.locator(checkButton)).toBeHidden();
    await expect(folderPopup.locator(outlineButton)).toBeHidden();
    await folderPopup.close();
    await p.evaluate(() => history.pushState({}, "", "/file/10"));
    await expect.poll(visual).toContain("blob:");
    const menu = p.getByRole("group", {
      name: /BoxUtils (link menu|のリンクメニュー)/,
    });
    const right = { button: "right" };
    await c.grantPermissions(["clipboard-read", "clipboard-write"], {
      origin: "https://app.box.com",
    });
    await p.bringToFront();
    await p.locator("#file").click(right);
    await expect(menu).toBeVisible();
    await expect(menu.locator("header")).toContainText("BoxUtils");
    await expect(menu.locator("section strong")).toHaveText([
      /Relative path|相対パス/,
      /Destination|リンク先/,
    ]);
    await expect(menu.locator("footer")).toContainText("Shift");
    await expect(menu.locator("section div")).toHaveText("./notes.md#heading");
    await expect(menu.locator("section small")).toContainText("Chrome");
    const nativeLink = menu.getByRole("link");
    await expect(nativeLink).toHaveText("https://app.box.com/file/32#heading");
    await expect(nativeLink).toHaveAttribute(
      "href",
      "https://app.box.com/file/32#heading",
    );
    await nativeLink.click(right);
    await expect(menu).toBeVisible();
    await menu
      .getByRole("button", { name: /Copy link URL|リンク先の URL をコピー/ })
      .click();
    expect(await p.evaluate(() => navigator.clipboard.readText())).toBe(
      "https://app.box.com/file/32#heading",
    );
    await expect(menu).toHaveCount(0);
    expect(await markup()).toContain('href="./notes.md#heading"');
    await p.locator("#folder").click(right);
    const newTab = c.waitForEvent("page", { timeout: 3000 });
    await menu
      .getByRole("button", { name: /Open in new tab|新しいタブで開く/ })
      .click();
    const folder = await newTab;
    await folder.waitForURL("https://app.box.com/folder/31", { timeout: 3000 });
    await folder.close();
    await p.locator("#file").click({ ...right, modifiers: ["Shift"] });
    await expect(menu).toHaveCount(0);
    await p.locator("#file").click(right);
    await p.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await p.locator("#file").click(right);
    await p
      .locator("#file")
      .evaluate((a) => a.setAttribute("href", "./missing.md"));
    await expect(menu).toHaveCount(0);
    await p
      .locator("#file")
      .evaluate((a) => a.setAttribute("href", "./notes.md#heading"));
    await p.locator("a[href^='https:']").click(right);
    await expect(menu).toHaveCount(0);
    const opening = c.waitForEvent("page", { timeout: 3000 });
    await p.locator("#folder").click({ modifiers: ["Control"] });
    const tab = await opening;
    await tab.waitForURL("https://app.box.com/folder/31", { timeout: 3000 });
    await tab.close();
    await spot.evaluate((n) => document.querySelector("#file").append(n));
    await expect.poll(visual).toContain("blob:");
    await spot.click();
    await p.waitForURL("https://app.box.com/file/32#heading", {
      timeout: 3000,
    });
    await w.evaluate(async () => {
      await chrome.storage.session.remove("panelCount");
      const original = globalThis.fetch;
      globalThis.fetch = (url, options) =>
        new URL(url).pathname === "/2.0/files/10/content"
          ? new Response("# Document\n\n## Reader")
          : original(url, options);
    });
    const reader = await c.newPage();
    await reader.goto(
      new URL("reader.html?file=https%3A%2F%2Fapp.box.com%2Ffile%2F10", w.url())
        .href,
    );
    await reader.locator("#panel").click({ timeout: 5000 });
    await expect
      .poll(() =>
        w.evaluate(
          async () =>
            (await chrome.storage.session.get("panelCount")).panelCount,
        ),
      )
      .toBe(2);
    console.log(
      "MV3 editor isolation, images, links, edits, mode changes and options passed",
    );
  } finally {
    await c.close();
  }
}
main().finally(() => fs.rmSync(root, { recursive: true, force: true }));

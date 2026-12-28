const { test, expect, chromium } = require("@playwright/test");
const path = require("node:path");

async function withExtension(run, lang = "ja") {
  const root = process.env.BOXUTILS_TEST_ROOT || path.resolve(__dirname, "..");
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    headless: true,
    locale: lang,
    env: {
      ...process.env,
      LANG: lang === "ja" ? "ja_JP.UTF-8" : "en_US.UTF-8",
      LANGUAGE: lang,
    },
    args: [
      `--lang=${lang}`,
      `--disable-extensions-except=${root}`,
      `--load-extension=${root}`,
    ],
  });
  const errors = [];
  context.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  context.on("weberror", (event) => errors.push(event.error().stack));
  try {
    const worker =
      context.serviceWorkers()[0] ||
      (await context.waitForEvent("serviceworker"));
    await expect
      .poll(() =>
        worker.evaluate(
          async () =>
            (await chrome.storage.sync.get("initialized")).initialized,
        ),
      )
      .toBe(true);

    await context.route("https://app.box.com/**", (route) =>
      route.fulfill({ contentType: "text/html", body: "<body>Box</body>" }),
    );
    const page = await context.newPage();
    async function openPopup() {
      const popup = await context.newPage();
      await page.bringToFront();
      await popup.goto(new URL("popup.html", worker.url()).href);
      await popup.waitForFunction(
        () =>
          !document.querySelector("#open_file").disabled ||
          !document.querySelector("#notice").hidden,
      );
      return popup;
    }
    await run({ worker, page, openPopup });
  } finally {
    await context.close();
    expect(errors).toEqual([]);
  }
}

test("ポップアップからBoxのパスをコピーする", async () => {
  await withExtension(async ({ worker, page, openPopup }) => {
    await worker.evaluate(async () => {
      globalThis.calls = [];
      globalThis.getAccessToken = async () => "";
      globalThis.fetch = async (url) => {
        calls.push(url);
        const id = url.split("/").pop();
        const name = { 11: "議事録.boxnote", 22: "表.csv", 33: "資料" }[id];
        return Response.json({
          id,
          name,
          path_collection: {
            entries: [{ name: "All Files" }, { name: "共有" }],
          },
        });
      };
      await chrome.storage.sync.set({
        copySettings: [{ name: "Path", output: "${boxdrive_win}" }],
      });
    });
    for (const [resource, endpoint, name] of [
      ["notes/11", "files/11", "議事録.boxnote"],
      ["file/22", "files/22", "表.csv"],
      ["folder/33", "folders/33", "資料"],
    ]) {
      await page.goto("https://app.box.com/" + resource);
      await page.evaluate(() => {
        document.addEventListener("copy", () => {
          window.copied = document.activeElement.value;
        });
      });
      const popup = await openPopup();
      await popup.getByText("Path", { exact: true }).dispatchEvent("click");
      await expect
        .poll(() => page.evaluate(() => window.copied))
        .toBe("%USERPROFILE%\\Box\\共有\\" + name);
      await expect.poll(() => popup.isClosed()).toBe(true);
      expect(await worker.evaluate(() => calls.splice(0))).toEqual([
        "https://api.box.com/2.0/" + endpoint,
      ]);
    }
  });
});

test("低速な認証と API 通信、401 後の更新、連打と経過時間", async () => {
  await withExtension(async ({ worker, page, openPopup }) => {
    await page.goto("https://app.box.com/notes/11");
    await worker.evaluate(async () => {
      globalThis.requests = 0;
      const wait = () =>
        new Promise((resolve) => {
          globalThis.resume = resolve;
        });
      globalThis.getAccessToken = wait;
      globalThis.fetch = async () => {
        requests++;
        if (requests === 1) return new Response(null, { status: 401 });
        await wait();
        return {
          ok: true,
          json: async () => {
            await wait();
            return { name: "会議.boxnote" };
          },
        };
      };
      await chrome.storage.sync.set({
        copySettings: [{ name: "Name", output: "${file_name} ${file_name}" }],
      });
    });
    const popup = await openPopup();
    const button = popup.locator(".copy-type");
    await button.dispatchEvent("click");
    await expect(popup.locator("#status")).toContainText("トークンを取得");
    await button.dispatchEvent("click");
    await popup.locator("#open_file").dispatchEvent("click");
    await expect(popup.locator("#actions")).toHaveAttribute("inert", "");
    await popup.locator("summary").dispatchEvent("click");
    await expect(popup.locator("#history")).toBeVisible();
    for (const stage of [
      "トークンを取得",
      "トークンを更新",
      "API の応答を待",
      "応答を読み込",
    ]) {
      await expect(popup.locator("#status")).toContainText(stage);
      await expect(popup.locator("#history li").last()).toContainText("実行中");
      for (const id of ["#elapsed", "#total"]) {
        const clock = popup.locator(id);
        await expect(clock).not.toHaveText(await clock.textContent());
      }
      if (stage === "トークンを更新")
        await expect(popup.locator("#history")).toContainText("失敗 HTTP 401");
      await worker.evaluate(() => resume());
    }
    await expect.poll(() => popup.isClosed()).toBe(true);
    expect(await worker.evaluate(() => requests)).toBe(2);
  });
});

test("認証失敗、HTTP エラー、通信断の表示と同じ画面での再実行", async () => {
  await withExtension(async ({ worker, page, openPopup }) => {
    await page.goto("https://app.box.com/file/22");
    const popup = await openPopup();
    const run = () => popup.locator("#open_file").dispatchEvent("click");
    await run();
    await expect(popup.locator("#failure")).toContainText("認証設定");
    await worker.evaluate(() => {
      globalThis.getAccessToken = async () => "";
      globalThis.fetch = async () =>
        new Response("PRIVATE_BODY", { status: 503 });
    });
    await run();
    await expect(popup.locator("#failure")).toContainText("HTTP 503");
    await expect(popup.locator("#failure")).toContainText("API の応答");
    await expect(popup.locator("#progress")).not.toContainText("PRIVATE_BODY");
    await worker.evaluate(() => {
      globalThis.fetch = async () => {
        throw new Error("PRIVATE_ERROR");
      };
    });
    await run();
    await expect(popup.locator("#failure")).toContainText("通信環境");
    await expect(popup.locator("#progress")).not.toContainText("PRIVATE_ERROR");
    await expect(popup.locator("#history li").last()).toContainText("失敗");
    await expect(popup.locator("#actions")).not.toHaveAttribute("inert", "");
    await worker.evaluate(() => {
      globalThis.fetch = async () =>
        Response.json({
          name: "表.csv",
          path_collection: { entries: [] },
        });
      chrome.runtime.sendNativeMessage = async () => ({ success: true });
    });
    await run();
    await expect.poll(() => popup.isClosed()).toBe(true);
  });
});

test("ファイルとフォルダを開く各操作とヘルパーの失敗", async () => {
  await withExtension(async ({ worker, page, openPopup }) => {
    await page.goto("https://app.box.com/file/22");
    await worker.evaluate(() => {
      globalThis.getAccessToken = async () => "";
      globalThis.fetch = async () =>
        Response.json({
          name: "表.csv",
          path_collection: { entries: [] },
        });
      globalThis.sent = [];
      chrome.runtime.sendNativeMessage = async (_, message) => {
        if (message.method === "getStatus") return { status: "error" };
        sent.push(message);
        return { success: false };
      };
    });
    const popup = await openPopup();
    await popup.evaluate(() => {
      document.execCommand = () => {
        document.activeElement.value = "test.txt";
        return true;
      };
    });
    for (const suffix of ["", "_from_clipboard"]) {
      for (const type of ["folder", "file"]) {
        await popup.locator("#open_" + type + suffix).dispatchEvent("click");
        await expect(popup.locator("#failure")).toContainText("ヘルパーでパス");
        expect(await worker.evaluate(() => sent.shift())).toEqual({
          method: type === "file" ? "openFile" : "openFolder",
          path: suffix ? "test.txt" : "%USERPROFILE%\\Box\\表.csv",
        });
      }
    }
  });
});

test("コピー先との通信失敗と貼り付け失敗で閉じずに再操作できる", async () => {
  await withExtension(async ({ worker, page, openPopup }) => {
    await page.goto("https://app.box.com/file/22");
    await worker.evaluate(async () => {
      await chrome.storage.sync.set({
        copySettings: [{ name: "URL", output: "${url_simple}" }],
      });
      chrome.tabs.sendMessage = async () => {
        throw new Error("PRIVATE_ERROR");
      };
    });
    const popup = await openPopup();
    await popup.locator(".copy-type").dispatchEvent("click");
    await expect(popup.locator("#failure")).toContainText("コピー先のタブ");
    await expect(popup.locator("#progress")).not.toContainText("PRIVATE_ERROR");
    await popup.evaluate(() => {
      document.execCommand = () => false;
    });
    await popup.locator("#open_file_from_clipboard").dispatchEvent("click");
    await expect(popup.locator("#failure")).toContainText("パスをコピー");
    await expect(popup.locator("#history li").last()).toContainText("失敗");
    await expect(popup.locator("#history")).not.toContainText("コピー設定");
  });
});

test("Box 以外でもポップアップからオプションを開ける", async () => {
  await withExtension(async ({ worker, page, openPopup }) => {
    const url = new URL("options.html", worker.url()).href;
    await page.goto("data:text/html,Outside");
    const popup = await openPopup();
    for (const tab of page.context().pages()) {
      if (tab.url() === url) await tab.close();
    }
    const opened = page.context().waitForEvent("page");
    await popup.getByRole("button", { name: "オプション" }).click();
    const options = await opened;
    await expect(options).toHaveURL(url);
    await expect(options.locator("#setup")).toBeVisible();
  });
});

test("Box以外ではクリップボード操作のみ、検索結果ではURLコピーも利用できる", async () => {
  await withExtension(async ({ worker, page, openPopup }) => {
    await worker.evaluate(async () => {
      globalThis.authCalls = 0;
      globalThis.getAccessToken = async () => {
        authCalls++;
        throw new Error();
      };
      chrome.runtime.sendNativeMessage = async () => ({ success: true });
      await chrome.storage.sync.set({
        copySettings: [
          { name: "URL", output: "${url_simple}" },
          { name: "Path", output: "${url} ${boxdrive_win}" },
          { name: "Rich", output: "${url}", htmlOutput: "<b>${file_name}</b>" },
        ],
      });
    });
    await page.goto("data:text/html,Outside");
    const outside = await openPopup();
    await expect(outside.locator("#notice")).toContainText(
      "Boxのページではありません",
    );
    await expect(outside.locator("#message")).toBeHidden();
    for (const id of ["open_folder", "open_file", "name0", "name1"]) {
      const button = outside.locator("#" + id);
      await expect(button).toBeDisabled();
      await expect(button).toHaveAttribute(
        "title",
        /Boxのページではありません/,
      );
      await button.dispatchEvent("click");
    }
    await expect(outside.locator("#progress")).toBeHidden();
    await expect(outside.locator("#open_folder_from_clipboard")).toBeEnabled();
    await expect(outside.locator("#open_file_from_clipboard")).toBeEnabled();
    await outside.evaluate(() => {
      document.execCommand = () => {
        document.activeElement.value = "test.txt";
        return true;
      };
    });
    await outside.locator("#open_folder_from_clipboard").dispatchEvent("click");
    await expect.poll(() => outside.isClosed()).toBe(true);

    await page.goto("https://app.box.com/search?q=abc");
    await page.evaluate(() =>
      document.addEventListener("copy", () => {
        window.copied = document.activeElement.value;
      }),
    );
    const search = await openPopup();
    await expect(search.locator("#notice")).toContainText("一部の機能");
    await expect(search.locator("#open_file")).toBeDisabled();
    await expect(search.locator("#name1")).toBeDisabled();
    await expect(search.locator("#name2")).toBeDisabled();
    await expect(search.locator("#name0")).toBeEnabled();
    await search.locator("#name0").dispatchEvent("click");
    await expect
      .poll(() => page.evaluate(() => window.copied))
      .toBe("https://app.box.com/search");
    await expect.poll(() => search.isClosed()).toBe(true);

    await page.goto("https://app.box.com/notes/11");
    const supported = await openPopup();
    await expect(supported.locator("#notice")).toBeHidden();
    await expect(supported.locator("#name1")).toBeEnabled();
    await page.goto("https://app.box.com/search");
    await supported.locator("#name1").dispatchEvent("click");
    await expect(supported.locator("#failure")).toContainText("一部の機能");
    await page.goto("data:text/html,Outside");
    await supported.locator("#open_file").dispatchEvent("click");
    await expect(supported.locator("#failure")).toContainText(
      "Boxのページではありません",
    );
    expect(await worker.evaluate(() => authCalls)).toBe(0);
  });
});

test("HTML設定の保存、プレビュー、両形式の貼り付けとAPIの共有", async () => {
  await withExtension(async ({ worker, page, openPopup }) => {
    await worker.evaluate(async () => {
      globalThis.requests = 0;
      globalThis.getAccessToken = async () => "";
      globalThis.fetch = async () => {
        requests++;
        return Response.json({
          name: 'A&B <img src=x> "123".xlsx',
          path_collection: {
            entries: [{ name: "All Files" }, { name: "資料" }],
          },
        });
      };
      await chrome.storage.sync.set({
        copySettings: [
          { name: "Link", output: "${boxdrive_win}", search: "", replace: "" },
        ],
      });
    });
    const options = await page.context().newPage();
    await options.goto(new URL("options.html", worker.url()).href);
    await options.getByText("パスのコピー", { exact: true }).click();
    const input = options.locator(".copy-setting-input-html");
    await expect(input).toHaveValue("");
    await options.locator(".insert-link").click();
    const preview = options.locator(".preview-body");
    await expect(preview.locator("a")).toHaveAttribute(
      "href",
      "https://app.box.com/file/123",
    );
    await expect(preview).toContainText("設計仕様書.xlsx");
    const format =
      '<b><a href="${url_simple}" onclick="bad()">${boxdrive_win}</a></b><br><i><u>${file_name}</u></i><img src="https://example.invalid/test"><script>bad()</script><a href="javascript:bad()">text</a>';
    await input.fill(format);
    await options.locator(".copy-setting-input-search").fill("123");
    await options.locator(".copy-setting-input-replace").fill("456");
    await expect(preview.locator("script,img,[onclick]")).toHaveCount(0);
    await expect(preview.locator("a")).toHaveCount(1);
    await options.locator("#save").click();
    await expect
      .poll(() =>
        worker.evaluate(
          async () =>
            (await chrome.storage.sync.get("copySettings")).copySettings[0]
              .htmlOutput,
        ),
      )
      .toBe(format);
    await options.reload();
    await expect(input).toHaveValue(format);
    await options.close();

    await page.goto("https://app.box.com/file/123?test=1");
    await page.evaluate(() => {
      const field = document.createElement("textarea");
      document.body.append(field);
      field.onpaste = (event) => {
        window.pasted = {
          plain: event.clipboardData.getData("text/plain"),
          html: event.clipboardData.getData("text/html"),
        };
        event.preventDefault();
      };
    });
    const popup = await openPopup();
    await popup.locator("#name0").dispatchEvent("click");
    await expect.poll(() => popup.isClosed()).toBe(true);
    expect(await worker.evaluate(() => requests)).toBe(1);
    await page.locator("textarea").focus();
    await page.keyboard.press("Control+v");
    const pasted = await page.evaluate(() => window.pasted);
    const name = 'A&B <img src=x> "456".xlsx';
    expect(pasted.plain).toBe("%USERPROFILE%\\Box\\資料\\" + name);
    const html = await page.evaluate((markup) => {
      const doc = new DOMParser().parseFromString(markup, "text/html");
      const a = doc.querySelector("b a");
      return {
        href: a?.href,
        text: a?.textContent,
        name: doc.querySelector("i u")?.textContent,
        unsafe: !!doc.querySelector("script,img,[onclick]"),
        links: doc.links.length,
      };
    }, pasted.html);
    expect(html).toEqual({
      href: "https://app.box.com/file/123",
      text: pasted.plain,
      name,
      unsafe: false,
      links: 1,
    });
  });
});

test("端末のルートを保存し、Windows の絶対パスと file リンクをコピーする", async () => {
  await withExtension(async ({ worker, page, openPopup }) => {
    await worker.evaluate(async () => {
      globalThis.getAccessToken = async () => "";
      globalThis.fetch = async () =>
        Response.json({
          id: "45",
          name: "表 #100%.xlsx",
          path_collection: { entries: [{ name: "All" }] },
        });
      globalThis.opened = "";
      chrome.runtime.sendNativeMessage = async (_, { path }) => {
        opened = path;
        return { ok: true };
      };
      await chrome.storage.sync.set({
        copySettings: [
          {
            name: "Local",
            output: "${boxdrive_win_absolute}",
            htmlOutput: '<a href="${boxdrive_win_file_url}">${file_name}</a>',
            search: "",
            replace: "",
          },
        ],
      });
    });
    await page.goto("https://app.box.com/file/45");
    const initial = await openPopup();
    await initial.locator("#name0").dispatchEvent("click");
    await expect(initial.locator("#failure")).toContainText(
      "Windows の絶対パスの確認",
    );
    await expect(initial.locator("#failure")).toContainText(
      "Windows の絶対パス",
    );
    await initial.close();

    const options = await page.context().newPage();
    await options.goto(new URL("options.html", worker.url()).href);
    await options.getByText("パスのコピー", { exact: true }).click();
    await expect(options.locator(".preview-body")).toContainText(
      "Windows の絶対パス",
    );
    await options.locator("#boxdrive_win").fill("%USERPROFILE%\\Shared");
    const absolute = options.locator("#boxdrive_win_absolute");
    await absolute.fill("relative");
    await options.locator("#save").click();
    await expect(options.locator("#unsaved")).toBeVisible();
    await expect(absolute).toHaveJSProperty(
      "validationMessage",
      "D:\\Box などの Windows のルートフォルダを入力してください。",
    );
    await absolute.fill("D:\\Box Drive");
    await expect(options.locator(".preview-body a")).toHaveAttribute(
      "href",
      /^file:\/\/\/D:\/Box%20Drive\//,
    );
    await options.locator("#save").click();
    await expect(options.locator("#status")).toContainText(
      "設定を保存しました",
    );
    expect(
      await worker.evaluate(
        async () => (await chrome.storage.sync.get("driveRoots")).driveRoots,
      ),
    ).toBeUndefined();
    await options.reload();
    await expect(absolute).toHaveValue("D:\\Box Drive");
    await options.close();
    const open = await openPopup();
    await open.locator("#open_file").dispatchEvent("click");
    await expect
      .poll(() => worker.evaluate(() => opened))
      .toBe("%USERPROFILE%\\Shared\\表 #100%.xlsx");
    await expect.poll(() => open.isClosed()).toBe(true);
    await page.evaluate(() => {
      const field = document.createElement("textarea");
      document.body.append(field);
      field.onpaste = (event) => {
        window.pasted = [
          event.clipboardData.getData("text/plain"),
          event.clipboardData.getData("text/html"),
        ];
        event.preventDefault();
      };
    });
    const popup = await openPopup();
    await popup.locator("#name0").dispatchEvent("click");
    await expect.poll(() => popup.isClosed()).toBe(true);
    await page.locator("textarea").focus();
    await page.keyboard.press("Control+v");
    const [plain, html] = await page.evaluate(() => window.pasted);
    expect(plain).toBe("D:\\Box Drive\\表 #100%.xlsx");
    expect(html).toContain("file:///D:/Box%20Drive/%E8%A1%A8%20%23100%25.xlsx");
  });
});

for (const lang of ["ja", "en", "fr"]) {
  test(`Chrome の表示言語 ${lang} でオプションとポップアップを表示する`, async () => {
    const ja = lang === "ja";
    await withExtension(async ({ worker, page, openPopup }) => {
      await worker.evaluate(async () => {
        await chrome.storage.sync.set({
          copySettings: [
            {
              name: "自分の設定 / Custom",
              output: "${url}",
              search: "",
              replace: "",
            },
          ],
        });
      });
      const options = await page.context().newPage();
      await options.goto(new URL("options.html", worker.url()).href);
      await expect(options.locator("html")).toHaveAttribute(
        "lang",
        ja ? "ja" : "en",
      );
      await expect(options.locator("#version")).toHaveText(
        "v" + require("node:fs").readFileSync("VERSION", "utf8").trim(),
      );
      const guide = new URL(ja ? "/README.ja.html" : "/README.html", worker.url()).href;
      await expect(options.locator('[data-i18n="mdGuide"]')).toHaveAttribute(
        "href", guide + "#guide-reader",
      );
      const opened = options.waitForEvent("popup");
      await options.locator('[data-i18n="guideLink"]').click();
      const manual = await opened;
      await expect(manual).toHaveURL(guide);
      await expect(manual.locator("html")).toHaveAttribute("lang", ja ? "ja" : "en");
      // ZIP には docs/ を含めないため、同梱ガイド単体で全画像が読めることを確認する。
      const screenshots = manual.locator("img");
      expect(await screenshots.count()).toBeGreaterThan(0);
      await screenshots.evaluateAll(async (images) => {
        await Promise.all(images.map((image) => image.decode()));
      });
      await manual.locator('a[href="#guide-reader"]').first().click();
      await expect(manual.locator("#guide-reader + h2, p:has(#guide-reader) + h2")).toContainText("Markdown");
      await manual.locator(ja ? 'a[href="README.html"]' : 'a[href="README.ja.html"]').click();
      await expect(manual.locator("html")).toHaveAttribute("lang", ja ? "en" : "ja");
      await manual.close();
      await expect(options.locator("#save")).toHaveText(ja ? "保存" : "Save");
      await options.locator('.tab[data-i18n="conversion"]').click();
      const remove = options.locator(".path-conversion-remove").first();
      await expect(remove).toHaveText(ja ? "削除" : "Remove");
      for (const width of [1180, 480]) {
        await options.setViewportSize({ width, height: 820 });
        expect(await remove.evaluate((button) => {
          const row = button.parentElement;
          return button.scrollWidth <= button.clientWidth &&
            row.scrollWidth <= row.clientWidth;
        })).toBe(true);
      }
      await options.setViewportSize(page.viewportSize());
      await options
        .getByText(ja ? "パスのコピー" : "Path Copy", { exact: true })
        .click();
      await expect(options.locator(".copy-setting-input-name")).toHaveValue(
        "自分の設定 / Custom",
      );
      await options.locator("#add-copy-setting").click();
      await expect(options.locator(".copy-setting-title").last()).toHaveText(
        ja ? "コピー設定 2" : "Copy setting 2",
      );
      await expect(options.locator(".copy-setting-remove").last()).toHaveText(
        ja ? "削除" : "Remove",
      );
      await expect(
        options.locator(".copy-setting-input-name").last(),
      ).toHaveAttribute("placeholder", ja ? /ボタン名/ : /button/);
      expect(
        await options
          .locator("[data-i18n]")
          .evaluateAll((nodes) =>
            nodes
              .filter((n) => !n.textContent.trim())
              .map((n) => n.dataset.i18n),
          ),
      ).toEqual([]);
      await options.close();
      await page.goto("https://app.box.com/file/111");
      const popup = await openPopup();
      await expect(popup.locator("#name0")).toHaveText("自分の設定 / Custom");
      await expect(popup.locator("#open_folder")).toHaveAccessibleName(
        ja ? "フォルダを開く" : "Open folder",
      );
      await popup.locator("#open_file").dispatchEvent("click");
      await expect(popup.locator("#failure")).toContainText(
        ja ? "認証設定" : "Box credentials",
      );
      await expect(popup.locator("#failure")).toContainText(
        ja ? "アクセストークンを更新" : "Refreshing the access token",
      );
      await expect(popup.locator("#open-options")).toHaveAccessibleName(
        ja ? "オプション" : "Options",
      );
      await expect(popup.locator("summary")).toHaveText(
        ja ? "処理履歴" : "History",
      );
      await popup.close();
      await worker.evaluate(async () => {
        await chrome.storage.sync.set({ detailedDateTime: true });
        globalThis.getInfo = async () => ({
          content_modified_at: "2026-12-25T12:00:00",
          modified_by: { name: "Test User" },
        });
      });
      await page.goto("https://app.box.com/folder/0");
      await page.evaluate(() => {
        document.body.innerHTML =
          '<div class="files-list"><div class="table-row" data-resin-folder_id="1"><span data-testid="item-last-updated"></span></div></div>';
      });
      await expect(page.getByTestId("item-last-updated")).toHaveText(
        ja
          ? "☆2026/12/25 (金) 12:00:00、更新者: Test User"
          : "☆2026/12/25 (Fri) 12:00:00, updated by Test User",
      );
    }, lang);
  });
}

test("初期設定、目的別の案内、Helper の検出とプリセットの追加", async () => {
  await withExtension(async ({ worker, page, openPopup }) => {
    await worker.evaluate(() => {
      chrome.runtime.sendNativeMessage = async (_, request) =>
        request.method === "getStatus"
          ? {
              status: "success",
              version: "0.5.0",
              boxDriveRoot: "D:\\Company\\Box",
              diffTool: "C:\\Tools\\WinMergeU.exe",
            }
          : { status: "success" };
    });
    const options = await page.context().newPage();
    await options.goto(new URL("options.html", worker.url()).href);
    await expect(options.locator("#preset-count")).toContainText("5 件");
    const webPath = options.locator(".copy-setting").nth(4);
    await expect(webPath.locator(".copy-setting-input-name")).toHaveValue(
      "Windows パス付き Web リンク",
    );
    await expect(webPath.locator(".copy-setting-input-html")).toHaveValue(
      '<a href="${url_simple}">${boxdrive_win}</a>',
    );
    await expect(options.locator("#redirect-url")).toHaveValue(
      await worker.evaluate(() => chrome.identity.getRedirectURL()),
    );
    await expect(
      options.locator(
        "#registration li:has([data-i18n=redirectHelp]) #redirect-url",
      ),
    ).toBeVisible();
    await expect(
      options.locator("#registration li:nth-child(5) #cors-origin"),
    ).toBeVisible();
    await expect(
      options.locator("#registration li:nth-child(6) strong"),
    ).toContainText("変更を保存");
    await expect(options.locator("#cors-origin")).toHaveValue(
      await worker.evaluate(() => "chrome-extension://" + chrome.runtime.id),
    );
    await options.evaluate(() => {
      navigator.clipboard.writeText = async (value) => {
        window.lastCopy = value;
      };
    });
    for (const [button, field] of [
      ["copy-name", "app-name"],
      ["copy-purpose", "purpose"],
      ["copy-redirect", "redirect-url"],
      ["copy-cors", "cors-origin"],
    ]) {
      const value = await options.locator("#" + field).inputValue();
      expect(value).toBeTruthy();
      await options.locator("#" + button).click();
      expect(await options.evaluate(() => window.lastCopy)).toBe(value);
    }
    await options.locator("#registration > summary").click();
    await expect(options.locator("#redirect-url")).toBeHidden();
    for (const field of ["[data-i18n=keysHelp]", "#clientId", "#clientSecret"])
      await expect(options.locator("#credentials " + field)).toBeVisible();
    await expect(options.locator("[data-i18n=installSteps]")).toBeVisible();
    await expect(options.locator("#extension-id")).toBeVisible();
    await options.locator("#copy-id").click();
    expect(await options.evaluate(() => window.lastCopy)).toBe(
      await worker.evaluate(() => chrome.runtime.id),
    );
    const goal = options.locator("#goal");
    await goal.selectOption("url");
    await expect(options.locator("#connect")).toBeHidden();
    await expect(options.locator("#probe")).toBeHidden();
    await expect(options.locator("#extension-id")).toBeHidden();
    await goal.selectOption("clipboard");
    await expect(options.locator("#connect")).toBeHidden();
    await expect(options.locator("#helper-status")).toContainText("0.5.0");
    await expect(options.locator("#helper-summary")).toContainText("接続済み");
    await expect(options.locator("#drive-status")).toContainText(
      "D:\\Company\\Box",
    );
    await expect(options.locator("#use-diff")).toBeHidden();
    await goal.selectOption("diff");
    await options.locator("#use-diff").click();
    await expect(options.locator(".tab.modified")).toHaveCount(1);
    await expect(options.locator("#diff-command-options")).toHaveValue(
      '"C:\\Tools\\WinMergeU.exe"',
    );
    await options.locator(".tab").first().click();
    await worker.evaluate(() => {
      chrome.runtime.sendNativeMessage = async () => ({
        status: "error",
        message: "Unimplemented method.",
      });
    });
    await options.locator("#probe").click();
    await expect(options.locator("#helper-status")).toContainText("更新");
    await worker.evaluate(() => {
      chrome.runtime.sendNativeMessage = async () => {
        throw new Error("missing");
      };
    });
    await options.locator("#probe").click();
    await expect(options.locator("#helper-status")).toContainText(
      "接続できません",
    );
    await goal.selectOption("path");
    await options
      .locator("#quick-preset")
      .selectOption({ label: "ファイル名付き Web リンク" });
    await options.locator("#use-preset").click();
    await expect(options.locator(".copy-setting")).toHaveCount(6);
    await expect(
      options.locator(".copy-setting-input-html").last(),
    ).toHaveValue('<a href="${url_simple}">${file_name}</a>');
    await options.locator("#save").click();
    await expect(options.locator("#status")).toContainText("設定を保存");
    await options.close();
    await page.goto("https://app.box.com/file/123");
    const popup = await openPopup();
    await popup.locator("#name0").dispatchEvent("click");
    await expect.poll(() => popup.isClosed()).toBe(true);
    await worker.evaluate(async () => {
      chrome.runtime.sendNativeMessage = async (_, request) => {
        if (request.method === "getStatus")
          return {
            status: "success",
            version: "0.5.0",
            boxDriveRoot: "D:\\Company\\Box",
          };
        globalThis.openedPath = request.path;
        return { status: "success" };
      };
      globalThis.getInfo = async () => ({
        name: "test.txt",
        path_collection: { entries: [] },
      });
    });
    await worker.evaluate(() =>
      runPopupAction({ method: "openFile" }, () => {}),
    );
    expect(await worker.evaluate(() => openedPath)).toBe(
      "D:\\Company\\Box\\test.txt",
    );
    expect(
      await worker.evaluate(() => resolveVariable("boxdrive_win_file_url")),
    ).toBe("file:///D:/Company/Box/test.txt");
  });
});

test("認証情報の移行、接続テスト、再認証、設定の配布と接続解除", async () => {
  await withExtension(async ({ worker, page }) => {
    await worker.evaluate(async () => {
      const generated = () => crypto.randomUUID();
      await chrome.storage.sync.set({
        clientId: generated(),
        clientSecret: generated(),
      });
      await migrateCredentials();
      globalThis.signIns = 0;
      chrome.identity.launchWebAuthFlow = async ({ url }) => {
        signIns++;
        const redirect = new URL(chrome.identity.getRedirectURL());
        if (new URL(url).searchParams.get("redirect_uri") !== redirect.href)
          throw new Error("Unexpected redirect URI");
        redirect.searchParams.set(
          "state",
          new URL(url).searchParams.get("state"),
        );
        redirect.searchParams.set("code", generated());
        return redirect.href;
      };
      globalThis.fetch = async (url) => {
        if (url.endsWith("/oauth2/token"))
          return Response.json({
            access_token: generated(),
            refresh_token: generated(),
          });
        if (url.endsWith("/folders/0")) return Response.json({ id: "0" });
        if (url.endsWith("/oauth2/revoke")) return new Response("");
        throw new Error("unexpected");
      };
    });
    const options = await page.context().newPage();
    await options.goto(new URL("options.html", worker.url()).href);
    await expect(options.locator("#auth-status")).toContainText("保存済み");
    await expect(options.locator("#box-summary")).toContainText("認証情報あり");
    const appearance = options.locator('.tab[data-i18n="appearance"]');
    await appearance.click();
    await options.locator("#detailed-datetime").check();
    await options.locator(".tab").first().click();
    await options.locator("#registration > summary").click();
    await options.locator("#clientId").press("End");
    await options.locator("#clientId").press("Space");
    await expect(options.locator(".tab.modified")).toHaveCount(2);
    await options.locator("#connect").click();
    await expect(options.locator("#auth-status")).toContainText("接続済み");
    await expect(options.locator(".tab.modified")).toHaveCount(1);
    await expect(appearance).toHaveClass(/modified/);
    await expect(options.locator("#box-summary")).toContainText("接続済み");
    await appearance.click();
    await options.locator("#detailed-datetime").uncheck();
    await expect(options.locator("#unsaved")).toBeHidden();
    await options.locator(".tab").first().click();
    await options.locator("#reauth").click();
    await expect.poll(() => worker.evaluate(() => signIns)).toBe(2);
    await expect(options.locator("#auth-status")).toContainText("接続済み");
    expect(
      await worker.evaluate(async () =>
        Object.keys(
          await chrome.storage.sync.get(["clientId", "clientSecret"]),
        ),
      ),
    ).toEqual([]);
    await options.locator('.tab[data-i18n="transfer"]').click();
    const download = options.waitForEvent("download");
    await options.locator("#export").click();
    // ブラウザの保存先に依存せず、ダウンロードに渡された JSON を検証する。
    const file = await download;
    expect(file.suggestedFilename()).toBe("BoxUtilsStorageData.json");
    const data = await (await fetch(file.url())).json();
    expect(Object.keys(data).sort()).toEqual([
      "copySettings",
      "detailedDateTime",
    ]);
    const chooser = options.waitForEvent("filechooser");
    await options.locator("#import").click();
    await (
      await chooser
    ).setFiles({
      name: "test.json",
      mimeType: "application/json",
      buffer: Buffer.from(
        JSON.stringify({
          clientId: "",
          clientSecret: "",
          copySettings: [{ name: "Imported", output: "${url}" }],
        }),
      ),
    });
    await expect
      .poll(() =>
        worker.evaluate(
          async () =>
            (await chrome.storage.sync.get("copySettings")).copySettings.length,
        ),
      )
      .toBe(1);
    await expect(options.locator("#auth-status")).toContainText("認証済み");
    options.once("dialog", (dialog) => dialog.accept());
    await options.locator("#disconnect").click();
    await expect(options.locator("#auth-status")).toContainText("接続を解除");
    expect(
      await worker.evaluate(async () =>
        Object.keys(
          await chrome.storage.local.get([
            "clientId",
            "clientSecret",
            "access_token",
            "refresh_token",
          ]),
        ),
      ),
    ).toEqual([]);
  });
});

test("未保存のタブを示し、閉じる操作のキャンセルと保存に対応する", async () => {
  await withExtension(async ({ worker, page }) => {
    const options = await page.context().newPage();
    await options.goto(new URL("options.html", worker.url()).href);
    const indicator = options.locator("#unsaved");
    const tab = (key) => options.locator('.tab[data-i18n="' + key + '"]');
    await expect(options.locator("#preset-count")).toContainText("5 件");
    await options.locator("#goal").selectOption("path");
    await expect(indicator).toBeHidden();
    await tab("appearance").click();
    const date = options.locator("#detailed-datetime");
    await date.check();
    await expect(indicator).toBeVisible();
    await expect(tab("appearance")).toHaveClass(/modified/);
    await tab("pathCopy").click();
    await options.locator("#add-copy-setting").click();
    await expect(options.locator(".tab.modified")).toHaveCount(2);
    await options.locator(".copy-setting-remove").last().click();
    await expect(options.locator(".tab.modified")).toHaveCount(1);
    await tab("appearance").click();
    await date.uncheck();
    await expect(indicator).toBeHidden();
    await tab("diff").click();
    await options.locator("#diff-command-options").fill("compare");
    await expect(indicator).toBeVisible();
    await options.evaluate(() => {
      const sync = chrome.storage.sync;
      const original = sync.set.bind(sync);
      sync.set = async () => {
        sync.set = original;
        throw new Error("Simulated save failure");
      };
    });
    await options.locator("#save").click();
    await expect(options.locator("#status")).toContainText("保存できません");
    await expect(indicator).toBeVisible();
    const closing = options.waitForEvent("dialog");
    await options.close({ runBeforeUnload: true });
    const dialog = await closing;
    expect(dialog.type()).toBe("beforeunload");
    await dialog.dismiss();
    await expect(options.locator("#diff-command-options")).toHaveValue(
      "compare",
    );
    await options.locator("#save").click();
    await expect(indicator).toBeHidden();
    await expect(options.locator(".tab.modified")).toHaveCount(0);
    await options.reload();
    await expect(options.locator("#diff-command-options")).toHaveValue(
      "compare",
    );
    await expect(indicator).toBeHidden();
  });
});

test("コピー設定は2列で並び、多いときだけコピー欄がスクロールする", async () => {
  await withExtension(async ({ worker, page, openPopup }) => {
    await page.goto("https://app.box.com/file/123");
    for (const count of [5, 10, 31]) {
      if (count !== 5) {
        await worker.evaluate(async (count) => {
          const copySettings = Array.from({ length: count }, (_, i) => ({
            name: i === 0 ? "長い名前".repeat(20) : "Copy " + i,
            output: "${url}",
          }));
          await chrome.storage.sync.set({ copySettings });
        }, count);
      }
      const popup = await openPopup();
      await popup.setViewportSize({ width: 380, height: 600 });
      const list = popup.locator("#copy-settings-buttons");
      await expect(list.locator("button")).toHaveCount(count);
      const layout = await list.evaluate((list) => {
        const [first, second] = list.children;
        return {
          height: document.body.offsetHeight,
          columns:
            first.offsetTop === second.offsetTop &&
            first.offsetLeft < second.offsetLeft,
          fullWidth: list.lastElementChild.offsetWidth === list.clientWidth,
          horizontal: list.scrollWidth > list.clientWidth,
          vertical: list.scrollHeight > list.clientHeight,
        };
      });
      expect(layout.height).toBeLessThanOrEqual(590);
      expect(layout.columns).toBe(true);
      expect(layout.fullWidth).toBe(count % 2 === 1);
      expect(layout.horizontal).toBe(false);
      expect(layout.vertical).toBe(count === 31);
      await list.locator("button").last().scrollIntoViewIfNeeded();
      await expect(popup.locator("#open-options")).toBeInViewport();
      await expect(popup.locator("#open_folder")).toBeInViewport();
      await popup.close();
    }
  });
});

test("コピー設定の並べ替え・複製・復元とテーマを保存しポップアップへ反映する", async () => {
  await withExtension(async ({ worker, page, openPopup }) => {
    const options = await page.context().newPage();
    await options.goto(new URL("options.html", worker.url()).href);
    await options.locator('.tab[data-i18n="pathCopy"]').click();
    const rows = options.locator(".copy-setting");
    const names = rows.locator(".row-name");
    const first = rows.first();
    await expect(rows).toHaveCount(5);
    const initial = await names.allTextContents();
    await expect(first.locator(".row-editor")).toBeHidden();
    await first.locator(".toggle").click();
    await expect(first.locator(".row-editor")).toBeVisible();
    await first.locator(".toggle").click();
    await expect(options.locator("#unsaved")).toBeHidden();
    await first.evaluate((row) => row.scrollIntoView({ block: "center" }));
    await first.locator(".grip").dragTo(rows.nth(2).locator(".row-head"), {
      targetPosition: { x: 60, y: 6 },
    });
    await expect(names.nth(1)).toHaveText(initial[0]);
    await first.locator(".down").click();
    await expect(names).toHaveText(initial);
    await expect(options.locator("#unsaved")).toBeHidden();
    await rows.last().locator(".duplicate").click();
    await expect(rows).toHaveCount(6);
    const last = rows.last();
    await last.locator(".copy-setting-input-name").fill("Sample");
    await last.locator(".copy-setting-input-output").fill("");
    await last.locator(".variable").first().selectOption("${file_name}");
    await expect(last.locator(".plain-preview")).toHaveText("設計仕様書.xlsx");
    await expect(last.locator(".preview-body a")).toHaveAttribute(
      "href",
      "https://app.box.com/file/123",
    );
    await last.locator(".copy-setting-remove").click();
    await options.locator("#undo-remove").click();
    await expect(names.last()).toHaveText("Sample");
    await last.locator(".up").click();
    await options.locator('.tab[data-i18n="appearance"]').click();
    await options.locator("#theme").selectOption("dark");
    await expect(options.locator("html")).toHaveCSS("color-scheme", "dark");
    await expect(options.locator(".tab.modified")).toHaveCount(2);
    await options.locator("#save").click();
    await expect(options.locator("#unsaved")).toBeHidden();
    await options.reload();
    await expect(options.locator("#theme")).toHaveValue("dark");
    await expect(names.nth(4)).toHaveText("Sample");
    await page.goto("https://app.box.com/file/123");
    const popup = await openPopup();
    await expect(popup.locator("html")).toHaveCSS("color-scheme", "dark");
    await expect(popup.locator("#name4")).toHaveText("Sample");
  });
});

test("Chrome のツールバーからポップアップが開き、表示が完了する", async () => {
  await withExtension(async ({ worker, page }) => {
    // A tab loading popup.html does not reproduce Chrome's hidden startup state.
    const options = await page.context().newPage();
    await options.goto(new URL("options.html", worker.url()).href);
    await page.goto("https://app.box.com/file/123");
    await page.bringToFront();
    await worker.evaluate(() => chrome.action.openPopup());
    await expect
      .poll(() =>
        options.evaluate(() => {
          const [popup] = chrome.extension.getViews({ type: "popup" });
          return (
            popup?.document.readyState === "complete" &&
            popup.document.visibilityState === "visible" &&
            popup.document.querySelector("#open-options")?.offsetWidth > 0 &&
            popup.document.querySelector(".copy-type")?.offsetHeight > 0
          );
        }),
      )
      .toBe(true);
  });
});

test("アイコンを選択、保存、再読込、書き出し、復元できる", async () => {
  await withExtension(async ({ page, worker, openPopup }) => {
    const assets = [];
    page.context().on("request", (r) => {
      if (
        /^https?:/.test(r.url()) &&
        ["image", "font"].includes(r.resourceType())
      )
        assets.push(r.resourceType());
    });
    await page.goto("https://app.box.com/file/123");
    const popup = await openPopup();
    await expect(popup.locator(".button-group .open_type svg")).toHaveCount(6);
    for (const id of ["note-convert", "folder-list", "version-list"])
      await expect(popup.locator("#" + id + " svg")).toHaveCount(1);
    const icons = popup.locator(".copy-type svg");
    await expect(icons).toHaveCount(5);
    expect(
      await icons.evaluateAll((nodes) => nodes.map((n) => n.dataset.icon)),
    ).toEqual(["link", "path", "folderLink", "markdown", "pathLink"]);
    const options = await page.context().newPage();
    await options.goto(new URL("options.html", worker.url()).href);
    const tab = options.locator('.tab[data-i18n="pathCopy"]');
    await tab.click();
    const row = options.locator(".copy-setting").first();
    await row.locator(".toggle").click();
    await row.locator(".icon-picker summary").click();
    await expect(row.locator(".icon-grid svg")).toHaveCount(28);
    for (const colorScheme of ["light", "dark"]) {
      for (const p of [popup, options]) {
        await p.emulateMedia({ colorScheme });
        expect(
          await p.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
        expect(
          await p
            .locator("svg[data-icon]")
            .evaluateAll((ns) =>
              ns.every(
                (n) => getComputedStyle(n).stroke === getComputedStyle(n).color,
              ),
            ),
        ).toBe(true);
      }
    }
    await row.locator('button[value="none"]').click();
    await expect(row.locator(".icon-preview svg")).toHaveCount(0);
    await row.locator('button[value="debug"]').click();
    await expect(
      row.locator('.icon-preview [data-icon="debug"]'),
    ).toBeVisible();
    await expect(options.locator("#unsaved")).toBeVisible();
    await options.locator("#save").click();
    await expect(options.locator("#unsaved")).toBeHidden();
    await options.reload();
    await tab.click();
    await expect(
      row.locator('.selected-icon[data-icon="debug"]'),
    ).toBeVisible();
    await options.locator('.tab[data-i18n="transfer"]').click();
    const download = options.waitForEvent("download");
    await options.locator("#export").click();
    const data = await (await fetch((await download).url())).json();
    expect(data.copySettings[0].icon).toBe("debug");
    data.copySettings[1].icon = "none";
    data.copySettings[2].icon = "obsolete";
    delete data.copySettings[3].icon;
    const chooser = options.waitForEvent("filechooser");
    await options.locator("#import").click();
    await (
      await chooser
    ).setFiles({
      name: "preset.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(data)),
    });
    await expect
      .poll(() =>
        worker.evaluate(
          async () =>
            (await chrome.storage.sync.get("copySettings")).copySettings[2]
              .icon,
        ),
      )
      .toBe("none");
    const restored = await openPopup();
    await expect(restored.locator(".copy-type svg")).toHaveCount(3);
    expect(
      await restored
        .locator(".copy-type svg")
        .evaluateAll((nodes) => nodes.map((n) => n.dataset.icon)),
    ).toEqual(["debug", "markdown", "pathLink"]);
    expect(assets).toEqual([]);
  });
});

test("Box の差分ボタンを SVG から閉じると選択が解除される", async () => {
  await withExtension(async ({ page }) => {
    await page.goto("https://app.box.com/file/123");
    await page.evaluate(() => {
      document.body.innerHTML = [1, 2]
        .map(
          (n) =>
            `<div><button class="bcs-VersionsItemBadge"><span>V${n}</span></button></div>`,
        )
        .join("");
    });
    const badges = page.locator(".bcs-VersionsItemBadge");
    await badges.first().click();
    await badges.last().click();
    await page
      .locator('#diff-button [data-icon="close"]')
      .click({ timeout: 4000 });
    await expect(page.locator("#diff-button, body svg")).toHaveCount(0);
  });
});

test("プレビュー操作パネルをポップアップとショートカットで切り替える", async () => {
  await withExtension(async ({ worker, page, openPopup }) => {
    await page.goto("https://app.box.com/file/101");
    const empty = await openPopup();
    await expect(empty.locator("#preview-controls")).toBeHidden();
    await empty.close();
    await page.evaluate(() => {
      document.body.innerHTML = '<main>slide</main><div class="bp-ControlsLayer bp-is-visible"><button>Zoom</button></div>';
    });
    const popup = await openPopup();
    const action = popup.locator("#preview-controls");
    const zoom = page.locator(".bp-ControlsLayer button");
    await expect(action).toContainText("隠す");
    await action.dispatchEvent("click");
    await expect(action).toContainText("標準表示");
    await expect(zoom).toHaveCSS("visibility", "hidden");
    await expect(page.locator("main")).toBeVisible();
    await page.evaluate(() => {
      const layer = document.querySelector(".bp-ControlsLayer");
      layer.replaceWith(layer.cloneNode(true));
      history.pushState({}, "", "?page=2");
    });
    await expect(zoom).toHaveCSS("visibility", "hidden");
    await popup.close();
    const toggle = () => worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      await runShortcut("toggle-preview-controls", tab);
    });
    await page.bringToFront();
    await toggle();
    await expect(zoom).toBeVisible();
    await toggle();
    await expect(zoom).toHaveCSS("visibility", "hidden");
    await page.evaluate(() => history.pushState({}, "", "/file/102"));
    await expect(zoom).toBeVisible();
  });
});

test("コピーの表示、幅、既定、ショートカットは同じ設定を使う", async () => {
  await withExtension(async ({ worker, page, openPopup }) => {
    await worker.evaluate(() =>
      chrome.storage.sync.set({
        copySettings: ["A", "B", "C", "D"].map((name) => ({
          name,
          output: name,
        })),
      }),
    );
    const options = await page.context().newPage();
    await options.goto(new URL("options.html", worker.url()).href);
    await options.locator('.tab[data-i18n="pathCopy"]').click();
    await expect(options.locator("#key-list dt")).toHaveCount(6);
    const shortcuts = await worker.evaluate(async () =>
      Object.fromEntries(
        (await chrome.commands.getAll()).map(({ name, shortcut }) => [name, shortcut]),
      ),
    );
    expect(shortcuts).toMatchObject({
      "copy-default": "Alt+Shift+Y",
      "open-folder": "Alt+Shift+O",
      "toggle-outline": "Alt+Shift+M",
      "toggle-preview-controls": "Alt+Shift+H",
      "open-file": "",
      "clipboard-folder": "",
    });
    await expect(options.locator("#key-list")).toContainText("下部操作パネル");
    const rows = options.locator(".copy-setting");
    for (const toggle of await rows.locator(".toggle").all())
      await toggle.click();
    await rows.nth(2).locator(".copy-width").selectOption("full");
    await expect(options.locator("#unsaved")).toBeVisible();
    await rows.nth(3).locator(".copy-width").selectOption("half");
    await rows.first().locator(".copy-default").check();
    await rows.nth(2).locator(".copy-default").check();
    await expect(rows.first().locator(".copy-default")).not.toBeChecked();
    await rows.first().locator(".copy-visible").uncheck();
    await expect(rows.first().locator(".copy-default")).toBeDisabled();
    await options.locator("#save").click();
    await expect(options.locator("#unsaved")).toBeHidden();
    await options.reload();
    await expect(rows.nth(2).locator(".copy-default")).toBeChecked();
    await expect(rows.first().locator(".copy-visible")).not.toBeChecked();
    await expect(rows.nth(3).locator(".copy-width")).toHaveValue("half");
    const portable = await options.evaluate(async () =>
      portableSettings(await chrome.storage.sync.get("copySettings")),
    );
    expect(portable.copySettings[0].hidden).toBe(true);
    expect(portable.copySettings[2]).toMatchObject({
      width: "full",
      isDefault: true,
    });
    await page.goto("https://app.box.com/file/123");
    await page.evaluate(() =>
      document.addEventListener("copy", () => {
        window.copied = document.activeElement.value;
      }),
    );
    const popup = await openPopup();
    await expect(popup.locator(".copy-type")).toHaveText(["B", "C", "D"]);
    await expect(popup.locator(".wide")).toHaveText(["B", "C"]);
    await expect(popup.locator(".primary-copy")).toHaveText("C");
    await popup.close();
    await page.bringToFront();
    await worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({
        active: true,
        currentWindow: true,
      });
      await runShortcut("copy-default", tab);
    });
    await expect.poll(() => page.evaluate(() => window.copied)).toBe("C");
  });
});

test("環境診断は保存済みの情報を確認し、匿名化した結果と一時的な状態だけを共有する", async () => {
  await withExtension(async ({ worker, page, openPopup }) => {
    await worker.evaluate(() => {
      globalThis.diagnosticCalls = [];
      chrome.runtime.sendNativeMessage = async () => {
        diagnosticCalls.push("helper");
        return {
          status: "success",
          version: "0.5.0",
          capabilities: ["openFolder", "openFile", "showDiff"],
          boxDriveRoot: "D:\\PrivateFolder\\Box",
          diffTool: "D:\\PrivateFolder\\Compare.exe",
        };
      };
      globalThis.fetch = async () => {
        diagnosticCalls.push("api");
        return Response.json({ id: "0", name: "PrivateFolder" });
      };
      chrome.identity.launchWebAuthFlow = async () => {
        diagnosticCalls.push("auth");
        throw new Error();
      };
    });
    const options = await page.context().newPage();
    await options.goto(new URL("options.html", worker.url()).href);
    await expect(options.locator("#preset-count")).toContainText("5 件");
    await options.locator("#diagnostics summary").click();
    const run = options.locator("#diagnose"),
      results = options.locator("#diagnostic-results");
    await run.click();
    await expect(results).toContainText("未設定");
    expect(await worker.evaluate(() => diagnosticCalls)).toEqual(["helper"]);
    await worker.evaluate(() =>
      chrome.storage.local.set({
        clientId: crypto.randomUUID(),
        clientSecret: crypto.randomUUID(),
        access_token: crypto.randomUUID(),
      }),
    );
    await run.click();
    await expect(results).toContainText("0.5.0");
    await expect(results).toContainText("フォルダ・ファイル・差分に対応");
    await expect(results.locator("dd").nth(2)).toContainText("接続済み");
    await options.evaluate(
      () =>
        (navigator.clipboard.writeText = async (value) => {
          window.report = value;
        }),
    );
    await options.locator("#copy-report").click();
    expect(
      await options.evaluate(
        () =>
          window.report.includes("0.5.0") &&
          !/PrivateFolder|Compare.exe|[a-f0-9]{8}-[a-f0-9]{4}/.test(
            window.report,
          ),
      ),
    ).toBe(true);
    await options.locator('.tab[data-i18n="pathCopy"]').click();
    await options.locator("#boxdrive_win").fill("draft");
    await page.goto("https://app.box.com/file/123");
    const popup = await openPopup();
    for (const id of ["apiCheck", "helperCheck"])
      await expect(popup.locator("#" + id)).toHaveAttribute(
        "data-state",
        "checkedNow",
      );
    expect(await worker.evaluate(() => diagnosticCalls.sort())).toEqual([
      "api",
      "helper",
      "helper",
    ]);
    await popup.locator("#helperCheck").dispatchEvent("click");
    await expect(options.locator("#probe")).toBeFocused();
    await expect(options.locator("#boxdrive_win")).toHaveValue("draft");
    await worker.evaluate(async () => {
      globalThis.fetch = async () => new Response("", { status: 401 });
      chrome.runtime.sendNativeMessage = async () => {
        throw new Error();
      };
    });
    await run.click();
    await expect(results).toContainText("接続テストが必要");
    await expect(results).toContainText("要確認");
    await worker.evaluate(() =>
      chrome.storage.session.set({
        apiCheck: { time: 0, state: "checkedNow" },
      }),
    );
    const next = await openPopup();
    await expect(next.locator("#apiCheck")).toHaveAttribute(
      "data-state",
      "unchecked",
    );
    await expect(next.locator("#helperCheck")).toHaveAttribute(
      "data-state",
      "needsAttention",
    );
  });
});

test("右クリックはリンク先を対象とし、メニュー専用のコピー形式にも対応する", async () => {
  await withExtension(async ({ worker, page, openPopup }) => {
    await page.goto("https://app.box.com/folder/321");
    await page.evaluate(() =>
      document.addEventListener("copy", () => {
        window.copied = document.activeElement.value;
      }),
    );
    await worker.evaluate(async () => {
      globalThis.menuUpdates = [];
      const create = chrome.contextMenus.create.bind(chrome.contextMenus);
      chrome.contextMenus.create = (item, done) => {
        menuUpdates.push(item.id);
        return create(item, done);
      };
      globalThis.calls = [];
      globalThis.getInfo = async (url) => {
        calls.push(url);
        if (url.endsWith("/folder/33"))
          return {
            id: "33",
            name: "Reports",
            path_collection: { entries: [{ name: "Root" }] },
          };
        return {
          id: "123",
          name: "Test.txt",
          path_collection: { entries: [{ name: "Root" }, { name: "Work" }] },
        };
      };
      chrome.runtime.sendNativeMessage = async (_, request) => {
        calls.push(request);
        return { status: "success" };
      };
      await chrome.storage.local.set({
        driveRoots: { boxdrive_win: "D:\\Box" },
      });
      await chrome.storage.sync.set({
        copySettings: [
          { name: "URL", output: "${url_simple}" },
          { name: "Custom", output: "Test ${url}", hidden: true },
        ],
      });
    });
    const options = await page.context().newPage();
    await options.goto(new URL("options.html", worker.url()).href);
    await options.locator('.tab[data-i18n="pathCopy"]').click();
    const row = options.locator(".copy-setting").last();
    await row.locator(".toggle").click();
    await row.locator(".copy-menu").selectOption("show");
    await expect(options.locator("#unsaved")).toBeVisible();
    await options.locator("#save").click();
    await expect(options.locator("#unsaved")).toBeHidden();
    await expect
      .poll(() => worker.evaluate(() => menuUpdates.includes("copy-1")))
      .toBe(true);
    expect(
      await options.evaluate(
        async () =>
          portableSettings(await chrome.storage.sync.get("copySettings"))
            .copySettings[1].menuVisible,
      ),
    ).toBe(true);
    await options.reload();
    await expect(row.locator(".copy-menu")).toHaveValue("show");
    const popup = await openPopup();
    await expect(popup.locator(".copy-type")).toHaveCount(1);
    await popup.close();
    await page.bringToFront();
    const link = "https://example.app.box.com/file/123?view=preview";
    const click = (menuItemId, linkUrl = link) =>
      worker.evaluate(
        async (args) => {
          const [tab] = await chrome.tabs.query({
            active: true,
            currentWindow: true,
          });
          await onBoxLink(args, tab);
        },
        { menuItemId, linkUrl },
      );
    await click("copy-default");
    expect(await page.evaluate(() => window.copied)).toBe(link.split("?")[0]);
    await click("copy-1");
    expect(await page.evaluate(() => window.copied)).toBe("Test " + link);
    await expect(page.locator('[role="status"]')).toContainText(
      "コピーしました",
    );
    await click("openFile", "https://app.box.com/folder/33");
    await expect(page.getByRole("alert")).toHaveCount(0);
    await click("openFile", "https://app.box.com.example/file/123");
    await click("openFile");
    await click("openFolder");
    expect(await worker.evaluate(() => calls)).toEqual([
      "https://app.box.com/folder/33",
      { method: "openFolder", path: "D:\\Box\\Reports" },
      link,
      { method: "openFile", path: "D:\\Box\\Work\\Test.txt" },
      link,
      { method: "openFolder", path: "D:\\Box\\Work\\Test.txt" },
    ]);
  });
});

test("Box の行メニューと Chrome の再右クリックは同じ対象を使い、余白は現在のフォルダ、再利用された行では実行しない", async () => {
  await withExtension(async ({ page, worker }) => {
    await page.goto("https://app.box.com/folder/456");
    await page.evaluate(() => {
      document.body.innerHTML =
        '<div class="files-list"><div class="table-row" data-resin-file_id="123"><span>File</span></div><div class="table-row" data-resin-folder_id="789">Folder</div></div><p>Outside</p>';
      window.copies = [];
      document.addEventListener("copy", () =>
        window.copies.push(document.activeElement.value),
      );
      document.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        if (!event.target.closest(".table-row")) return;
        document.querySelector("#box-test")?.remove();
        const menu = document.createElement("div");
        menu.id = "box-test";
        menu.setAttribute("role", "menu");
        menu.style.cssText =
          "position:fixed;left:" +
          event.clientX +
          "px;top:" +
          event.clientY +
          "px;background:white;width:180px;";
        menu.innerHTML = '<button role="menuitem">Share</button>';
        document.body.append(menu);
      });
    });
    const native = () =>
      worker.evaluate(async () => {
        const [tab] = await chrome.tabs.query({
          active: true,
          currentWindow: true,
        });
        await onChromeMenu({ menuItemId: "row-copy-default", frameId: 0 }, tab);
      });
    const file = page.getByText("File", { exact: true }),
      folder = page.getByText("Folder", { exact: true });
    const click = async (locator) =>
      locator.click({ button: "right", position: { x: 5, y: 5 } });
    const trigger = page.locator("[data-boxutils-menu] #trigger");
    await click(file);
    await page.emulateMedia({ colorScheme: "dark" });
    await trigger.hover({ timeout: 3500 });
    const panel = page.locator("[data-boxutils-menu] [popover]");
    await expect(panel).toBeVisible();
    await expect(panel).toHaveCSS("background-color", "rgb(255, 255, 255)");
    await page.getByRole("menuitem", { name: "Share" }).hover();
    await expect(panel).toBeHidden();
    await page.locator("#box-test").evaluate((el) => {
      el.style.backgroundColor = "rgb(30, 40, 50)";
      el.firstChild.style.color = "rgb(225, 235, 245)";
    });
    await page.emulateMedia({ colorScheme: "light" });
    await trigger.hover();
    await expect(panel).toBeVisible();
    await expect(panel).toHaveCSS("background-color", "rgb(30, 40, 50)");
    await expect(panel).toHaveCSS("color", "rgb(225, 235, 245)");
    await expect(
      page.getByRole("menuitem", { name: "ファイルを開く" }),
    ).toBeVisible();
    await page.getByRole("menuitem", { name: "シンプル URL" }).click();
    await expect
      .poll(() => page.evaluate(() => window.copies))
      .toEqual(["https://app.box.com/file/123"]);
    await page.locator("#box-test").evaluate((el) => el.remove());
    await click(folder);
    await trigger.click();
    await expect(
      page.getByRole("menuitem", { name: "フォルダを開く" }),
    ).toBeVisible();
    await expect(
      page.getByRole("menuitem", { name: "ファイルを開く" }),
    ).toHaveCount(0);
    await page.keyboard.press("Escape");
    await click(page.getByRole("menuitem", { name: "Share" }));
    await native();
    expect(await page.evaluate(() => window.copies)).toEqual([
      "https://app.box.com/file/123",
      "https://app.box.com/folder/789",
    ]);
    await page.locator("#box-test").evaluate((el) => el.remove());
    await click(file);
    await page.locator("#box-test").evaluate((el) => el.remove());
    await click(page.getByText("Outside"));
    await native();
    expect(await page.evaluate(() => window.copies.at(-1))).toBe(
      "https://app.box.com/folder/456",
    );
    await click(file);
    await file.evaluate((el) =>
      el.parentElement.setAttribute("data-resin-file_id", "999"),
    );
    await native();
    expect(await page.evaluate(() => window.copies.length)).toBe(3);
    await page.locator("#box-test").evaluate((el) => el.remove());
    await click(file);
    await expect(trigger).toBeVisible();
    // A transparent overlay receives the second right-click and removes
    // the Box menu before the native contextmenu event reaches the page.
    await page.evaluate(() => {
      const overlay = document.createElement("div");
      overlay.style.cssText = "position:fixed;inset:0;z-index:100";
      overlay.id = "backdrop";
      overlay.onpointerdown = () =>
        document.querySelector("#box-test").remove();
      document.body.append(overlay);
    });
    const bounds = await file.boundingBox();
    await page.mouse.click(bounds.x + 5, bounds.y + 5, { button: "right" });
    await native();
    expect(await page.evaluate(() => window.copies.at(-1))).toBe(
      "https://app.box.com/file/999",
    );
    await native();
    expect(await page.evaluate(() => window.copies.length)).toBe(4);
  });
});

test("Chrome メニューはプレビュー中のファイルと Notes を対象にして待ち時間と結果を表示する", async () => {
  await withExtension(async ({ worker, page }) => {
    const click = (menuItemId) =>
      worker.evaluate(async (id) => {
        const [tab] = await chrome.tabs.query({
          active: true,
          currentWindow: true,
        });
        await onChromeMenu(
          { menuItemId: id, frameId: 0, pageUrl: tab.url },
          tab,
        );
      }, menuItemId);
    await worker.evaluate(async () => {
      await chrome.storage.sync.set({
        copySettings: [{ name: "Test", output: "${file_name}" }],
      });
      globalThis.fetch = async (url) => {
        await new Promise((resolve) => setTimeout(resolve, 1300));
        return Response.json({
          id: "123",
          name: url.split("/").pop() + ".txt",
        });
      };
      globalThis.getAccessToken = async () => "";
    });
    await page.goto("https://app.box.com/file/123?test=1");
    await page.evaluate(() =>
      document.addEventListener(
        "copy",
        () => (window.copied = document.activeElement.value),
      ),
    );
    const operation = click("row-copy-default");
    await expect(page.getByRole("status")).toContainText(
      /Box API の応答を待っています · \d+\.\d 秒/,
    );
    await operation;
    await expect(page.getByRole("status")).toContainText("コピーしました");
    expect(await page.evaluate(() => window.copied)).toBe("123.txt");
    await page.goto("https://app.box.com/notes/512");
    await page.evaluate(() =>
      document.addEventListener(
        "copy",
        () => (window.copied = document.activeElement.value),
      ),
    );
    await click("row-copy-default");
    expect(await page.evaluate(() => window.copied)).toBe("512.txt");
    await worker.evaluate(() => {
      globalThis.fetch = async () => new Response("", { status: 403 });
    });
    await click("row-copy-default");
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(page.getByRole("status")).toHaveCount(0);
  });
});

test("Box list row buttons share open, quick copy and menu actions and follow live preferences", async () => {
  await withExtension(async ({ page, worker }) => {
    await worker.evaluate(async () => {
      globalThis.calls = [];
      globalThis.getInfo = async (url) => ({
        id: url.split("/").pop(),
        name: "Sample.txt",
        path_collection: { entries: [{ name: "Root" }] },
      });
      chrome.runtime.sendNativeMessage = async (_, req) => {
        calls.push(req.method);
        return { status: "success" };
      };
      await chrome.storage.local.set({
        driveRoots: { boxdrive_win: "D:\\Box" },
      });
      await chrome.storage.sync.set({
        copySettings: [
          { name: "My Copy", output: "${url_simple}", menuVisible: false },
          { name: "Other", output: "Other ${url_simple}" },
        ],
      });
    });
    await page.goto("https://app.box.com/folder/456");
    await page.evaluate(() => {
      document.body.innerHTML =
        '<style>.table-row{display:flex;justify-content:space-between;width:720px;position:relative;height:52px}</style><div class="files-list"><div class="table-row" data-resin-file_id="123"><span>Sample</span><button>Native</button></div><div class="table-row" data-resin-folder_id="789">Folder</div></div><p>Outside</p>';
      window.rowClicks = 0;
      document.querySelector(".files-list").onclick = () => window.rowClicks++;
      document.addEventListener(
        "copy",
        () => (window.copied = document.activeElement.value),
      );
    });
    const file = page.locator("[data-resin-file_id]"),
      folder = page.locator("[data-resin-folder_id]"),
      buttons = file.locator("[data-boxutils-actions] button:visible");
    await file.hover();
    await expect(buttons).toHaveCount(3);
    const bar = await file.locator("[data-boxutils-actions]").boundingBox();
    expect(bar.x + bar.width).toBeLessThan(
      (await page.getByText("Native").boundingBox()).x,
    );
    await file.locator("[data-action=openFile]").click();
    await expect.poll(() => worker.evaluate(() => calls)).toEqual(["openFile"]);
    await file.locator('[data-action="copy-quick"]').click();
    await expect
      .poll(() => page.evaluate(() => window.copied))
      .toBe("https://app.box.com/file/123");
    await file.locator("[data-action=more]").click();
    await page.getByRole("menuitem", { name: "Other" }).click();
    await expect
      .poll(() => page.evaluate(() => window.copied))
      .toBe("Other https://app.box.com/file/123");
    await folder.hover();
    await expect(buttons).toHaveCount(0);
    await folder.locator("[data-action=openFolder]").click();
    await expect
      .poll(() => worker.evaluate(() => calls))
      .toEqual(["openFile", "openFolder"]);
    expect(await page.evaluate(() => window.rowClicks)).toBe(0);
    await page.getByText("Outside").hover();
    const options = await page.context().newPage();
    await options.goto(new URL("options.html", worker.url()).href);
    await options.locator('.tab[data-i18n="appearance"]').click();
    await options.locator("#row-mode").selectOption("always");
    await options.locator("#row-open").uncheck();
    await options.locator("#save").click();
    await expect(options.locator("#unsaved")).toBeHidden();
    await page.bringToFront();
    await expect(buttons).toHaveCount(2);
    await file.evaluate((el) => el.setAttribute("data-resin-file_id", "222"));
    await file.locator('[data-action="copy-quick"]').click();
    await expect
      .poll(() => page.evaluate(() => window.copied))
      .toBe("https://app.box.com/file/222");
    await file.evaluate((row) => {
      row.style.width = "175px";
      window.dispatchEvent(new Event("resize"));
    });
    await expect(buttons).toHaveCount(1);
    await expect(buttons).toHaveAttribute("data-action", "more");
    await worker.evaluate(() =>
      chrome.storage.sync.set({ rowActions: { mode: "off" } }),
    );
    await expect(page.locator("[data-boxutils-actions]")).toHaveCount(0);
  });
});

test("複数選択を一覧順に一括コピーし、選択変更や途中の失敗では上書きしない", async () => {
  await withExtension(async ({ worker, page }) => {
    await worker.evaluate(async () => {
      await chrome.storage.sync.set({
        copySettings: [
          { name: "Hidden", hidden: true, output: "no" },
          { name: "URL", isDefault: true, output: "${url_simple}" },
          {
            name: "Link",
            output: "${file_name}",
            htmlOutput: '<a href="${url_simple}">${file_name}</a>',
          },
        ],
      });
      globalThis.requests = [];
      globalThis.getInfo = async (url) => {
        requests.push(url);
        return { name: url.includes("/file/") ? "A&B" : "Folder" };
      };
    });
    await page.goto("https://app.box.com/folder/456");
    await page.evaluate(() => {
      document.body.innerHTML =
        '<div class="files-list"><div class="table-row is-selected" data-resin-file_id="123">A</div><div class="table-row" data-resin-folder_id="987"><input type="checkbox">B</div><div class="table-row" data-resin-file_id="456">C</div></div><textarea></textarea>';
      window.writes = 0;
      document.addEventListener("copy", () => window.writes++, true);
      document.querySelector("textarea").onpaste = (e) => {
        e.preventDefault();
        window.lastPaste = [
          e.clipboardData.getData("text/plain"),
          e.clipboardData.getData("text/html"),
        ];
      };
    });
    const bar = page.locator('[data-boxutils-actions="batch"]'),
      copy = bar.locator("button"),
      check = page.locator("input");
    await expect(bar).toHaveCount(0);
    await check.check();
    await expect(bar.locator("select").first().locator("option")).toHaveCount(
      2,
    );
    await copy.click();
    await expect.poll(() => page.evaluate(() => window.writes)).toBe(1);
    const paste = async () => {
      await page.locator("textarea").press("Control+v");
      return page.evaluate(() => window.lastPaste);
    };
    expect((await paste())[0]).toBe(
      "https://app.box.com/file/123\nhttps://app.box.com/folder/987",
    );
    expect(await worker.evaluate(() => requests.length)).toBe(0);
    await bar.locator("select").first().selectOption("2");
    await bar.locator("select").last().selectOption("tabs");
    await copy.click();
    await expect.poll(() => page.evaluate(() => window.writes)).toBe(2);
    const [text, html] = await paste();
    expect(text).toBe("A&B\tFolder");
    expect(html).toContain("A&amp;B");
    expect(html).toContain("https://app.box.com/folder/987");
    expect(await worker.evaluate(() => requests.length)).toBe(2);
    await worker.evaluate(() => {
      globalThis.getInfo = async (url) => {
        if (url.includes("/folder/")) throw new Error();
        return { name: "A" };
      };
    });
    await copy.click();
    await expect(page.getByRole("alert")).toBeVisible();
    expect(await page.evaluate(() => window.writes)).toBe(2);
    await worker.evaluate(() => {
      globalThis.getInfo = async (url) => {
        if (url.includes("/folder/"))
          await new Promise((r) => setTimeout(r, 600));
        return { name: "A" };
      };
    });
    await copy.click();
    await expect(copy).toHaveText("1 / 2");
    await check.uncheck();
    await expect(bar).toHaveCount(0);
    await expect(page.getByRole("alert")).toContainText("中止");
    await page.waitForTimeout(700);
    expect(await page.evaluate(() => window.writes)).toBe(2);
    await page
      .locator(".table-row")
      .last()
      .evaluate((row) => row.setAttribute("aria-selected", "true"));
    await expect(bar).toBeVisible();
    await worker.evaluate(() =>
      chrome.storage.sync.set({ rowActions: { mode: "hover", copy: false } }),
    );
    await expect(bar).toHaveCount(0);
  });
});

test("クリップボードの Windows パスから Box Web を開く。変換、ページ送り、再認証と誤一致を確認", async () => {
  await withExtension(async ({ worker, openPopup }) => {
    await worker.evaluate(async () => {
      await chrome.storage.local.set({
        driveRoots: { boxdrive_win_absolute: "D:\\Box" },
      });
      await chrome.storage.sync.set({
        pathConversionRules: [{ search: "^Z:", replace: "D:\\Box" }],
      });
      globalThis.opened = [];
      chrome.tabs.create = async ({ url }) => opened.push(url);
      globalThis.queries = [];
      globalThis.authCalls = [];
      globalThis.getAccessToken = async (refresh) => {
        authCalls.push(refresh);
        return "";
      };
      globalThis.fetch = async (endpoint) => {
        const url = new URL(endpoint);
        queries.push([
          url.origin,
          url.pathname,
          url.searchParams.get("marker"),
        ]);
        if (queries.length === 1) return new Response(null, { status: 401 });
        if (url.pathname === "/2.0/folders/0/items") {
          if (!url.searchParams.has("marker"))
            return Response.json({
              entries: [{ name: "Team 2", type: "folder", id: "81" }],
              next_marker: "a+b=",
            });
          return Response.json({
            entries: [{ name: "Team", type: "folder", id: "82" }],
          });
        }
        return Response.json({
          entries: [{ name: "資料 #1.xlsx", type: "file", id: "83" }],
        });
      };
    });
    const run = async (popup, path) => {
      await popup.evaluate((path) => {
        document.execCommand = (command) => {
          if (command !== "paste") return false;
          document.activeElement.value = path;
          return true;
        };
      }, path);
      await popup.locator("#open_web_from_clipboard").dispatchEvent("click");
    };
    const popup = await openPopup();
    await run(popup, "D:\\BoxOther\\Team");
    await expect(popup.locator("#failure")).toContainText("ルート");
    expect(await worker.evaluate(() => queries)).toEqual([]);
    const check = async (popup, path, expected) => {
      await run(popup, path);
      await expect.poll(() => popup.isClosed()).toBe(true);
      expect(await worker.evaluate(() => opened.splice(0))).toEqual([
        "https://app.box.com/" + expected,
      ]);
    };
    await check(popup, '"Z:\\TEAM\\資料 #1.xlsx"', "file/83");
    expect(await worker.evaluate(() => authCalls)).toEqual([false, true]);
    expect(await worker.evaluate(() => queries)).toEqual([
      ["https://api.box.com", "/2.0/folders/0/items", null],
      ["https://api.box.com", "/2.0/folders/0/items", null],
      ["https://api.box.com", "/2.0/folders/0/items", "a+b="],
      ["https://api.box.com", "/2.0/folders/82/items", null],
    ]);
    await check(await openPopup(), "%USERPROFILE%\\Box\\Team", "folder/82");
    await worker.evaluate(async () => {
      await chrome.storage.local.remove("driveRoots");
      chrome.runtime.sendNativeMessage = async () => ({
        status: "success",
        version: "0.5.0",
        boxDriveRoot: "E:\\Drive",
      });
    });
    await check(await openPopup(), "E:\\Drive\\", "folder/0");
    const failed = await openPopup();
    await run(failed, "E:\\Drive\\Tea");
    await expect(failed.locator("#failure")).toContainText("一致");
    expect(await worker.evaluate(() => opened)).toEqual([]);
  });
});

test("Excel 用一覧の編集、設定移行、単独コピーと一括コピーで見出しとリンクを確認", async () => {
  await withExtension(async ({ worker, page, openPopup }) => {
    await worker.evaluate(() => {
      globalThis.requests = [];
      globalThis.getInfo = async (url) => {
        requests.push(url);
        return {
          name: url.includes("/file/") ? "A&B.xlsx" : "Team",
          size: 1024,
          modified_by: { name: "Alex" },
          modified_at: "2026-01-15T12:34:00",
        };
      };
    });
    const options = await page.context().newPage();
    await options.goto(new URL("options.html", worker.url()).href);
    await options.locator('.tab[data-i18n="pathCopy"]').click();
    await options
      .locator("#preset")
      .selectOption({ label: "Excel 用ファイル一覧" });
    await options.locator("#add-preset").click();
    const row = options.locator(".copy-setting").last();
    await expect(row.locator(".sheet-preview th")).toHaveCount(5);
    await expect(row.locator(".sheet-preview a")).toHaveAttribute(
      "href",
      "https://app.box.com/file/123",
    );
    await row.locator(".sheet-header").uncheck();
    await expect(row.locator(".sheet-preview th")).toHaveCount(0);
    await row.locator(".sheet-header").check();
    await options.locator("#save").click();
    await expect(options.locator("#unsaved")).toBeHidden();
    expect(
      await options.evaluate(async () =>
        portableSettings(
          await chrome.storage.sync.get("copySettings"),
        ).copySettings.at(-1),
      ),
    ).toMatchObject({ sheet: true, sheetHeader: true });
    await options.reload();
    await expect(row.locator(".sheet-mode")).toBeChecked();
    await options.close();
    async function paste() {
      await page.locator("textarea").press("Control+v");
      return page.evaluate(() => window.lastPaste);
    }
    async function setup(path) {
      await page.goto("https://app.box.com/" + path);
      await page.bringToFront();
      await page.evaluate(() => {
        document.body.innerHTML =
          '<div class="files-list"><div class="table-row is-selected" data-resin-file_id="123">A</div><div class="table-row is-selected" data-resin-folder_id="45">B</div></div><textarea></textarea>';
        document.querySelector("textarea").onpaste = (e) => {
          e.preventDefault();
          window.lastPaste = [
            e.clipboardData.getData("text/plain"),
            e.clipboardData.getData("text/html"),
          ];
        };
      });
    }
    await setup("file/123");
    const popup = await openPopup();
    await popup
      .getByText("Excel 用ファイル一覧", { exact: true })
      .dispatchEvent("click");
    await expect.poll(() => popup.isClosed()).toBe(true);
    const [single] = await paste();
    expect(single).toBe(
      "名前\tサイズ\t更新日時\t更新者\tURL\nA&B.xlsx\t1 KB\t2026/01/15 12:34\tAlex\thttps://app.box.com/file/123",
    );
    await setup("folder/0");
    const bar = page.locator('[data-boxutils-actions="batch"]');
    await bar
      .locator("select")
      .first()
      .selectOption({ label: "Excel 用ファイル一覧" });
    await expect(bar.locator("select").last()).toBeHidden();
    await bar.locator("button").click();
    await expect(page.getByRole("status")).toContainText("2 件");
    const [text, html] = await paste();
    expect(text).toBe(
      single +
        "\nTeam\t1 KB\t2026/01/15 12:34\tAlex\thttps://app.box.com/folder/45",
    );
    expect(html.match(/<tr\b/g)).toHaveLength(3);
    expect(html).toContain("A&amp;B.xlsx");
    expect(html).toContain('href="https://app.box.com/folder/45"');
    expect(await worker.evaluate(() => requests.length)).toBe(3);
  });
});

test("パンくずの上位フォルダを開く・コピーする。リンク変更と表示設定に追従する", async () => {
  await withExtension(async ({ worker, page }) => {
    await worker.evaluate(async () => {
      globalThis.targets = [];
      globalThis.getInfo = async (url) => {
        targets.push(url);
        return {
          id: "23",
          name: "Team",
          path_collection: { entries: [{ name: "Root" }] },
        };
      };
      chrome.runtime.sendNativeMessage = async (_, req) => {
        targets.push(req.method);
        return { status: "success" };
      };
      await chrome.storage.local.set({
        driveRoots: { boxdrive_win: "D:\\Box" },
      });
      await chrome.storage.sync.set({
        copySettings: [
          { name: "URL", output: "${url_simple}" },
          { name: "Custom", output: "Link ${url_simple}" },
        ],
      });
    });
    await page.goto("https://app.box.com/folder/456");
    await page.evaluate(() => {
      document.body.innerHTML =
        '<nav class="Breadcrumbs"><a href="/folder/0">Root</a> / <a href="/folder/23?foo=1">Team</a> / <a href="https://other.example/folder/7">External</a> / <span>Current</span></nav><p style="margin-top:96px"><a href="/folder/8">Ordinary</a></p>';
      document.addEventListener(
        "copy",
        () => (window.copied = document.activeElement.value),
      );
    });
    const bar = page.locator('[data-boxutils-actions="breadcrumb"]'),
      team = page.getByText("Team"),
      root = page.getByText("Root");
    await team.hover();
    await expect(bar.locator("button")).toHaveCount(3);
    await bar.locator('[data-action="openFolder"]').click();
    await expect
      .poll(() => worker.evaluate(() => targets))
      .toEqual(["https://app.box.com/folder/23", "openFolder"]);
    await bar.locator('[data-action="copy-quick"]').click();
    await expect
      .poll(() => page.evaluate(() => window.copied))
      .toBe("https://app.box.com/folder/23");
    await root.hover();
    await bar.locator('[data-action="more"]').click();
    await page.getByRole("menuitem", { name: "Custom" }).click();
    await expect
      .poll(() => page.evaluate(() => window.copied))
      .toBe("Link https://app.box.com/folder/0");
    await expect(page).toHaveURL("https://app.box.com/folder/456");
    await team.hover();
    await bar.locator('[data-action="more"]').click();
    await expect(page.getByRole("menuitem", { name: "Custom" })).toBeVisible();
    await team.evaluate((el) => (el.href = "/folder/66"));
    await expect(bar).toHaveCount(0);
    await expect(page.getByRole("menuitem", { name: "Custom" })).toHaveCount(0);
    await page.getByText("External").hover();
    await expect(bar).toHaveCount(0);
    await page.getByText("Ordinary").hover();
    await expect(bar).toHaveCount(0);
    await team.focus();
    await team.press("Alt+ArrowDown");
    await expect(bar.locator("button").first()).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(team).toBeFocused();
    await expect(bar).toHaveCount(0);
    await page.evaluate(() => {
      document.querySelector("nav").onclick = (e) => {
        window.linkClicked = !e.defaultPrevented;
        e.preventDefault();
      };
    });
    await team.click();
    expect(await page.evaluate(() => window.linkClicked)).toBe(true);
    await page.evaluate(() => history.pushState({}, "", "/file/123"));
    await expect(bar).toHaveCount(0);
    await root.hover();
    await expect(bar).toBeVisible();
    const options = await page.context().newPage();
    await options.goto(new URL("options.html", worker.url()).href);
    await options.locator('.tab[data-i18n="appearance"]').click();
    await options.locator("#row-breadcrumbs").uncheck();
    await options.locator("#save").click();
    await expect(options.locator("#unsaved")).toBeHidden();
    await page.bringToFront();
    await expect(bar).toHaveCount(0);
    await team.hover();
    await expect(bar).toHaveCount(0);
  });
});

test("フォルダ一覧のページ送り、階層制限、形式、絞り込み、失敗と中止", async () => {
  await withExtension(async ({ page, worker, openPopup }) => {
    await page.goto("https://app.box.com/folder/12");
    await worker.evaluate(async () => {
      globalThis.getAccessToken = async () => "";
      globalThis.requests = [];
      globalThis.fetch = async (input, { signal }) => {
        const url = new URL(input);
        const id = url.pathname.split("/")[3];
        if (!url.pathname.endsWith("/items"))
          return Response.json({
            id,
            name: "Team",
            path_collection: { entries: [{ name: "Root" }] },
          });
        requests.push(id);
        if (globalThis.slow)
          return new Promise((_, reject) =>
            signal.addEventListener("abort", () => {
              globalThis.aborted = true;
              reject(new Error());
            }),
          );
        if (id === "12" && !url.searchParams.has("marker"))
          return Response.json({
            entries: [
              { id: "25", name: "Sub", type: "folder" },
              { id: "20", type: "file", name: "First", size: 1024 },
            ],
            next_marker: "m",
          });
        if (globalThis.fail) return new Response(null, { status: 403 });
        if (id === "12")
          return Response.json({
            entries: [{ id: "21", type: "file", name: "Second", size: 100 }],
          });
        return Response.json({
          entries: [
            { id: "22", type: "file", name: "Third", size: 100 },
            { id: "26", name: "Deep", type: "folder" },
          ],
        });
      };
    });
    const popup = await openPopup();
    const opened = page.context().waitForEvent("page");
    await popup.locator("#folder-list").dispatchEvent("click");
    const list = await opened;
    await list.bringToFront();
    await expect(list.locator("#target")).toContainText("Team");
    await list.evaluate(() => {
      window.writes = 0;
      document.addEventListener("copy", () => window.writes++, true);
      const area = document.createElement("textarea");
      document.body.append(area);
      area.onpaste = (e) => {
        e.preventDefault();
        window.output = [
          e.clipboardData.getData("text/plain"),
          e.clipboardData.getData("text/html"),
        ];
      };
    });
    const start = list.locator("#start");
    const paste = async (n) => {
      await start.click();
      await expect.poll(() => list.evaluate(() => window.writes)).toBe(n);
      await list.locator("textarea").press("Control+v");
      return list.evaluate(() => window.output);
    };
    const [plain, html] = await paste(1);
    expect(plain.split("\n")).toHaveLength(4);
    expect(plain).toContain("親フォルダのパス\t種類\t名前");
    expect(plain).toContain("Team\tファイル\tFirst\t1 KB");
    expect(html).toContain("https://app.box.com/file/21");
    expect(await worker.evaluate(() => requests)).toEqual(["12", "12"]);
    await list.locator("#recursive").check();
    await list.locator("#depth").fill("2");
    const [tree, table] = await paste(2);
    expect(
      tree
        .split("\n")
        .slice(1)
        .map((line) => line.split("\t").slice(0, 3)),
    ).toEqual([
      ["Team", "フォルダ", "Sub"],
      ["Team\\Sub", "ファイル", "Third"],
      ["Team\\Sub", "フォルダ", "Deep"],
      ["Team", "ファイル", "First"],
      ["Team", "ファイル", "Second"],
    ]);
    expect(table).toContain("Team\\Sub");
    await list.locator("#kind").selectOption("file");
    await list.locator("#headers").uncheck();
    const [files] = await paste(3);
    expect(files.split("\n")).toHaveLength(3);
    expect(files.split("\n")[0]).toContain("Team\\Sub\tファイル\tThird");
    expect(await worker.evaluate(() => requests.slice(5))).toEqual([
      "12",
      "25",
      "12",
    ]);
    await list
      .locator("#format")
      .selectOption({ label: "Box Drive（Windows）" });
    await list.locator("#kind").selectOption("folder");
    const [folders] = await paste(4);
    expect(folders).toBe(
      "%USERPROFILE%\\Box\\Team\\Sub\n%USERPROFILE%\\Box\\Team\\Sub\\Deep",
    );
    await worker.evaluate(() => (globalThis.fail = true));
    await start.click();
    await expect(list.locator("#status")).toContainText("403");
    await worker.evaluate(() => (globalThis.slow = true));
    await start.click();
    await expect.poll(() => worker.evaluate(() => requests.length)).toBe(14);
    await list.locator("#cancel").click();
    await expect
      .poll(() => worker.evaluate(() => globalThis.aborted))
      .toBe(true);
    expect(await list.evaluate(() => window.writes)).toBe(4);
    await list.close();
    await page.bringToFront();
    const next = page.context().waitForEvent("page");
    await worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({
        active: true,
        currentWindow: true,
      });
      await onBoxLink(
        { menuItemId: "folderList", linkUrl: "https://app.box.com/folder/25" },
        tab,
      );
    });
    const child = await next;
    await expect(child.locator("#target")).toHaveAttribute(
      "href",
      "https://app.box.com/folder/25",
    );
  });
});

test("旧形式の移行は書き込み失敗でも旧キーと他の設定を残す", async () => {
  await withExtension(async ({ worker }) => {
    const result = await worker.evaluate(async () => {
      await chrome.storage.sync.clear();
      await chrome.storage.sync.set({
        initialized: true,
        output1: "${url}",
        name1: "Legacy",
        theme: "dark",
      });
      const set = chrome.storage.sync.set.bind(chrome.storage.sync);
      chrome.storage.sync.set = async () => {
        throw Error("quota");
      };
      try {
        await initializeSettings();
      } catch {
      } finally {
        chrome.storage.sync.set = set;
      }
      const before = await chrome.storage.sync.get(["output1", "theme"]);
      await initializeSettings();
      await initializeSettings();
      const after = await chrome.storage.sync.get([
        "copySettings",
        "theme",
        "output1",
      ]);
      return { before, after };
    });
    expect(result.before).toEqual({ output1: "${url}", theme: "dark" });
    expect(result.after).toEqual({
      copySettings: [
        { name: "Legacy", output: "${url}", search: "", replace: "" },
      ],
      theme: "dark",
    });
  });
});
test("バッジの同時取得と同一範囲を集約し、設定追加で未一致キャッシュも破棄する", async () => {
  await withExtension(async ({ worker }) => {
    await worker.evaluate(async () => {
      globalThis.calls = [];
      globalThis.getAccessToken = async (refresh) => {
        calls.push(refresh ? "refresh" : "read");
        return "";
      };
      globalThis.fetch = async (url) => {
        const part = new URL(url).pathname.split("/").pop();
        calls.push(part);
        if (part === "versions")
          return Response.json({ total_count: 0, entries: [] });
        if (part === "content") return new Response("ABC");
        if (part === "99") return new Response(null, { status: 403 });
        return Response.json({ file_version: { id: "123" } });
      };
      await chrome.storage.sync.set({
        badgeSettings: [
          { start: "0", length: "3", search: "X" },
          { start: "0", length: "3", search: "Y" },
        ],
      });
    });
    const matched = await worker.evaluate(async () => {
      const url = "https://app.box.com/file/";
      return (
        await Promise.all(
          ["1", "2", "1"].map((id) => getCachedBadge(url + id, "V1")),
        )
      ).map((info) => info.matched);
    });
    expect(matched).toEqual([false, false, false]);
    expect(await worker.evaluate(() => calls.length)).toBe(8);
    expect(
      await worker.evaluate(
        async () =>
          Object.keys((await chrome.storage.local.get("cache")).cache.badgeInfo)
            .length,
      ),
    ).toBe(2);
    await worker.evaluate(() =>
      chrome.storage.sync.set({
        badgeSettings: [{ start: "0", length: "3", search: "BC", sign: "B" }],
      }),
    );
    await expect
      .poll(() =>
        worker.evaluate(
          async () => !(await chrome.storage.local.get("cache")).cache,
        ),
      )
      .toBe(true);
    expect(
      await worker.evaluate(
        async () =>
          (await getCachedBadge("https://app.box.com/file/1", "V1")).matched,
      ),
    ).toBe(true);
    expect(
      await worker.evaluate(async () => {
        try {
          await getCachedBadge("https://app.box.com/file/99", "V1");
        } catch (error) {
          return error.status;
        }
      }),
    ).toBe(403);
    expect(await worker.evaluate(() => calls.includes("refresh"))).toBe(false);
  });
});
test("詳細日時の再描画中に古い応答で別の行を書き換えない", async () => {
  await withExtension(async ({ worker, page }) => {
    await worker.evaluate(async () => {
      globalThis.reads = [];
      globalThis.getInfo = async (url) => {
        const id = url.split("/").pop();
        reads.push(id);
        if (id === "1")
          await new Promise((resolve) => (globalThis.releaseRow = resolve));
        return {
          content_modified_at: "2026-01-02T12:00:00Z",
          modified_by: { name: "User" + id },
        };
      };
      await chrome.storage.sync.set({ detailedDateTime: true });
    });
    await page.goto("https://app.box.com/folder/0");
    await page.evaluate(() => {
      document.body.innerHTML =
        '<div class="files-list"><div class="table-row" data-resin-folder_id="1"><span data-testid="item-last-updated">Today</span></div><div class="table-row"></div></div>';
    });
    await expect.poll(() => worker.evaluate(() => reads.length)).toBe(1);
    await page.evaluate(() =>
      document.body.append(document.createElement("div")),
    );
    await page.waitForTimeout(120);
    expect(await worker.evaluate(() => reads.length)).toBe(1);
    await page.evaluate(() => {
      const row = document.querySelector(".table-row");
      row.setAttribute("data-resin-folder_id", "2");
      row.append(document.createElement("span"));
    });
    const time = page.locator("[data-testid=item-last-updated]");
    await expect(time).toContainText("User2");
    await worker.evaluate(() => releaseRow());
    await page.waitForTimeout(100);
    await expect(time).toContainText("User2");
  });
});

test("名前変更ボタンのない行でも設定を有効にすると秒まで表示する", async () => {
  await withExtension(async ({ worker, page }) => {
    await worker.evaluate(async () => {
      globalThis.getAccessToken = async () => "";
      globalThis.fetch = async (url) =>
        Response.json({
          content_modified_at: String(url).endsWith("/1")
            ? "2026-01-01T12:00:37Z"
            : null,
          modified_at: "2026-01-01T12:00:49Z",
        });
      await chrome.storage.sync.set({ detailedDateTime: false });
    });
    await page.goto("https://app.box.com/folder/0");
    await page.evaluate(() => {
      document.body.innerHTML =
        '<div class="files-list"><div class="table-row" data-resin-file_id="1"><span data-testid="item-last-updated">Today</span></div></div><div role="row" data-resin-folder_id="2"><time data-testid="item-last-updated">Today</time></div>';
    });
    const cells = page.locator("[data-testid=item-last-updated]");
    await expect(cells).toHaveText(["Today", "Today"]);
    await worker.evaluate(() =>
      chrome.storage.sync.set({ detailedDateTime: true }),
    );
    await expect(cells).toHaveText([/\d\d:\d\d:37/, /\d\d:\d\d:49/]);
  });
});

test("差分ツールの拡張子ルールを正規化し、重複を拒否して設定を復元する", async () => {
  await withExtension(async ({ page, worker }) => {
    await page.goto(new URL("options.html", worker.url()).href);
    const tab = page.locator('.tab[data-i18n="diff"]');
    await tab.click();
    await page.locator("#diff-command-options").fill("default.exe");
    await page.locator("#add-diff-rule").click();
    const fields = page.locator("#diff-rules input");
    await fields.first().fill("DOC, .docx, doc");
    await fields.last().fill('"C:\\My Tools\\compare.exe" /view');
    await page.locator("#save").click();
    await expect(page.locator("#unsaved")).toBeVisible();
    await fields.first().fill("DOC, .docx");
    await page.locator("#save").click();
    await expect(page.locator("#unsaved")).toBeHidden();
    await page.reload();
    await tab.click();
    await expect(fields.first()).toHaveValue("doc, docx");
    await expect(fields.last()).toHaveValue(
      '"C:\\My Tools\\compare.exe" /view',
    );
    expect(
      await page.evaluate(
        async () =>
          portableSettings(await chrome.storage.sync.get("diffSettings"))
            .diffSettings.rules[0].extensions,
      ),
    ).toEqual(["doc", "docx"]);
    await page.locator("#diff-rules button").click();
    await expect(page.locator("#unsaved")).toBeVisible();
    await page.locator("#save").click();
    await expect(page.locator("#unsaved")).toBeHidden();
  });
});

test("差分表示で同じ一覧、別フォルダ、履歴の比較に応じてツールと版を選択する", async () => {
  await withExtension(async ({ page, worker }) => {
    await worker.evaluate(async () => {
      await chrome.storage.sync.set({
        diffSettings: {
          diffCommandOptions: "fallback",
          rules: [{ extensions: ["doc", "docx"], command: "word" }],
        },
      });
      globalThis.getAccessToken = async () => "";
      globalThis.getInfo = async (url) => ({
        name: { 1: "Sample.DOC", 2: "Other.docx", 3: "Other.txt" }[
          url.split("/").pop()
        ],
      });
      globalThis.getVersions = async (_, url) => ({
        total_count: url.endsWith("/1") ? 3 : 0,
      });
      globalThis.comparisons = [];
      chrome.runtime.sendNativeMessage = async (_, m) => {
        if (m.method === "showDiff")
          comparisons.push([
            m.commandOptions,
            m.url1,
            m.versionNo1,
            m.url2,
            m.versionNo2,
          ]);
        return { status: "success" };
      };
    });
    const root = "https://app.box.com";
    const file = root + "/file/";
    await page.goto(root + "/folder/10");
    await page.evaluate(() => {
      document.body.innerHTML =
        '<div class="files-list"><div class="table-row is-selected" data-resin-file_id="1">A</div><div class="table-row is-selected" data-resin-file_id="2">B</div></div>';
    });
    await page.getByRole("button", { name: "差分を表示" }).click();
    const calls = () => worker.evaluate(() => comparisons);
    await expect
      .poll(calls)
      .toEqual([["word", file + "1", "V4", file + "2", "V1"]]);
    const menu = (menuItemId, id) =>
      worker.evaluate(
        async ({ menuItemId, linkUrl }) => {
          const [tab] = await chrome.tabs.query({
            active: true,
            currentWindow: true,
          });
          await onChromeMenu({ menuItemId, linkUrl }, tab);
        },
        { menuItemId, linkUrl: file + id },
      );
    await menu("diffMark", 1);
    await page.goto(root + "/folder/20");
    await menu("diffCompare", 1);
    expect(await calls()).toHaveLength(1);
    await page.evaluate(() => {
      document.body.innerHTML =
        '<div class="files-list"><div class="table-row" data-resin-file_id="3">Other</div></div>';
      document.oncontextmenu = (event) => {
        event.preventDefault();
        document.body.insertAdjacentHTML(
          "beforeend",
          '<div role="menu" style="position:fixed;top:10px;left:10px"><button role="menuitem">Share</button></div>',
        );
      };
    });
    await page
      .getByText("Other", { exact: true })
      .click({ button: "right", position: { x: 4, y: 4 } });
    await page
      .locator("[data-boxutils-menu] #trigger")
      .hover({ timeout: 3500 });
    await page.getByRole("menuitem", { name: "比較元と比較" }).click();
    await expect.poll(async () => (await calls()).length).toBe(2);
    expect((await calls())[1]).toEqual([
      "fallback",
      file + "1",
      "V4",
      file + "3",
      "V1",
    ]);
    await menu("diffClear", 3);
    await menu("diffCompare", 3);
    expect(await calls()).toHaveLength(2);
    await page.goto(file + "2");
    await page.evaluate(() => {
      document.body.innerHTML =
        '<button class="bcs-VersionsItemBadge"><span>V2</span></button><button class="bcs-VersionsItemBadge"><span>V1</span></button>';
    });
    const badges = page.locator(".bcs-VersionsItemBadge");
    await expect(badges.first()).toHaveCSS("cursor", "pointer");
    await badges.first().click();
    await badges.last().click();
    await page.locator("#diff-button").click({ timeout: 3500 });
    await expect
      .poll(async () => (await calls())[2])
      .toEqual(["word", file + "2", "V2", file + "2", "V1"]);
  });
});

test("フォルダからプレビューへ遷移した履歴で版番号を読み取り、無効な版は起動前に拒否する", async () => {
  await withExtension(async ({ page, worker }) => {
    await worker.evaluate(async () => {
      await chrome.storage.sync.set({
        diffSettings: { diffCommandOptions: "compare" },
      });
      globalThis.getAccessToken = async () => "";
      globalThis.sentVersions = [];
      chrome.runtime.sendNativeMessage = async (_, m) => {
        if (m.method === "showDiff")
          sentVersions.push([m.url1, m.versionNo1, m.url2, m.versionNo2]);
        return { status: "success" };
      };
    });
    await page.goto("https://app.box.com/folder/8");
    await page.evaluate(() => {
      history.pushState({}, "", "/file/123/version/999?foo=1");
      document.body.innerHTML =
        '<div><button class="bcs-VersionsItemBadge"><span>V12</span></button></div><div><button class="bcs-VersionsItemBadge"><span>V3</span></button></div>';
    });
    const badges = page.locator(".bcs-VersionsItemBadge");
    await expect(badges.first()).toHaveCSS("cursor", "pointer");
    await badges.first().click();
    await badges.last().click();
    const diff = page.locator("#diff-button");
    await diff.click();
    const calls = () => worker.evaluate(() => sentVersions);
    const url = "https://app.box.com/file/123";
    await expect
      .poll(calls, { timeout: 1800 })
      .toEqual([[url, "V12", url, "V3"]]);
    await badges
      .first()
      .evaluate(
        (el) => (el.innerHTML = "<span>Current</span><span> v 12 </span>"),
      );
    await badges.last().evaluate((el) => (el.innerHTML = "<span> 3 </span>"));
    await diff.click();
    await expect.poll(calls, { timeout: 1800 }).toHaveLength(2);
    await badges
      .last()
      .evaluate((el) => (el.innerHTML = "<span>2026/11/20</span>"));
    await diff.click();
    await expect(page.getByRole("alert")).toContainText("バージョン番号");
    expect(await calls()).toHaveLength(2);
  });
});

test("Office 前処理の選択・既定コマンドの継承・旧 Helper の案内", async () => {
  await withExtension(async ({ page, worker }) => {
    await page.goto(new URL("options.html", worker.url()).href);
    const tab = page.locator('.tab[data-i18n="diff"]');
    await tab.click();
    await page.locator("#diff-command-options").fill("default.exe");
    await page.locator("#add-diff-rule").click();
    const mode = page.locator("#diff-rules .diff-mode");
    await expect(mode).toHaveValue("none");
    const exts = page.locator("#diff-rules input").first();
    await exts.fill("ppt");
    await mode.selectOption("both");
    await page.locator("#save").click();
    await expect(page.locator("#unsaved")).toBeVisible();
    await exts.fill("PPTX");
    await page.locator("#save").click();
    await expect(page.locator("#unsaved")).toBeHidden();
    await page.reload();
    await tab.click();
    await expect(mode).toHaveValue("both");
    await mode.selectOption("text");
    await expect(page.locator("#unsaved")).toBeVisible();
    expect(
      await page.evaluate(
        async () =>
          portableSettings(await chrome.storage.sync.get("diffSettings"))
            .diffSettings.rules[0],
      ),
    ).toEqual({ extensions: ["pptx"], preprocess: "both", command: "" });
    await mode.selectOption("both");
    await expect(page.locator("#unsaved")).toBeHidden();
    await page.setViewportSize({ width: 900, height: 720 });
    expect(
      await page
        .locator("#diff-rules")
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    await worker.evaluate(() => {
      globalThis.getInfo = async () => ({ name: "slide.PPTX" });
      globalThis.getAccessToken = async () => "";
      globalThis.getVersions = async () => ({ total_count: 0 });
      globalThis.modes = [];
      globalThis.supported = false;
      chrome.runtime.sendNativeMessage = async (_, m) => {
        if (m.method === "getStatus")
          return {
            status: "success",
            capabilities: supported ? ["officeDiff"] : [],
          };
        modes.push([m.preprocess, m.commandOptions]);
        return { status: "success" };
      };
    });
    await page.goto("https://app.box.com/folder/10");
    await page.evaluate(() => {
      document.body.innerHTML =
        '<div class="files-list"><div class="table-row is-selected" data-resin-file_id="1">A</div><div class="table-row is-selected" data-resin-file_id="2">B</div></div>';
    });
    const diff = page.getByRole("button", { name: "差分を表示" });
    await diff.click();
    await expect(page.getByRole("alert")).toContainText("選択した前処理");
    expect(await worker.evaluate(() => modes)).toEqual([]);
    await worker.evaluate(() => {
      globalThis.supported = true;
    });
    await diff.click();
    await expect
      .poll(() => worker.evaluate(() => modes))
      .toEqual([["both", "default.exe"]]);
    await worker.evaluate(() => {
      chrome.runtime.sendNativeMessage = async (_, m) =>
        m.method === "getStatus"
          ? { status: "success", capabilities: ["officeDiff"] }
          : { status: "error", code: "diffOfficeEmpty", item: 2 };
    });
    await diff.click();
    await expect(page.getByRole("alert")).toContainText(
      "2 件目（V1）: ファイルが 0 バイト",
    );
  });
});

test("Excel 専用モードの保存と旧 Helper の拒否、コマンドなしのセル比較", async () => {
  await withExtension(async ({ page, worker }) => {
    await page.goto(new URL("options.html", worker.url()).href);
    const tab = page.locator('.tab[data-i18n="diff"]');
    await tab.click();
    await page.locator("#add-diff-rule").click();
    const select = page.locator("#diff-rules .diff-mode"),
      fields = page.locator("#diff-rules input");
    await fields.first().fill("docx");
    await select.selectOption("cells");
    await expect(fields.last()).toBeDisabled();
    await page.locator("#save").click();
    await expect(page.locator("#unsaved")).toBeVisible();
    await fields.first().fill(".XLSX");
    await page.locator("#save").click();
    await expect(page.locator("#unsaved")).toBeHidden();
    await page.reload();
    await tab.click();
    await expect(select).toHaveValue("cells");
    expect(
      await page.evaluate(
        async () =>
          portableSettings(await chrome.storage.sync.get("diffSettings"))
            .diffSettings.rules[0],
      ),
    ).toEqual({ extensions: ["xlsx"], preprocess: "cells", command: "" });
    const launches = await worker.evaluate(async () => {
      globalThis.getInfo = async () => ({ name: "Book.XLSX" });
      globalThis.getAccessToken = async () => "";
      const calls = [];
      let capabilities = ["officeDiff"];
      chrome.runtime.sendNativeMessage = async (_, m) => {
        if (m.method === "getStatus") return { capabilities };
        calls.push([m.preprocess, m.commandOptions]);
        return { status: "success" };
      };
      const compare = () =>
        launchDiff(
          ["https://app.box.com/file/123", "https://app.box.com/file/123"],
          ["V1", "V2"],
        );
      await compare().catch((e) =>
        calls.push(e.message === chrome.i18n.getMessage("diffUpdateHelper")),
      );
      capabilities.push("excelDiff");
      await compare();
      return calls;
    });
    expect(launches).toEqual([true, ["cells", ""]]);
    await select.selectOption("sheets");
    await expect(fields.last()).toBeEnabled();
    await fields.last().fill("compare.exe");
    await page.locator("#save").click();
    await expect(page.locator("#unsaved")).toBeHidden();
    await page.reload();
    await tab.click();
    await expect(select).toHaveValue("sheets");
    await expect(select.locator("option:checked")).toHaveText(
      "Excel：シート別比較（値）",
    );
    await select.selectOption("sheetFormulas");
    await page.locator("#save").click();
    await expect(page.locator("#unsaved")).toBeHidden();
    await page.reload();
    await tab.click();
    await expect(select).toHaveValue("sheetFormulas");
    expect(
      await page.evaluate(
        async () =>
          portableSettings(await chrome.storage.sync.get("diffSettings"))
            .diffSettings.rules[0].preprocess,
      ),
    ).toBe("sheetFormulas");
    const results = await worker.evaluate(async () => {
      const actions = [];
      let capabilities = ["excelDiff"];
      chrome.runtime.sendNativeMessage = async (_, m) => {
        if (m.method === "getStatus") return { capabilities };
        actions.push([m.preprocess, m.commandOptions]);
        return { status: "success" };
      };
      const compare = () =>
        launchDiff(
          ["https://app.box.com/file/123", "https://app.box.com/file/123"],
          ["V1", "V2"],
        );
      await compare().catch((e) =>
        actions.push(e.message === chrome.i18n.getMessage("diffUpdateHelper")),
      );
      capabilities.push("sheetGrid");
      await compare();
      return actions;
    });
    expect(results).toEqual([true, ["sheetFormulas", "compare.exe"]]);
  });
});

test("差分の列見出しとコマンド設定例は対象欄だけに反映し、手入力を保護する", async () => {
  await withExtension(async ({ page, worker }) => {
    await page.goto(new URL("options.html", worker.url()).href);
    const tab = page.locator('.tab[data-i18n="diff"]');
    await tab.click();
    const base = page.locator("#diff-command-options");
    const sample = page.locator(
      "#diff-panel > .diff-command-group .diff-examples",
    );
    await expect(sample).toHaveValue("");
    await sample.selectOption("WinMerge");
    await expect(base).toHaveValue(
      '"C:\\Program Files\\WinMerge\\WinMergeU.exe" /e /maximize',
    );
    await expect(page.locator("#unsaved")).toBeVisible();
    await page.locator("#add-diff-rule").click();
    const row = page.locator("#diff-rules > div").first();
    await expect(row.locator("label")).toHaveText([
      "拡張子",
      "前処理",
      "コマンドとオプション",
    ]);
    await row.getByLabel("拡張子", { exact: true }).fill("txt, md");
    const command = row.getByLabel("コマンドとオプション", { exact: true });
    const tool = row.locator(".diff-examples");
    await tool.selectOption("Beyond Compare 5");
    await expect(command).toHaveValue(
      '"C:\\Program Files\\Beyond Compare 5\\BCompare.exe"',
    );
    await expect(base).toHaveValue(/WinMergeU/);
    await command.fill("custom.exe /view");
    page.once("dialog", (d) => d.dismiss());
    await tool.selectOption("KDiff3");
    await expect(command).toHaveValue("custom.exe /view");
    page.once("dialog", (d) => d.accept());
    await tool.selectOption("KDiff3");
    await expect(command).toHaveValue(
      '"C:\\Program Files\\KDiff3\\kdiff3.exe"',
    );
    await expect(tool).toHaveValue("");
    await page.locator("#add-diff-rule").click();
    const second = page.locator("#diff-rules > div").nth(1);
    await second.locator(".diff-extensions").fill("xlsx");
    await second.locator(".diff-mode").selectOption("cells");
    await expect(second.locator(".diff-examples")).toBeDisabled();
    await page.locator("#save").click();
    await expect(page.locator("#unsaved")).toBeHidden();
    await page.reload();
    await tab.click();
    await expect(command).toHaveValue(/KDiff3/);
    await expect(second.locator(".diff-command")).toBeDisabled();
    for (const width of [1280, 920, 540, 380]) {
      await page.setViewportSize({ width, height: 820 });
      expect(
        await page
          .locator("#diff-panel")
          .evaluate((el) => el.scrollWidth <= el.clientWidth),
      ).toBe(true);
      if (width === 920)
        await expect(second.locator("label").first()).toHaveCSS(
          "position",
          "static",
        );
      if (process.env.BU_DIFF_PREVIEW && [1280, 920].includes(width))
        await page
          .locator("#diff-panel")
          .screenshot({ path: "/tmp/bu-diff" + width + ".png" });
    }
  });
});

test("比較元カードから左右を入れ替え、解除する", async () => {
  await withExtension(async ({ page, worker, openPopup }) => {
    await worker.evaluate(async () => {
      globalThis.getInfo = async () => ({
        name: "sample.xlsx",
        path_collection: { entries: [{ name: "Folder" }] },
      });
      globalThis.getAccessToken = async () => "";
      globalThis.getVersions = async () => ({ total_count: 0 });
      await chrome.storage.sync.set({
        diffSettings: { diffCommandOptions: "sample" },
      });
      await chrome.storage.local.set({ retentionDays: 30 });
      chrome.runtime.sendNativeMessage = async (_, m) => {
        if (m.method === "showDiff")
          globalThis.order = [m.url1, m.url2, m.retentionDays];
        return { status: "success" };
      };
      await diffMenu("diffMark", "https://app.box.com/file/11");
    });
    await page.goto("https://app.box.com/file/22");
    const popup = await openPopup();
    await expect(popup.locator("#source-open")).toHaveText("sample.xlsx");
    await expect(popup.locator("#source-path")).toHaveText("Folder");
    await popup.locator("#source-reverse").dispatchEvent("click");
    await expect
      .poll(() =>
        worker.evaluate(
          async () =>
            (await chrome.storage.session.get("diffSource")).diffSource.reverse,
        ),
      )
      .toBe(true);
    await popup.locator("#source-compare").dispatchEvent("click");
    await expect
      .poll(() => worker.evaluate(() => globalThis.order))
      .toEqual([
        "https://app.box.com/file/22",
        "https://app.box.com/file/11",
        30,
      ]);
    await expect.poll(() => popup.isClosed()).toBe(true);
    const next = await openPopup();
    await next.locator("#source-clear").click();
    await expect(next.locator("#source-card")).toBeHidden();
  });
});

test("比較環境診断と端末別キャッシュ管理", async () => {
  await withExtension(async ({ worker, page }) => {
    await worker.evaluate(() => {
      globalThis.current = false;
      globalThis.cleared = 0;
      chrome.runtime.sendNativeMessage = async (_, m) => {
        if (m.method === "getStatus")
          return {
            status: "success",
            version: "0.5.0",
            capabilities: current
              ? ["environmentTests", "cacheManagement", "officeDiff"]
              : [],
            tools: ["C:\\Example\\Compare.exe"],
          };
        if (m.method === "cacheClear") cleared++;
        return {
          status: "success",
          passed: true,
          images: true,
          original: { Files: cleared ? 0 : 2, Bytes: 123 },
          converted: { Files: 0, Bytes: 0 },
          removed: cleared ? 2 : 0,
          skipped: 0,
        };
      };
    });
    await page.goto(new URL("options.html", worker.url()).href);
    await page.locator('[data-tab="diff"]').click();
    await page.locator("#env-probe").click();
    await expect(page.locator("#env-result")).toContainText("対応版");
    await expect(page.locator("#cache-clear")).toBeDisabled();
    await worker.evaluate(() => (globalThis.current = true));
    await page.locator("#env-probe").click();
    await expect(page.locator("#cache-out")).toContainText("123");
    await page.locator("#cache-days").selectOption("30");
    await page.locator("#cache-set").click();
    await expect
      .poll(() =>
        worker.evaluate(
          async () =>
            (await chrome.storage.local.get("retentionDays")).retentionDays,
        ),
      )
      .toBe(30);
    await page.locator("#cache-clear").click();
    expect(await worker.evaluate(() => cleared)).toBe(0);
    page.once("dialog", (dialog) => dialog.accept());
    await page.locator("#cache-clear").click();
    await expect(page.locator("#cache-out")).toContainText("削除 2");
    await page.locator("#env-convert").click();
    await expect(page.locator("#env-out")).toContainText("成功");
    await page.locator("#env-use").click();
    await expect(page.locator("#diff-command-options")).toHaveValue(
      '"C:\\Example\\Compare.exe"',
    );
    await page.locator("#env-command").click();
    await expect(page.locator("#env-out")).toContainText("検出");
  });
});

test("Markdown の基準を選び別フォルダからコピーし、解除する", async () => {
  await withExtension(async ({ page, worker }) => {
    await page.goto("https://app.box.com/folder/10");
    await worker.evaluate(() => {
      const root = { id: "0" },
        project = { id: "10", name: "Project" },
        docs = { id: "11", name: "docs" },
        images = { id: "12", name: "images" };
      globalThis.getInfo = async (url) => {
        const [type, id] = getURLTypeAndIdentifier(url);
        const entries = [root, project];
        if (id === "101") entries.push(docs);
        if (id === "102") entries.push(images);
        return {
          type,
          id,
          name: { 101: "README.md", 102: "図 1.png", 12: "images" }[id],
          path_collection: { entries },
        };
      };
    });
    async function row(id, kind = "file") {
      await page.evaluate(
        ({ id, kind }) => {
          document.body.innerHTML =
            '<div class="files-list"><div class="table-row">Target</div></div>';
          document
            .querySelector(".table-row")
            .setAttribute("data-resin-" + kind + "_id", id);
          document.oncontextmenu = (e) => {
            e.preventDefault();
            document.querySelector("#testmenu")?.remove();
            const menu = document.createElement("div");
            menu.id = "testmenu";
            menu.setAttribute("role", "menu");
            menu.innerHTML = '<button role="menuitem">Share</button>';
            document.body.append(menu);
          };
        },
        { id, kind },
      );
      await page.locator(".table-row").click({ button: "right" });
      await page
        .locator("[data-boxutils-menu] #trigger")
        .hover({ timeout: 4000 });
    }
    const action = (name) => page.getByRole("menuitem", { name });
    await row("101");
    await action("Markdown の基準ファイルに設定").click({ timeout: 3000 });
    await expect(page.locator('[role="status"]')).toContainText("README.md");
    await page.goto("https://app.box.com/folder/12");
    await page.evaluate(() =>
      document.addEventListener(
        "copy",
        () => (window.copied = document.activeElement.value),
      ),
    );
    await row("102");
    await action("Markdown 画像をコピー").click();
    await expect
      .poll(() => page.evaluate(() => window.copied))
      .toBe("![図 1.png](../images/図%201.png)");
    const chromeMenu = (menuItemId, id) =>
      worker.evaluate(
        async ({ menuItemId, id }) => {
          const [tab] = await chrome.tabs.query({
            active: true,
            currentWindow: true,
          });
          await onChromeMenu(
            {
              menuItemId,
              linkUrl: tab.url.split("/folder/")[0] + "/file/" + id,
            },
            tab,
          );
        },
        { menuItemId, id },
      );
    await chromeMenu("mdPath", "102");
    await expect
      .poll(() => page.evaluate(() => window.copied))
      .toBe("../images/図%201.png");
    await chromeMenu("mdBase", "102");
    await expect(page.locator('[role="alert"]')).toContainText(".md");
    await row("12", "folder");
    await expect(action("Markdown 画像をコピー")).toHaveCount(0);
    await action("Markdown リンクをコピー").click();
    await expect
      .poll(() => page.evaluate(() => window.copied))
      .toBe("[images](../images/)");
    // A different origin or a cancelled base must never overwrite the clipboard.
    await worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({
        active: true,
        currentWindow: true,
      });
      await onBoxLink(
        { menuItemId: "mdPath", linkUrl: "https://team.app.box.com/file/102" },
        tab,
      );
    });
    await expect(page.getByRole("alert")).toContainText("同じ Box ドメイン");
    expect(await page.evaluate(() => window.copied)).toBe(
      "[images](../images/)",
    );
    await chromeMenu("mdClear", "101");
    expect(
      await worker.evaluate(() => chrome.storage.session.get("markdownBase")),
    ).toEqual({});
    await row("102");
    await expect(action("Markdown の基準ファイルに設定")).toBeVisible();
    await expect(action("Markdown リンクをコピー")).toHaveCount(0);
  });
});
test("Markdown を閲覧専用で開き、Box エディタや外部画像にアクセスしない", async () => {
  await withExtension(async ({ worker, page }) => {
    const source = [
      "# プロジェクト設計書",
      "",
      "## 概要",
      "**サンプル** と [設計メモ](notes.md#design)",
      "",
      "| 形式 | 用途 |",
      "| --- | --- |",
      "| Markdown | 閲覧 |",
      "",
      "![図](diagram.png)",
      "",
      "![remote](https://example.org/image.png)",
      "",
      "[unsafe](javascript:alert%281%29)",
      "",
      "<img src=https://example.org/test onerror=alert(1)>",
    ].join("\n");
    await page.goto("https://app.box.com/folder/10");
    const context = page.context();
    const network = [];
    context.on("request", (req) => {
      if (/^https?:/.test(req.url())) network.push(req.url());
    });
    await context.route("https://example.org/**", (r) => r.abort());
    await worker.evaluate(
      ({ source, image }) => {
        globalThis.getAccessToken = async () => "";
        globalThis.readerCalls = [];
        globalThis.fetch = async (url, opts) => {
          const u = new URL(url);
          readerCalls.push([u.origin, opts?.method || "GET", u.pathname]);
          const id = u.pathname.split("/")[3];
          if (u.pathname === "/2.0/folders/10/items")
            return Response.json({
              entries: [
                { type: "file", id: "102", name: "notes.md" },
                { type: "file", id: "103", name: "diagram.png" },
              ],
            });
          if (u.pathname.endsWith("/content")) {
            if (id === "103")
              return new Response(
                Uint8Array.from(atob(image), (c) => c.charCodeAt(0)),
              );
            return new Response(id === "101" ? source : "# Design");
          }
          return Response.json({
            id,
            name: id === "104" ? "data.txt" : "README.md",
            permissions: { can_download: id !== "105" },
            size: id === "106" ? 3000000 : 100,
            parent: { id: "10" },
            path_collection: { entries: [{ id: "0" }, { id: "10" }] },
          });
        };
      },
      {
        source,
        image: require("node:fs").readFileSync(
          path.join(__dirname, "../icons/boxutils_16.png"),
          "base64",
        ),
      },
    );
    await page.evaluate(() => {
      document.body.innerHTML =
        '<div class="files-list"><div class="table-row" data-resin-file_id="101">README.md</div></div>';
      document.oncontextmenu = (e) => {
        e.preventDefault();
        document.body.insertAdjacentHTML(
          "beforeend",
          '<div role="menu"><button role="menuitem">Share</button></div>',
        );
      };
    });
    await page.locator(".table-row").click({ button: "right" });
    await page
      .locator("[data-boxutils-menu] #trigger")
      .hover({ timeout: 4000 });
    const opened = context.waitForEvent("page");
    await page
      .getByRole("menuitem", { name: "Markdown を閲覧専用で開く" })
      .click({ timeout: 4000 });
    const reader = await opened;
    await expect(reader.locator("article h1")).toHaveText("プロジェクト設計書");
    await expect(reader.locator("td").first()).toHaveText("Markdown");
    await expect(reader.locator("article img")).toHaveCount(1);
    await expect(reader.locator("article img")).toHaveAttribute(
      "src",
      /^blob:/,
    );
    await expect(
      reader.locator("article [href^='javascript:'],article [contenteditable]"),
    ).toHaveCount(0);
    await expect(reader.locator("#edit")).toHaveAttribute(
      "href",
      "https://app.box.com/file/101",
    );
    await reader.locator("article img").click();
    const zoom = reader.getByRole("dialog");
    await zoom.getByRole("button", { name: "200%" }).click();
    await expect(zoom.getByRole("slider")).toHaveValue("200");
    await zoom.getByRole("button", { name: /最大化/ }).click();
    await expect(zoom).toHaveClass(/maximized/);
    const slider = zoom.getByRole("slider");
    await slider.fill("150");
    await expect(slider).toHaveValue("150");
    await zoom.locator("img").hover();
    await reader.mouse.wheel(0, -100);
    await expect(slider).toHaveValue("165");
    await reader.keyboard.press("Escape");
    await expect(zoom).toHaveCount(0);
    await reader.locator("#outline").click();
    await expect(reader.getByRole("dialog")).toBeVisible();
    await reader.keyboard.press("Escape");
    if (process.env.BU_READER_SHOT)
      await reader.screenshot({ path: process.env.BU_READER_SHOT });
    const panel = await context.newPage();
    await reader.bringToFront();
    await panel.goto(new URL("outline.html", worker.url()).href);
    const headings = panel.locator("li");
    await expect(headings).toHaveCount(2);
    await expect(headings.last()).toContainText("概要");
    await reader.locator("#source").click();
    expect(await reader.locator("#raw").textContent()).toBe(source);
    await expect(headings).toHaveCount(0);
    await reader.locator("#source").click();
    await reader.getByRole("link", { name: "設計メモ" }).click();
    await expect(reader.locator("article h1")).toHaveText("Design");
    await expect(headings).toHaveCount(1);
    await expect(headings.first()).toContainText("Design");
    await panel.close();
    expect(reader.url()).toMatch(/reader.html.*102#design$/);
    const readerUrl = reader.url().split("#")[0];
    for (const [id, error] of [
      ["104", ".md"],
      ["105", "ダウンロード"],
      ["106", "2 MiB"],
    ]) {
      await reader.goto(readerUrl.replace(/102$/, id));
      await expect(reader.locator("main [role=status]")).toContainText(error);
    }
    await reader.close();
    await page.bringToFront();
    const chromeOpened = context.waitForEvent("page");
    await worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({
        active: true,
        currentWindow: true,
      });
      await onChromeMenu(
        { menuItemId: "mdRead", linkUrl: "https://app.box.com/file/102" },
        tab,
      );
    });
    await expect((await chromeOpened).locator("h1")).toHaveText("Design");
    await page.bringToFront();
    await page.evaluate(() => {
      document.body.innerHTML = '<div data-resin-file_id="101"><a href="/file/101"><span>README.MD</span></a><button>Rename</button></div>';
      window.originalClicks = 0;
      document.addEventListener("click", e => {e.preventDefault(); window.originalClicks++;});
    });
    const filename = page.locator("a span");
    expect(await worker.evaluate(async () => (await chrome.storage.sync.get("markdownReader")).markdownReader)).toBeUndefined();
    await filename.click({modifiers:["Shift"]});
    await page.getByText("Rename").click();
    const automatic = context.waitForEvent("page", {timeout:5000});
    await filename.click();
    await expect((await automatic).locator("article h1")).toHaveText("プロジェクト設計書");
    expect(await page.evaluate(() => window.originalClicks)).toBe(2);
    await page.bringToFront();
    await filename.evaluate(n => n.textContent = "normal.pdf");
    await filename.click();
    await worker.evaluate(() => chrome.storage.sync.set({markdownReader:false}));
    await filename.evaluate(n => n.textContent = "README.md");
    await filename.click();
    expect(await page.evaluate(() => window.originalClicks)).toBe(4);
    const calls = await worker.evaluate(() => readerCalls);
    expect(calls.length).toBeGreaterThan(5);
    for (const [origin, method, url] of calls) {
      expect(origin).toBe("https://api.box.com");
      expect(method).toBe("GET");
      expect(url).toMatch(
        /^\/2\.0\/(files\/10[1-6]|files\/10[123]\/content|folders\/10\/items)$/,
      );
    }
    expect(network).toEqual([]);
  });
});

test("閲覧専用ビューアの更新確認は本文を維持し、非表示と無効時には停止する", async () => {
  await withExtension(async ({ worker, page }) => {
    await worker.evaluate(() => {
      globalThis.getAccessToken = async () => "";
      globalThis.versionChecks = 0;
      globalThis.downloads = [];
      globalThis.latest = "1";
      globalThis.fetch = async (input, options) => {
        const url = new URL(input);
        if (options.method && options.method !== "GET") throw Error();
        if (url.pathname.endsWith("/content")) {
          const version = url.searchParams.get("version");
          downloads.push(version);
          return new Response("# Version " + version);
        }
        if (url.searchParams.get("fields") === "id,file_version") {
          versionChecks++;
          if (versionChecks === 2) return new Response(null, { status: 429 });
        }
        return Response.json({
          id: "101",
          name: "README.md",
          file_version: { id: latest },
        });
      };
    });
    await page.clock.install();
    await page.bringToFront();
    await page.goto(
      new URL(
        "reader.html?file=https%3A%2F%2Fapp.box.com%2Ffile%2F101",
        worker.url(),
      ).href,
    );
    const title = page.locator("article h1");
    const update = page.locator("#update");
    const checks = () => worker.evaluate(() => versionChecks);
    await expect(title).toHaveText("Version 1");
    await page.clock.fastForward(61000);
    await expect.poll(checks).toBe(1);
    await expect(update).toBeEmpty();
    const other = await page.context().newPage();
    await other.bringToFront();
    await expect.poll(() => page.evaluate(async () => (await chrome.tabs.getCurrent()).active)).toBe(false);
    await page.clock.fastForward(125000);
    expect(await checks()).toBe(1);
    // Check the visibility guard independently of the active-tab guard.
    const setHidden = (hidden) =>
      page.evaluate((value) => {
        Object.defineProperty(document, "hidden", {
          configurable: true,
          value,
        });
        document.dispatchEvent(new Event("visibilitychange"));
      }, hidden);
    await setHidden(true);
    await page.bringToFront();
    await page.clock.fastForward(125000);
    expect(await checks()).toBe(1);
    await setHidden(false);
    await page.clock.fastForward(100);
    await expect(update).toContainText("再試行");
    await page.clock.fastForward(120000);
    expect(await checks()).toBe(2);
    await worker.evaluate(() =>
      chrome.storage.sync.set({ markdownUpdates: false }),
    );
    await expect(update).toBeEmpty();
    await page.clock.fastForward(360000);
    expect(await checks()).toBe(2);
    await worker.evaluate(() => {
      globalThis.latest = "2";
      return chrome.storage.sync.set({ markdownUpdates: true });
    });
    await page.clock.fastForward(1000);
    await expect(update).toContainText("新しい版");
    await expect(title).toHaveText("Version 1");
    await page.clock.fastForward(360000);
    expect(await checks()).toBe(3);
    expect(await worker.evaluate(() => downloads)).toEqual(["1"]);
    await page.getByRole("button", { name: "最新版を読み込む" }).click();
    await expect(title).toHaveText("Version 2");
    await expect(update).toBeEmpty();
    expect(await worker.evaluate(() => downloads)).toEqual(["1", "2"]);
  });
});
test("閲覧専用のコピー、リンク検査、見出し移動と再読み込み位置", async () => {
  await withExtension(async ({ worker, page }) => {
    await worker.evaluate(async () => {
      await chrome.storage.sync.set({
        copySettings: [
          { name: "Box URL", output: "${url_simple}" },
          {
            name: "Custom",
            output: "ID ${file_id}",
            htmlOutput: '<a href="${url_simple}">Link</a>',
          },
          { name: "Secret", output: "skip", hidden: true },
        ],
      });
      globalThis.getAccessToken = async () => "";
      globalThis.fetch = async (url) => {
        const path = new URL(url).pathname;
        if (path.endsWith("/content"))
          return new Response(
            [
              globalThis.insertSection ? "# 仕様書\n\n## 前書き" : "# 仕様書",
              "[次項](#日本語-api-1)",
              "[リンク](missing.md)",
              "## 日本語 API",
              "段落\n\n".repeat(45),
              "## 日本語 API",
              "メモ\n\n".repeat(50),
            ].join("\n\n"),
          );
        if (path.endsWith("/items")) return Response.json({ entries: [] });
        return Response.json({
          id: "101",
          name: "README.md",
          parent: { id: "10" },
          path_collection: { entries: [{ id: "0" }, { id: "10" }] },
        });
      };
    });
    await page.bringToFront();
    const base = "https://app.box.com/file/101";
    const url = new URL("reader.html", worker.url());
    url.searchParams.set("file", base);
    await page.goto(url.href);
    const capture = () => {
      document.addEventListener(
        "copy",
        (e) => {
          window.saved = [
            document.activeElement.value,
            e.clipboardData.getData("text/html"),
          ];
        },
        true,
      );
      const original = window.copyText;
      window.copyText = (text, html) => {
        const result = original(text, html);
        window.formatted = html;
        return result;
      };
    };
    await page.evaluate(capture);
    await page.locator("#copy").click();
    await expect(page.locator("#copies button")).toHaveCount(2);
    await page.getByRole("button", { name: "Box URL" }).click();
    await expect.poll(() => page.evaluate(() => window.saved?.[0])).toBe(base);
    await page.locator("#copy").click();
    await page.getByRole("button", { name: "Custom" }).click();
    await expect
      .poll(() => page.evaluate(() => window.formatted))
      .toContain(base);
    expect(await page.evaluate(() => window.saved[0])).toBe("ID 101");
    const popup = await page.context().newPage();
    await page.bringToFront();
    await popup.goto(new URL("popup.html", worker.url()).href);
    await popup.evaluate(capture);
    await expect(popup.locator("#name0")).toBeEnabled();
    await popup.locator("#name0").dispatchEvent("click");
    await expect.poll(() => popup.evaluate(() => window.saved?.[0])).toBe(base);
    await popup.close();
    await page.locator("#check").click();
    const report = page.getByRole("dialog");
    await expect(report.locator("li[data-state=mdNotFound]")).toContainText(
      "missing.md",
    );
    await report.locator("li button").click();
    await page.getByRole("link", { name: "次項" }).click();
    const target = page.locator("h2").last();
    await expect(target).toBeInViewport();
    await page.evaluate(() => window.scrollBy(0, 230));
    const y = await page.evaluate(() => scrollY);
    expect(y).toBeGreaterThan(1000);
    const before = await target.evaluate(n => n.getBoundingClientRect().top);
    await worker.evaluate(() => {globalThis.insertSection = true;});
    await Promise.all([
      page.waitForEvent("load"),
      page.locator("#reload").click(),
    ]);
    await expect(target).toBeAttached();
    await expect(page.locator("h2")).toHaveCount(3);
    await expect.poll(() => target.evaluate(n => n.getBoundingClientRect().top)).toBeCloseTo(before,-1);
    await page.locator("#source").click();
    await page.evaluate(() => window.scrollTo(0, 430));
    await Promise.all([page.waitForEvent("load"),page.locator("#reload").click()]);
    await expect(page.locator("#raw")).toBeVisible();
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(430);
  });
});

test("閲覧専用で図・数式・コードをローカル描画し、原文を維持する", async () => {
  await withExtension(async ({ worker, page }) => {
    const text =
      require("node:fs").readFileSync(
        path.resolve(__dirname, "../dev/markdown/Project/rendering.md"),
        "utf8",
      ) +
      "\n\n$$\n" +
      require("node:fs").readFileSync(
        path.resolve(__dirname, "../dev/markdown/Project/guide.md"),
        "utf8",
      ).split("$$")[1] +
      "\n$$\n\n追加 $ r $ と $$x=1$$ です。\n\n価格 $100 と $200、`$x$`\n\n```mermaid\nflowchart LR\n A-->B\n click A \"https://example.org/\"\n```\n\n```mermaid\n%%{init: {}}%%\nflowchart LR\n A-->B\n```\n\n```mermaid\nflowchart LR\n A[<img src=https://example.org/>]\n```\n\n```html\n<img src='https://example.org/test'>\n```\n\n$\\unknowncommand{x}$";
    const external = [];
    page.on("request", (r) => {
      if (/^https?:/.test(r.url())) external.push(r.url());
    });
    await worker.evaluate((text) => {
      globalThis.getAccessToken = async () => "";
      globalThis.fetch = async (url) =>
        url.endsWith("/content")
          ? new Response(text)
          : Response.json({
              id: "101",
              name: "rendering.md",
              size: 4000,
              permissions: { can_download: true },
            });
    }, text);
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto(
      new URL(
        "reader.html?file=https%3A%2F%2Fapp.box.com%2Ffile%2F101",
        worker.url(),
      ).href,
    );
    const diagrams = page.locator("article .zoom img[alt=Mermaid]");
    await expect(diagrams).toHaveCount(4);
    for (const img of await diagrams.all()) await expect(img).toBeVisible();
    await diagrams.first().click();
    await expect(page.locator("dialog[open] img")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(".hljs-keyword")).toHaveText("const");
    await expect(page.locator(".math math mfrac").first()).toBeVisible();
    const formula = page.locator(".math math").last();
    await expect(formula.locator("msqrt")).toHaveCount(2);
    await expect(formula.locator('mo[fence="true"][stretchy="true"]')).toHaveCount(2);
    await expect.poll(() => formula.evaluate(async (math) => {
      await document.fonts.ready;
      return getComputedStyle(math).fontFamily.includes("STIX Two Math") &&
        [...document.fonts].some(font => font.family.includes("STIX Two Math") && font.status === "loaded");
    })).toBe(true);
    await expect(page.locator(".inlineMath math")).toHaveCount(4);
    await expect(page.locator("article")).toContainText(
      "価格 $100 と $200、$x$",
    );
    await expect(page.locator("article")).toContainText(
      "$\\unknowncommand{x}$",
    );
    await expect(
      page.locator("article pre").filter({ hasText: /click A|%%\{init|A\[<img/ }),
    ).toHaveCount(3);
    await expect(page.locator("article img")).toHaveCount(4);
    await page.locator("#source").click();
    expect(await page.locator("#raw").textContent()).toBe(text);
    expect(external).toEqual([]);
  });
});

test("閲覧専用の補足情報・検索・コードコピーと印刷", async () => {
  await withExtension(async ({ worker, page }) => {
    const text = require("node:fs").readFileSync(
      path.resolve(__dirname, "../dev/markdown/Project/rendering.md"),
      "utf8",
    );
    await worker.evaluate((text) => {
      globalThis.getAccessToken = async () => "";
      globalThis.fetch = async (url) =>
        url.endsWith("/content")
          ? new Response(text)
          : Response.json({
              id: "101",
              name: "rendering.md",
              size: 4000,
              permissions: { can_download: true },
            });
    }, text);
    await page.goto(
      new URL(
        "reader.html?file=https%3A%2F%2Fapp.box.com%2Ffile%2F101",
        worker.url(),
      ).href,
    );
    await expect(page.locator("blockquote[data-alert]")).toHaveCount(5);
    await expect(page.locator("footer li a")).toHaveCount(2);
    await page.locator("sup a").first().click();
    await expect(page).toHaveURL(/#note-1$/);
    await page.locator("footer a").last().click();
    await expect(page).toHaveURL(/#note-1-ref-1$/);
    await page.evaluate(() => {
      document.execCommand = () => {
        window.copied = document.querySelector("textarea").value;
        return true;
      };
      window.print = () => {
        window.printed = true;
      };
    });
    await page
      .locator(".codeBox")
      .filter({ hasText: "const total" })
      .locator("button")
      .click();
    expect(await page.evaluate(() => window.copied)).toContain(
      'console.log("合計"',
    );
    await page.locator("#find").click();
    await page.locator("#query").fill("レビュー");
    await expect(page.locator("#count")).toHaveText("1 / 3");
    await page.keyboard.press("Enter");
    await expect(page.locator("#count")).toHaveText("2 / 3");
    await page.locator("#query").fill("const total");
    await expect(page.locator("#count")).toHaveText("1 / 1");
    await page.keyboard.press("Escape");
    await page.locator("#print").click();
    await page.waitForFunction(() => window.printed);
    await page.emulateMedia({ media: "print" });
    await expect(page.locator("header")).toBeHidden();
    await expect(page.locator("article img:visible")).toHaveCount(4);
    await expect(page.locator(".codeBox pre").first()).toBeVisible();
    await expect(page.locator("article button:not(.zoom):visible")).toHaveCount(
      0,
    );
  });
});

test("履歴と逆引き URL をポップアップからコピー", async () => {
  await withExtension(async ({ worker, page, openPopup }) => {
    await page.goto("https://app.box.com/file/123");
    await worker.evaluate(async () => {
      await chrome.storage.local.set({
        driveRoots: { boxdrive_win_absolute: "D:\\Box" },
      });
      globalThis.getAccessToken = async () => "";
      globalThis.fetch = async (endpoint) => {
        const url = new URL(endpoint);
        if (url.pathname.endsWith("/items"))
          return Response.json({
            entries: [{ type: "file", id: "123", name: "a.txt" }],
          });
        if (url.pathname.endsWith("/versions")) {
          const offset = Number(url.searchParams.get("offset"));
          return Response.json({
            total_count: 2,
            limit: 1,
            entries: [
              {
                id: String(2 - offset),
                name: "=test",
                modified_by: { name: "A\tB" },
              },
            ],
          });
        }
        return Response.json({
          file_version: { id: "3" },
          name: "a.txt",
          size: 0,
        });
      };
    });
    for (const id of ["version-list", "copy_web_from_clipboard"]) {
      const popup = await openPopup();
      await popup.evaluate(() => {
        document.execCommand = (command) => {
          if (command === "paste")
            document.activeElement.value = "D:\\Box\\a.txt";
          else window.copied = document.querySelector("textarea").value;
          return true;
        };
      });
      const copied = popup.waitForFunction(() => window.copied);
      await popup.locator("#" + id).dispatchEvent("click");
      const result = await (await copied).jsonValue();
      if (id === "version-list") {
        expect(result.split(/\r?\n/)).toHaveLength(4);
        expect(result).toContain("最新\t3\ta.txt\t0");
        expect(result).toContain("\t1\t'=test\t\t\tA B");
      } else expect(result).toBe("https://app.box.com/file/123");
      await popup.close();
    }
  });
});

test("フォルダツリーで現在位置を追従し、起点変更とお気に入りを使える", async () => {
  await withExtension(async ({ worker, page }) => {
    await worker.evaluate(async () => {
      await chrome.storage.sync.set({
        copySettings: [{ name: "URL", output: "${url_simple}" }],
      });
      await chrome.storage.local.set({
        access_token: crypto.randomUUID(),
        refreshDateTime: Date.now(),
      });
      const folder = (id, name) => ({ id, name, type: "folder" });
      const root = folder("0", "All Files"),
        project = folder("10", "Project"),
        docs = folder("20", "設計書"),
        other = folder("30", "資料");
      globalThis.treeCalls = [];
      globalThis.fetch = async (input) => {
        const u = new URL(input);
        const path = u.pathname.slice(5);
        treeCalls.push(path);
        const data = {
          "users/me": { id: "11" },
          "files/99": {
            id: "99",
            path_collection: { entries: [root, project, docs] },
          },
          "folders/10": { ...project, path_collection: { entries: [root] } },
          "folders/0/items": u.searchParams.has("marker")
            ? { entries: [project] }
            : {
                entries: [other, { type: "file", name: "ignore" }],
                next_marker: "more",
              },
          "folders/10/items": { entries: [docs] },
          "folders/20/items": { entries: [] },
          "folders/30/items": { entries: [] },
        }[path];
        return Response.json(data ?? {});
      };
    });
    await page.goto("https://app.box.com/file/99");
    const panel = await page.context().newPage();
    await page.bringToFront();
    await panel.setViewportSize({ width: 340, height: 550 });
    await panel.goto(new URL("outline.html", worker.url()).href);
    const active = panel.locator("#branches [aria-current]");
    await expect(active).toHaveText("設計書");
    await expect(panel.locator("#branches a")).toHaveCount(4);
    expect(await worker.evaluate(() => treeCalls)).not.toContain(
      "folders/30/items",
    );
    const project = panel.locator('a[data-id="10"]');
    await project.press("ArrowLeft");
    await expect(active).toHaveCount(0);
    await project.press("ArrowRight");
    await expect(active).toHaveText("設計書");
    await project.click({ button: "right" });
    await panel.getByText("お気に入りに追加").click();
    await expect(panel.locator("#branches a")).toHaveCount(5);
    await project.click({ button: "right" });
    await panel.getByText("このフォルダを起点にする").click();
    await expect(panel.locator('a[data-id="0"]')).toHaveCount(0);
    await panel.locator("#locate").click();
    await expect(active).toHaveText("設計書");
    if (process.env.BU_TREE_SHOT)
      await panel.screenshot({ path: process.env.BU_TREE_SHOT });
    await panel.evaluate(() =>
      document.addEventListener("copy", () => {
        window.copied = document.activeElement.value;
      }),
    );
    await project.click({ button: "right" });
    await panel.getByText("コピー · URL").click();
    await expect
      .poll(() => panel.evaluate(() => window.copied))
      .toBe("https://app.box.com/folder/10");
    await project.press("Enter");
    await expect(page).toHaveURL("https://app.box.com/folder/10");
    await expect(active).toHaveText("Project");
    await expect(project).toBeFocused();
    await panel.keyboard.press("ArrowDown");
    await expect(panel.locator('a[data-id="20"]')).toBeFocused();
    await panel.reload();
    await expect(panel.locator("#branches small")).toHaveText("お気に入り");
    await panel.close();
  });
});

test("Box Note 変換は確認後だけ作成し、Markdown に書き出す", async () => {
  await withExtension(async ({ worker, page, openPopup }) => {
    await worker.evaluate(() => {
      globalThis.getAccessToken = async () => "";
      globalThis.posts = [];
      globalThis.fetch = async (input, options) => {
        const path = new URL(input).pathname;
        if (options.method === "POST") {
          posts.push({
            path,
            version: options.headers["Box-Version"],
            body: JSON.parse(options.body),
          });
          if (posts.length === 1)
            return Response.json({
              code: "bad_request",
              message: "private input",
              context_info: { errors: [
                { name: "parent.type", reason: "invalid_parameter", value: "private input" },
              ] },
            }, { status: 400 });
          return posts.length === 2
            ? Response.json({}, { status: 409 })
            : Response.json({ id: "22", type: "file" }, { status: 201 });
        }
        const parent = { id: "33", name: "テスト" };
        if (path.endsWith("folders/33")) return Response.json(parent);
        if (path.endsWith("folders/33/items"))
          return Response.json(new URL(input).searchParams.has("marker")
            ? { entries: [{ name: "SAMPLE (2).boxnote" }] }
            : { entries: [{ name: "sample.boxnote" }], next_marker: "next" });
        if (path.endsWith("files/11/content")) return new Response("# Title");
        if (path.endsWith("files/22/content"))
          return Response.json({
            doc: {
              content: [
                {
                  type: "heading",
                  attrs: { level: 1 },
                  content: [{ type: "text", text: "Title" }],
                },
                {
                  type: "paragraph",
                  content: [
                    { type: "text", text: "本文", marks: [{ type: "strong" }] },
                  ],
                },
                { type: "image" },
              ],
            },
          });
        const id = path.split("/").pop();
        return Response.json({
          id,
          parent,
          name: id === "11" ? "sample.md" : "sample.boxnote",
          permissions: { can_download: id !== "44" },
        });
      };
    });
    await page.goto("https://app.box.com/file/11");
    const popup = await openPopup();
    const opened = page.context().waitForEvent("page");
    await popup.locator("#note-convert").click();
    const tab = await opened;
    await expect(tab.locator("#content")).toHaveValue("# Title");
    await tab.locator("#start").click();
    expect(await worker.evaluate(() => posts)).toEqual([]);
    tab.on("dialog", (d) => d.accept());
    await tab.locator("#start").click();
    await expect(tab.locator("#status")).toContainText(
      "[bad_request, invalid_parameter, parent.type] (HTTP 400)",
    );
    await expect(tab.locator("#status")).not.toContainText("private input");
    await tab.locator("#start").click();
    await expect(tab.locator("#status")).toContainText("連番");
    await expect(tab.locator("#name")).toHaveValue("sample (3)");
    await expect(tab.locator("#content")).toHaveValue("# Title");
    expect(await worker.evaluate(() => posts.length)).toBe(2);
    await tab.locator("#name").fill("別名");
    await tab.locator("#start").click();
    await expect(tab.locator("#result")).toHaveAttribute(
      "href",
      "https://app.box.com/notes/22",
    );
    expect(await worker.evaluate(() => posts[2])).toEqual({
      path: "/2.0/notes/convert",
      version: "2026.0",
      body: {
        content: "# Title",
        content_format: "markdown",
        parent: { type: "folder", id: "33" },
        name: "別名",
      },
    });
    const go = async (path) => {
      const url = new URL("note.html", worker.url());
      url.searchParams.set("source", "https://app.box.com/" + path);
      await tab.goto(url.href);
    };
    await go("notes/22");
    await expect(tab.locator("#content")).toHaveValue(
      "# Title\n\n**本文**",
    );
    await expect(tab.locator("#warnings")).toContainText("image");
    await expect(tab.locator("#start")).toBeHidden();
    const downloading = tab.waitForEvent("download");
    await tab.locator("#download").click();
    expect((await downloading).suggestedFilename()).toBe("sample.md");
    await go("notes/44");
    await expect(tab.locator("#status")).toContainText("ダウンロード");
    await expect(tab.locator("#work")).toBeHidden();
    await go("folder/33");
    await expect(tab.locator("#start")).toBeDisabled();
    await tab.locator("#name").fill("新規");
    await tab.locator("#content").fill("# pasted");
    await expect(tab.locator("#start")).toBeEnabled();
    expect(await worker.evaluate(() => posts.length)).toBe(3);
  });
});

test("Box Note の相対リンクを双方向に変換し、コードや画像を維持する", async () => {
  await withExtension(async ({ worker, page }) => {
    await worker.evaluate(() => {
      globalThis.getAccessToken = async () => "";
      globalThis.sent = [];
      globalThis.imageLookups = 0;
      globalThis.fetch = async (input, options) => {
        const path = new URL(input).pathname;
        const parent = { id: "33", name: "Docs" };
        const path_collection = {
          entries: [{ id: "0", name: "All Files" }, parent],
        };
        if (options.method === "POST") {
          sent.push(JSON.parse(options.body).content);
          return Response.json({ id: "22", type: "file" }, { status: 201 });
        }
        if (path === "/2.0/shared_items") {
          imageLookups++;
          if (
            options.headers.BoxApi !==
            "shared_link=https://app.box.com/s/example"
          )
            throw Error("unexpected lookup");
          return Response.json({ type: "file", id: "66" });
        }
        if (options.headers.BoxApi) throw Error("unexpected link access");
        if (path.endsWith("folders/33/items"))
          return Response.json({
            entries: [
              { type: "file", id: "55", name: "guide.md" },
              { type: "file", id: "66", name: "demo.png" },
            ],
          });
        if (path.endsWith("folders/33"))
          return Response.json({
            ...parent,
            path_collection: { entries: [{ id: "0" }] },
          });
        if (path.endsWith("files/22/content"))
          return Response.json({
            doc: {
              content: [
                {
                  type: "text",
                  text: "🖼 図",
                  marks: [
                    {
                      type: "link",
                      attrs: { href: "https://app.box.com/file/66" },
                    },
                  ],
                },
                {
                  type: "text",
                  text: "普通",
                  marks: [
                    { type: "author_id", attrs: { id: "12345" } },
                    {
                      type: "link",
                      attrs: { href: "https://app.box.com/file/66" },
                    },
                  ],
                },
                {
                  type: "text",
                  text: "![図](./demo.png)",
                  marks: [{ type: "code" }],
                },
                {
                  type: "image",
                  attrs: { alt: "図", src: "https://app.box.com/file/66" },
                },
                {
                  type: "image",
                  attrs: {
                    boxSharedLink: "https://app.box.com/s/example",
                    alt: "挿入",
                  },
                },
                {
                  type: "image",
                  attrs: {
                    boxFileId: "77",
                    alt: "制限",
                    childId: "private.png",
                  },
                },
                {
                  type: "image",
                  attrs: {
                    childId: "private.png",
                    src: "https://app.box.com/file/66?temp=example",
                  },
                },
                {
                  type: "paragraph",
                  content: [
                    {
                      type: "text",
                      text: "資料",
                      marks: [
                        {
                          type: "link",
                          attrs: { href: "https://app.box.com/file/55#part" },
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          });
        const id = path.split("/").pop();
        return Response.json({
          id,
          type: "file",
          name:
            id === "22"
              ? "test.boxnote"
              : id === "55"
              ? "guide.md"
              : "demo.png",
          permissions: { can_download: id !== "77" },
          file_version: { id: "888" },
          parent,
          path_collection,
        });
      };
    });
    const go = async (path) => {
      const url = new URL("note.html", worker.url());
      url.searchParams.set("source", "https://app.box.com/" + path);
      await page.goto(url.href);
    };
    await go("folder/33");
    const content = page.locator("#content");
    await page.locator("#name").fill("test");
    await expect(page.locator("#resolveImages")).toBeChecked();
    await page.locator("#resolveImages").uncheck();
    const sample =
      '[資料](./guide.md#part "title") [資料](./guide.md#part) [欠落](none.md)\n\n![図](./demo.png) `[資料](./guide.md#part)`\n\n```\n[資料](./guide.md#part)\n```';
    await content.fill(sample);
    page.on("dialog", (d) => d.accept());
    await page.locator("#start").click();
    await expect(page.locator("#result")).toBeVisible();
    await expect(content).toHaveValue(sample);
    expect(await worker.evaluate(() => sent)).toEqual([
      sample
        .replace("./guide.md", "https://app.box.com/file/55")
        .replace("./guide.md", "https://app.box.com/file/55"),
    ]);
    await go("folder/33");
    await page.locator("#name").fill("images");
    await content.fill("![図](./demo.png) `![図](./demo.png)`");
    await expect(page.locator("#resolveImages")).toBeChecked();
    await page.locator("#start").click();
    await expect(page.locator("#result")).toBeVisible();
    expect(await worker.evaluate(() => sent[1])).toBe(
      "[🖼 図](https://app.box.com/file/66) `![図](./demo.png)`",
    );
    const note = await page.context().newPage();
    await note.goto("https://app.box.com/notes/22");
    await page
      .context()
      .route("https://notes.box.com/private.png", (route) =>
        route.fulfill({
          path: path.resolve(
            __dirname,
            "../dev/markdown/Project/images/architecture.png",
          ),
        }),
      );
    await page
      .context()
      .route("https://notes.box.com/demo", (route) =>
        route.fulfill({
          contentType: "text/html",
          body: '<img src="/private.png" data-child="private.png">',
        }),
      );
    await note.evaluate(async () => {
      for (const src of [
        "https://notes.box.com/demo",
        "https://app.box.com/empty",
      ]) {
        const frame = document.createElement("iframe");
        const ready = new Promise((resolve) => (frame.onload = resolve));
        frame.src = src;
        document.body.append(frame);
        await ready;
      }
    });
    await page.bringToFront();
    await go("notes/22");
    await expect(page.locator("#manualImages")).toBeHidden();
    await expect(page.locator("#retryCors")).toHaveCount(0);
    await page.locator("#report > summary").click();
    await expect(page.locator("#probeImages, #probeResult, #imageShape")).toHaveCount(0);
    await expect(page.locator("#stats")).toContainText("画像 4 件");
    const logs = [];
    page.on("console", message => {
      if (message.text().startsWith("[BoxUtils Note]")) logs.push(message.text());
    });
    // Chromium may cancel extension downloads in headless persistent contexts.
    // Verify the download event and inspect the exact blob passed to Chrome.
    await page.evaluate(() => {
      const status = document.querySelector("#status");
      window.imageProgress = [];
      new MutationObserver(() => window.imageProgress.push(status.textContent))
        .observe(status, {childList:true});
      const create = URL.createObjectURL.bind(URL);
      URL.createObjectURL = (blob) => {
        window.testArchive = blob;
        return create(blob);
      };
    });
    const download = page.waitForEvent("download", { timeout: 10000 });
    await page.locator("#exportImages").click();
    expect((await download).suggestedFilename()).toBe("test.zip");
    expect(await page.evaluate(() => window.imageProgress)).toContain("画像を処理中（1/1）");
    await expect(page.locator("#manualImages")).toBeHidden();
    const archive = test.info().outputPath("note.zip");
    const fs = require("node:fs");
    fs.mkdirSync(path.dirname(archive), { recursive: true });
    fs.writeFileSync(
      archive,
      Buffer.from(
        await page.evaluate(async () =>
          Array.from(new Uint8Array(await window.testArchive.arrayBuffer())),
        ),
      ),
    );
    const unzip = (...args) =>
      require("node:child_process").execFileSync("unzip", args);
    unzip("-t", archive);
    expect(unzip("-p", archive, "README.md").toString()).toContain(
      "![](./images/image-1.png)",
    );
    expect(
      unzip("-p", archive, "images/image-1.png").subarray(1, 4).toString(),
    ).toBe("PNG");
    await page
      .context()
      .route("https://app.box.com/private.png", (route) =>
        route.request().resourceType() === "fetch" ? route.fulfill({headers:{"Access-Control-Allow-Origin":"*"},contentType:"text/html",body:"<html></html>"}) : route.fulfill({
          path: path.resolve(
            __dirname,
            "../dev/markdown/Project/images/architecture.png",
          ),
        }),
      );
    await note
      .frame({ url: "https://notes.box.com/demo" })
      .evaluate(async () => {
        const img = document.images[0];
        img.src = "https://app.box.com/private.png";
        await img.decode();
      });
    await page.locator("#exportImages").click();
    await expect(page.locator("#status")).toContainText("画像 1 · Box の応答");
    const manual = page.locator("#imageInputs input");
    await expect(manual).toBeVisible();
    await manual.setInputFiles(path.resolve(__dirname, "../dev/markdown/Project/images/alternate.png"));
    const localDownload = page.waitForEvent("download", { timeout: 10000 });
    await page.locator("#exportImages").click();
    expect((await localDownload).suggestedFilename()).toBe("test.zip");
    fs.writeFileSync(archive, Buffer.from(await page.evaluate(async () =>
      Array.from(new Uint8Array(await window.testArchive.arrayBuffer())))));
    unzip("-t", archive);
    expect(unzip("-p", archive, "README.md").toString()).toContain("![](./images/image-1.png)");
    expect(unzip("-p", archive, "images/image-1.png").subarray(1,4).toString()).toBe("PNG");
    await page.locator("#imageInputs button").click();
    await expect(page.locator("#imageInputs img")).toBeHidden();
    await page.locator("#imageInputs [role=group]").evaluate(row => {
      const data = new DataTransfer();
      const canvas = document.createElement("canvas");
      const bytes = Uint8Array.from(atob(canvas.toDataURL().split(",")[1]), c=>c.charCodeAt(0));
      data.items.add(new File([bytes], "paste.png", {type:"image/png"}));
      row.dispatchEvent(new ClipboardEvent("paste", {clipboardData:data}));
    });
    await expect(page.locator("#imageInputs img")).toBeVisible();
    await page.locator("#imageInputs button").click();
    let retries=0;
    await page.context().route("https://app.box.com/private.png", async route=>{
      retries++;
      const headers=await route.request().allHeaders();
      expect(headers.cookie).toBeUndefined();
      expect(headers.authorization).toBeUndefined();
      expect(headers.referer).toBeUndefined();
      await route.fulfill({
        headers: {"Access-Control-Allow-Origin":"*"},
        contentType:"image/png",
        path:path.resolve(__dirname,"../dev/markdown/Project/images/architecture.png"),
      });
    });
    expect(retries).toBe(0);
    await expect(page.locator("#exportImages")).toBeEnabled();
    await page.locator("#exportImages").click();
    await expect.poll(() => logs.at(-1)).toBe("[BoxUtils Note] cors-ok");
    expect(retries).toBe(1);
    const parentSrc = "https://app.box.com/test/path/files/22/notes/private.png/representations/png/content/image";
    const origins = [];
    await page.context().route(parentSrc, async route => {
      origins.push(route.request().frame().url());
      await route.fulfill({
        contentType: origins.length === 1 ? "image/png" : "application/octet-stream",
        path: path.resolve(__dirname,"../dev/markdown/Project/images/architecture.png"),
      });
    });
    await note.frame({ url: "https://notes.box.com/demo" }).evaluate(async src => {
      document.images[0].src = src;
      await document.images[0].decode();
    }, parentSrc);
    await page.locator("#exportImages").click();
    await expect.poll(() => logs.at(-1)).toBe("[BoxUtils Note] parent-ok");
    expect(origins).toEqual(["https://notes.box.com/demo","https://app.box.com/notes/22"]);
    await page.context().route(parentSrc, route => route.fulfill({
      contentType: "text/html", body: "<html>private-response</html>",
    }));
    await page.locator("#exportImages").click();
    await expect.poll(() => logs.at(-1)).toBe("[BoxUtils Note] html");
    await expect(page.locator("#status")).toContainText("Box の応答");
    expect(logs.join(" ")).not.toMatch(/https:|private|children|notes\//);
    await expect(content).toHaveValue(
      "[🖼 図](https://app.box.com/file/66)\n\n[普通](https://app.box.com/file/66)\n\n`![図](./demo.png)`\n\n![図](https://app.box.com/file/66)\n\n[資料](https://app.box.com/file/55#part)",
    );
    await expect(page.locator("#warnings")).not.toContainText("author_id");
    expect(await worker.evaluate(() => imageLookups)).toBe(0);
    await page.locator("#restoreImages").click();
    await expect(page.locator("#status")).toContainText(
      "復元 1 件、未解決 1 件",
    );
    expect(await worker.evaluate(() => imageLookups)).toBe(1);
    await page.locator("#relative").click();
    await expect(content).toHaveValue(
      "![図](./demo.png)\n\n[普通](./demo.png)\n\n`![図](./demo.png)`\n\n![図](./demo.png)\n\n![挿入](./demo.png)\n\n[資料](./guide.md#part)",
    );
  });
});

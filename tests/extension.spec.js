const { test, expect, chromium } = require("@playwright/test");
const path = require("node:path");

async function withExtension(run, lang = "ja") {
  const root = path.resolve(__dirname, "..");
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
      await expect(options.locator("#save")).toHaveText(ja ? "保存" : "Save");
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
      await expect(popup.locator("#open_folder img")).toHaveAttribute(
        "alt",
        ja ? "フォルダを開く" : "Open folder",
      );
      await popup.locator("#open_file").dispatchEvent("click");
      await expect(popup.locator("#failure")).toContainText(
        ja ? "認証設定" : "Box credentials",
      );
      await expect(popup.locator("#failure")).toContainText(
        ja ? "アクセストークンを更新" : "Refreshing the access token",
      );
      await expect(popup.locator("summary")).toHaveText(
        ja ? "処理履歴" : "History",
      );
      await popup.close();
      await worker.evaluate(() => {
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

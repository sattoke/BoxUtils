const { test, expect, chromium } = require("@playwright/test");
const path = require("node:path");

test("ポップアップからBoxのパスをコピーする", async () => {
  const root = path.resolve(__dirname, "..");
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    headless: true,
    args: [`--disable-extensions-except=${root}`, `--load-extension=${root}`],
  });
  const errors = [];
  context.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  context.on("weberror", (event) => errors.push(event.error().stack));
  try {
    const worker = context.serviceWorkers()[0] ||
      await context.waitForEvent("serviceworker");
    await expect.poll(() => worker.evaluate(async () =>
      (await chrome.storage.sync.get("initialized")).initialized
    )).toBe(true);

    await worker.evaluate(async () => {
      globalThis.calls = [];
      globalThis.getAccessToken = async () => "";
      globalThis.fetch = async (url) => {
        calls.push(url);
        const id = url.split("/").pop();
        const name = { 11: "議事録.boxnote", 22: "表.csv", 33: "資料" }[id];
        return Response.json({
          id, name, path_collection: { entries: [{ name: "All Files" }, { name: "共有" }] },
        });
      };
      await chrome.storage.sync.set({
        copySettings: [{ name: "Path", output: "${boxdrive_win}" }],
      });
    });
    await context.route("https://app.box.com/**", (route) =>
      route.fulfill({ contentType: "text/html", body: "<body>Box</body>" })
    );
    const page = await context.newPage();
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
      const popup = await context.newPage();
      await popup.goto(new URL("popup.html", worker.url()).href);
      await page.bringToFront();
      await popup.getByText("Path", { exact: true }).dispatchEvent("click");
      await expect.poll(() => page.evaluate(() => window.copied))
        .toBe("%USERPROFILE%\\Box\\共有\\" + name);
      expect(await worker.evaluate(() => calls.splice(0))).toEqual([
        "https://api.box.com/2.0/" + endpoint,
      ]);
    }
  } finally {
    await context.close();
    expect(errors).toEqual([]);
  }
});

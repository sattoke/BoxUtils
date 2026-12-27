const root = require("node:path").join(__dirname, "probe"),
  { chromium } = require("playwright");
(async () => {
  const c = await chromium.launchPersistentContext("", {
    channel: "chromium",
    args: ["--disable-extensions-except=" + root, "--load-extension=" + root],
  });
  try {
    const assert = require("node:assert/strict");
    const p = await c.newPage();
    await p.goto("chrome://extensions/");
    const id = await p.evaluate(
      () =>
        document
          .querySelector("extensions-manager")
          .shadowRoot.querySelector("extensions-item-list")
          .shadowRoot.querySelector("extensions-item").id,
    );
    await c.route("https://app.box.com/**", (r) =>
      r.fulfill({
        headers: {
          "Content-Security-Policy": r.request().url().endsWith("124")
            ? "img-src 'none'"
            : "img-src blob:",
        },
        contentType: "text/html",
        body: '<div class="MarkdownPreviewContent"><div class="ProseMirror" contenteditable="true"><p><span data-src="./images/architecture.png">private-string</span><img src="./images/alternate.png"></p><a href="./docs/">BU-MD-B</a><a href="./notes.md">BU-MD-C</a></div></div><textarea>BU-MD-A private-string</textarea>',
      }),
    );
    for (const file of [123, 124]) {
      await p.goto("https://app.box.com/file/" + file);
      const popup = await c.newPage();
      await popup.goto("chrome-extension://" + id + "/popup.html");
      await p.bringToFront();
      await popup.locator("#run").dispatchEvent("click");
      await popup.waitForFunction(
        () => document.querySelector("textarea").value.length > 0,
      );
      console.log(await popup.locator("#status").innerText());
      const [r] = JSON.parse(await popup.locator("textarea").inputValue());
      assert.equal(r.pageBlob, file === 123);
      assert.equal(r.editors[0].editable, true);
      assert.deepEqual(r.editors[0].nodes[1].attrs["data-src"].found, [
        "architecture.png",
      ]);
      assert.deepEqual(r.editors[0].nodes[2].attrs.src.found, [
        "alternate.png",
      ]);
      assert.deepEqual(r.sources[0].found, ["BU-MD-A"]);
      assert(!JSON.stringify(r).includes("private-string"));
      assert.equal(r.refs[0].attribute, "relative");
      assert.equal(r.refs[0].property, "same-origin");
      await popup.close();
    }
  } finally {
    await c.close();
  }
})();

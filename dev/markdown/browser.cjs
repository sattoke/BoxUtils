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
  for (const name of ["view.js"])
    fs.copyFileSync(path.join(__dirname, name), path.join(root, "src", name));
  manifest.content_scripts = [
    {
      matches: ["https://app.box.com/*"],
      js: ["src/check-policy.js"],
      world: "MAIN",
    },
    {
      matches: ["https://app.box.com/*"],
      js: ["src/markdown-path.js", "src/view.js", "src/check-view.js"],
    },
  ];
  fs.writeFileSync(path.join(root, "manifest.json"), JSON.stringify(manifest));
  // Test on a controlled page. Only a synthetic pixel is tested in the page
  // world; no Box data, extension APIs or user images enter this check.
  fs.writeFileSync(
    path.join(root, "src/check-policy.js"),
    `
    document.addEventListener("test-policy",async()=>{
      const canvas=document.createElement("canvas");
      canvas.width=canvas.height=1;
      const blob=await new Promise(done=>canvas.toBlob(done));
      const url=URL.createObjectURL(blob);
      let ok=false;
      try{const pixel=new Image();pixel.src=url;await pixel.decode();ok=true}catch{}
      finally{URL.revokeObjectURL(url)}
      document.dispatchEvent(new CustomEvent("test-policy-result",{detail:ok}));
    });
  `,
  );
  // Mount only in our test fixture, never identify a Box view by heuristics.
  fs.writeFileSync(
    path.join(root, "src/check-view.js"),
    `
 const region=document.querySelector("#synthetic-render-only");
 if(region){
 document.addEventListener("test-policy-result",event=>{
 const stop=bindMarkdownPreview(region,{images:event.detail===true,links:true},(raw,image)=>chrome.runtime.sendMessage({method:"testRelative",raw,image}));
 window.addEventListener("pagehide",stop,{once:true});
 document.addEventListener("test-stop",stop,{once:true});
 },{once:true});
 document.dispatchEvent(new Event("test-policy"));
 }`,
  );
  fs.appendFileSync(
    path.join(root, "src/background.js"),
    `
 chrome.runtime.onMessage.addListener((message,sender,reply)=>{
 if(message.method!=="testRelative")return;
 globalThis.testLookup(message.raw,message.image).then(reply);return true;
 });`,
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
            ],
          });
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
      const ctrl = new AbortController();
      globalThis.testLookup = markdownLookup(
        "https://app.box.com/file/10",
        await folderRequest(null, ctrl.signal),
        ctrl.signal,
        { images: true, links: true },
      );
    }, samples);
    const p = await c.newPage();
    const html = `<meta charset="utf-8"><textarea>![test](images/architecture.png)</textarea><img id="outside" src="images/demo.gif">
 <section id="synthetic-render-only">
 <a id="file" href="./notes.md#heading"><img id="target" src="./images/architecture.png" title="Title" alt="Test" width="120"></a>
 <a id="external" href="https://example.com">test</a><a href="#same">same</a>
 <a id="folder" href="./images/">folder</a><img src="images/architecture.png">
 <img src="images/demo.webp"><img src="images/demo.gif"><img src="images/日本語%20テスト.jpg">
 <img id="missing" src="./images/missing.png" alt="missing">
 </section>`;
    await c.route("**/*", (r) =>
      r.request().isNavigationRequest()
        ? r.fulfill({
            body: html,
            contentType: "text/html",
            headers: r.request().url().endsWith("strict")
              ? { "Content-Security-Policy": "img-src 'none'" }
              : {},
          })
        : r.abort(),
    );
    await p.goto("https://app.box.com/file/10");
    const img = p.locator("#target");
    await expect
      .poll(() =>
        p
          .locator("section img")
          .evaluateAll(
            (nodes) =>
              nodes.filter(
                (n) => n.src.startsWith("blob:") && n.naturalWidth > 0,
              ).length,
          ),
      )
      .toBe(5);
    await expect(p.locator("#file")).toHaveAttribute(
      "href",
      "https://app.box.com/file/32#heading",
    );
    await expect(p.locator("#folder")).toHaveAttribute(
      "href",
      "https://app.box.com/folder/31",
    );
    await expect(p.locator("#external")).toHaveAttribute(
      "href",
      "https://example.com",
    );
    await expect(p.locator("#outside")).toHaveAttribute(
      "src",
      "images/demo.gif",
    );
    await expect(p.locator("#missing")).toHaveAttribute(
      "src",
      "./images/missing.png",
    );
    await expect(img).toHaveAttribute("alt", "Test");
    await expect(img).toHaveAttribute("width", "120");
    const hits = await w.evaluate(() => hits);
    expect(Object.values(hits)).toEqual([1, 1, 1, 1, 1, 1, 1]);
    const previous = await img.getAttribute("src");
    await img.evaluate((n) => n.setAttribute("src", "images/alternate.png"));
    await expect.poll(() => w.evaluate(() => Object.keys(hits).length)).toBe(8);
    await img.evaluate((n) => n.setAttribute("src", "images/demo.gif"));
    await expect.poll(() => img.evaluate((n) => n.naturalWidth)).toBe(1);
    await p.waitForTimeout(600);
    expect(await img.evaluate((n) => n.naturalWidth)).toBe(1);
    expect(
      await p.evaluate(
        (url) =>
          fetch(url).then(
            () => false,
            () => true,
          ),
        previous,
      ),
    ).toBe(true);
    await p
      .locator("#folder")
      .evaluate(
        (n) => (n.outerHTML = '<a id="folder" href="./notes.md">new</a>'),
      );
    await expect(p.locator("#folder")).toHaveAttribute(
      "href",
      "https://app.box.com/file/32",
    );
    await p.evaluate(() => document.dispatchEvent(new Event("test-stop")));
    await expect(img).toHaveAttribute("src", "images/demo.gif");
    await expect(p.locator("#file")).toHaveAttribute(
      "href",
      "./notes.md#heading",
    );
    await expect(p.locator("textarea")).toHaveValue(
      "![test](images/architecture.png)",
    );
    await p.goto("https://app.box.com/file/10?strict");
    await expect(p.locator("#folder")).toHaveAttribute(
      "href",
      "https://app.box.com/folder/31",
    );
    await p.waitForTimeout(500);
    await expect(img).toHaveAttribute("src", "./images/architecture.png");
    console.log(
      "MV3 synthetic render, 4 formats, deduplication, editing, cleanup OK",
    );
  } finally {
    await c.close();
  }
}
main().finally(() => fs.rmSync(root, { recursive: true, force: true }));

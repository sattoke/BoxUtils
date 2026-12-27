const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  vm = require("node:vm");
const listener = { addListener() {} };
const env = vm.createContext({
  URL,
  btoa,
  chrome: {
    runtime: {
      onStartup: listener,
      onInstalled: listener,
      onConnect: listener,
      onMessage: listener,
    },
    storage: { local: { setAccessLevel: async () => {} }, onChanged: listener },
    commands: { onCommand: listener },
    contextMenus: { onClicked: listener },
    i18n: { getMessage: (k) => k },
  },
});
env.importScripts = (name) =>
  vm.runInContext(fs.readFileSync("src/" + name, "utf8"), env);
env.importScripts("background.js");
const origin = "https://team.app.box.com";
const file = (id, name, type = "file") => ({ id, name, type });
function sample(options = {}) {
  const calls = [],
    control = new AbortController();
  const request = async (url) => {
    const u = new URL(url);
    calls.push(u.pathname);
    assert.equal(u.origin, "https://api.box.com");
    if (u.pathname === "/2.0/files/1")
      return Response.json({
        id: "1",
        name: options.name || "README.md",
        parent: { id: "8" },
        path_collection: { entries: ["0", "7", "8"].map((id) => ({ id })) },
      });
    const id = u.pathname.split("/")[3];
    if (id === "5") throw Error("403");
    if (id === "8" && !u.searchParams.has("marker"))
      return Response.json({
        entries: [file("2", "notes.md")],
        next_marker: "more",
      });
    const entries = {
      0: [file("11", "notes.md")],
      7: [file("10", "notes.md")],
      8: [
        file("3", "docs", "folder"),
        file("4", "A#B.md"),
        file("5", "private", "folder"),
        file("6", "日本語 画像.jpg"),
        file("13", "%23.md"),
      ],
      3: [
        file("9", "notes.md"),
        file("12", "images", "folder"),
        ...(options.ambiguous ? [file("99", "NOTES.md")] : []),
      ],
      12: [file("14", "test.png")],
    }[id];
    assert.ok(entries);
    return Response.json({ entries });
  };
  return {
    resolve: env.markdownResolver(origin + "/file/1", request, control.signal),
    calls,
    control,
  };
}
test("階層、同名、エンコード、フラグメントと親の境界", async () => {
  const { resolve } = sample();
  for (const [raw, path] of Object.entries({
    "notes.md": "file/2",
    "../notes.md": "file/10",
    "../../notes.md": "file/11",
    "./DOCS/": "folder/3",
    "./docs/notes.md#architecture": "file/9#architecture",
    "docs/images/./test.png": "file/14",
    "docs/../notes.md": "file/2",
    "日本語 画像.jpg": "file/6",
    "%E6%97%A5%E6%9C%AC%E8%AA%9E%20画像.jpg": "file/6",
    "A%23B.md": "file/4",
    "%2523.md": "file/13",
    ".": "folder/8",
    "..": "folder/7",
  }))
    assert.equal(await resolve(raw), origin + "/" + path);
  for (const raw of [
    "../../../notes.md",
    "%2e%2e/../../notes.md",
    "missing",
    "notes.md/",
    "notes.md/a",
    "docs/test.png",
  ])
    assert.equal(await resolve(raw), null);
  assert.equal(await resolve("docs", true), null);
});
test("外部 URL、ルート相対、アンカー、不正な入力で API を呼ばない", async () => {
  const { resolve, calls } = sample();
  for (const raw of [
    "",
    "//example.com",
    "https://example.com",
    "http://example.com",
    "data:,x",
    "javascript:1",
    "mailto:x",
    "blob:x",
    "/file/1",
    "#local",
    "https://app.box.com/s/a",
    "a%2fb",
    "a%5cb",
    "%00",
    "%xx",
    "%3a",
    "a?b",
    "\\server",
  ])
    assert.equal(await resolve(raw), null);
  assert.equal(calls.length, 0);
});
test("ページ送り、並行処理、失敗キャッシュ、キャンセル", async () => {
  const { resolve, calls, control } = sample();
  await Promise.all(
    ["docs/notes.md", "docs/notes.md", "docs/images", "missing"].map((p) =>
      resolve(p),
    ),
  );
  assert.equal(calls.length, 4);
  await assert.rejects(resolve("private/a"), /403/);
  await assert.rejects(resolve("private/a"), /403/);
  assert.equal(calls.length, 5);
  control.abort();
  await assert.rejects(resolve("notes.md"), { name: "AbortError" });
  assert.equal(
    await sample({ ambiguous: true }).resolve("docs/notes.md"),
    null,
  );
  await assert.rejects(
    sample({ name: "README.txt" }).resolve("notes.md"),
    /source/,
  );
});
test("画像形式、サイズ、ダウンロード拒否、HTML・SVGの除外", async () => {
  for (const [name, type] of [
    ["architecture.png", "png"],
    ["demo.gif", "gif"],
    ["日本語 テスト.jpg", "jpeg"],
    ["demo.webp", "webp"],
  ]) {
    const bytes = fs.readFileSync("dev/markdown/Project/images/" + name);
    const image = await env.markdownRaster(new Response(bytes));
    assert.equal(image.type, "image/" + type);
    assert.deepEqual(Buffer.from(image.base64, "base64"), bytes);
  }
  for (const response of [
    new Response("<svg/>"),
    new Response("<html>"),
    new Response(null, { status: 403 }),
    new Response("ok", { headers: { "content-length": "9999999" } }),
    new Response(new Uint8Array(5242881)),
  ])
    await assert.rejects(env.markdownRaster(response));
});

test("無効・非対象・429の間は追加通信しない", async () => {
  let hits = 0;
  const blocked = async () => {
    hits++;
    throw Object.assign(Error("busy"), { status: 429 });
  };
  const ctrl = new AbortController();
  const lookup = env.markdownLookup(origin + "/file/1", blocked, ctrl.signal, {
    links: true,
    images: false,
  });
  assert.equal(await lookup("a.png", true), null);
  assert.equal(await lookup("#x", false), null);
  assert.equal(hits, 0);
  assert.equal(await lookup("note.md", false), null);
  assert.equal(await lookup("docs/", false), null);
  assert.equal(hits, 1);
  ctrl.abort();
});
test("並列上限と画面離脱時のキュー破棄", async () => {
  let count = 0;
  const ctrl = new AbortController();
  const request = async (url) => {
    if (url.includes("files/1?"))
      return Response.json({
        id: "1",
        name: "test.md",
        parent: { id: "0" },
        path_collection: { entries: [{ id: "0" }] },
      });
    if (url.includes("folders/0/"))
      return Response.json({
        entries: Array.from({ length: 10 }, (_, i) =>
          file(String(i + 2), i + ".png"),
        ),
      });
    count++;
    await new Promise((done) =>
      ctrl.signal.addEventListener("abort", done, { once: true }),
    );
    throw Error("cancel");
  };
  const lookup = env.markdownLookup(origin + "/file/1", request, ctrl.signal, {
    images: true,
  });
  const all = Promise.all(
    Array.from({ length: 10 }, (_, i) => lookup(i + ".png", true)),
  );
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(count, 3);
  ctrl.abort();
  assert.ok((await all).every((x) => x === null));
  assert.equal(count, 3);
});

test("Markdown コピーで生成した相対パスはプレビューで同じ ID に戻る", async () => {
  const { resolve } = sample();
  const root = { id: "0" },
    parent = { id: "7" },
    here = { id: "8" },
    docs = { id: "3", name: "docs" };
  const path = (...entries) => ({ path_collection: { entries } });
  const base = path(root, parent, here);
  for (const [target, expected] of [
    [{ ...file("6", "日本語 画像.jpg"), ...base }, "./日本語%20画像.jpg"],
    [{ ...file("4", "A#B.md"), ...base }, "./A%23B.md"],
    [{ ...file("13", "%23.md"), ...base }, "./%2523.md"],
    [{ ...file("10", "notes.md"), ...path(root, parent) }, "../notes.md"],
    [
      { ...file("9", "notes.md"), ...path(root, parent, here, docs) },
      "./docs/notes.md",
    ],
    [{ ...file("3", "docs", "folder"), ...base }, "./docs/"],
    [{ ...file("8", "here", "folder"), ...path(root, parent) }, "./"],
    [{ ...file("7", "parent", "folder"), ...path(root) }, "../"],
    [{ ...file("0", "root", "folder") }, "../../"],
  ]) {
    const raw = env.markdownCopyText("mdPath", base, target);
    assert.equal(raw, expected);
    assert.equal(
      await resolve(raw),
      origin + "/" + target.type + "/" + target.id,
    );
  }
  assert.equal(
    env.markdownCopyText("mdPath", base, {
      ...file("26", "A&amp;B.md"),
      ...base,
    }),
    "./A%26amp;B.md",
  );
  const img = { ...file("7", "図[1] (a).PNG"), ...base };
  assert.equal(
    env.markdownCopyText("mdImage", base, img),
    "![図\\[1\\] (a).PNG](./図%5B1%5D%20%28a%29.PNG)",
  );
  assert.equal(
    env.markdownCopyText("mdLink", base, { ...file("8", "doc.pdf"), ...base }),
    "[doc.pdf](./doc.pdf)",
  );
  assert.throws(
    () =>
      env.markdownCopyText("mdImage", base, { ...file("2", "x.md"), ...base }),
    /mdImageOnly/,
  );
  assert.throws(
    () =>
      env.markdownCopyText("mdPath", base, { ...img, ...path({ id: "22" }) }),
    /mdHierarchy/,
  );
  assert.throws(
    () =>
      env.markdownCopyText("mdPath", base, {
        ...img,
        ...path(root),
        parent: here,
      }),
    /mdHierarchy/,
  );
});

test("リンク検査は一覧で不在を確認した場合だけ見つからないと判定する", async () => {
  const { resolve, calls } = sample({ ambiguous: true });
  assert.equal(await resolve("docs/missing.png", true, true), "mdNotFound");
  assert.equal(await resolve("docs/images/test.png", true, true), "mdFound");
  assert.equal(await resolve("docs/notes.md", false, true), null);
  assert.equal(await resolve("../../../oops.md", false, true), null);
  assert.equal(await resolve("notes.md/", false, true), null);
  assert.equal(calls.filter((x) => x.endsWith("/content")).length, 0);
});

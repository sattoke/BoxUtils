const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");

function background(resource, info, driveRoots = {}) {
  const url = "https://example.app.box.com/" + resource;
  const listener = { addListener() {} };
  const context = vm.createContext({
    URL,
    setTimeout, clearTimeout,
    importScripts: file => vm.runInContext(fs.readFileSync("src/" + file, "utf8"), context),
    chrome: {
      commands: { onCommand: listener },
      contextMenus: { onClicked: listener },
      i18n: { getMessage: key => require("../_locales/ja/messages.json")[key].message },
      runtime: { getURL: path => "chrome-extension://test/" + path, onStartup: listener, onInstalled: listener, onMessage: listener, onConnect: listener },
      storage: { onChanged: listener, local: { setAccessLevel: async () => {}, get: async () => ({ driveRoots }) } },
      tabs: { query: async () => [{ id: 1, url }] },
    },
  });
  vm.runInContext(fs.readFileSync("src/background.js", "utf8"), context);
  context.getInfo = async (requested) => {
    assert.equal(requested, url);
    assert.ok(info);
    return info;
  };
  return context;
}

test("NotesとファイルはFiles API、フォルダはFolders APIを使う", () => {
  const bg = background("");
  const base = "https://app.box.com/";
  for (const type of ["notes", "file", "folder"]) {
    const collection = type === "folder" ? "folders" : "files";
    assert.equal(bg.getApiEndpoint(base + type + "/123?x=1#section"),
      "https://api.box.com/2.0/" + collection + "/123");
  }
  assert.throws(() => bg.getApiEndpoint(base + "other/123"), /Invalid URL/);
  assert.throws(() => bg.getContentApiEndpoint(base + "notes/123"), /Invalid URL/);
  assert.throws(() => bg.getVersionsApiEndpoint(base + "notes/123"), /Invalid URL/);
});

for (const [type, name] of [["notes", "会議.boxnote"], ["file", "文書.pdf"], ["folder", "資料"]]) {
  test(type + " のファイル名と各OSのパス", async () => {
    const bg = background(type + "/123?x=1", {
      id: "123", name,
      path_collection: { entries: [{ name: "All Files" }, { name: "A B" }, { name: "C" }] },
    });
    assert.equal(await bg.resolveVariable("file_name"), name);
    assert.equal(await bg.resolveVariable("boxdrive_win"), "%USERPROFILE%\\Box\\A B\\C\\" + name);
    assert.equal(await bg.resolveVariable("boxdrive_mac"), "~/Library/CloudStorage/Box-Box/A B/C/" + name);
    assert.equal(await bg.resolveVariable("boxdrive_mac_old"), "~/Box/A B/C/" + name);
  });
}

test("ルートフォルダの表示名を除外する", async () => {
  const bg = background("folder/0", {
    id: "0", name: "All Files", path_collection: { entries: [] },
  });
  assert.equal(await bg.resolveVariable("boxdrive_win"), "%USERPROFILE%\\Box");
});

test("URLの展開、エスケープと置換はAPI不要", async () => {
  const bg = background("notes/123?x=1#part");
  const url = "https://example.app.box.com/notes/123";
  assert.equal(await bg.constructOutput("${url_simple}\\n${url} $${file_name}", "part", "p"),
    url + "\n" + url + "?x=1#p ${file_name}");
});

test("対話認証の中断時に元のエラーを公開しない", async () => {
  const bg = background("");
  bg.getRandomString = () => "state";
  const steps = [];
  bg.chrome.identity = {
    getRedirectURL: () => "https://example.invalid/",
    async launchWebAuthFlow() {
      assert.match(steps.at(-1), /認証と許可/);
      throw new Error("PRIVATE_ERROR");
    },
  };
  await assert.rejects(
    bg.getTokensFromAuthorization("", "", (label) => steps.push(label)),
    { message: "Box の認証が中断されたか、失敗しました。" },
  );
  assert.match(steps.at(-1), /認証と許可/);
});

test("トークン交換の HTTP エラーは応答本文を含めない", async () => {
  const bg = background("");
  bg.getRandomString = () => "state";
  bg.URLSearchParams = URLSearchParams;
  bg.chrome.identity = {
    getRedirectURL: () => "https://example.invalid/",
    async launchWebAuthFlow() {
      return "https://example.invalid/?state=state&code=test";
    },
  };
  const steps = [];
  bg.fetch = async () => new Response("PRIVATE_BODY", { status: 400 });
  await assert.rejects(
    bg.getTokensFromAuthorization("", "", (label) => steps.push(label)),
    { status: 400, message: "Box からエラーが返されました。" },
  );
  assert.match(steps.at(-1), /トークンに交換/);
});

test("Boxのホストとパスを判定し、クエリ中のURLや類似ドメインを除外する", () => {
  const bg = background("");
  for (const url of [
    "https://app.box.com/folder/0",
    "https://team.app.box.com/notes/2?x=1",
    "https://app.box.com/file/3/versions",
  ]) {
    assert.equal(bg.unavailableReason(url), "");
  }
  for (const url of [
    "https://notbox.com/file/123",
    "https://app.box.com.example.org/file/123",
    "https://example.org/?ref=https://app.box.com/file/123",
    "chrome://settings/",
    "http://app.box.com/file/123",
  ]) {
    assert.match(bg.unavailableReason(url, "${url}"), /Boxのページではありません/);
  }
  for (const url of [
    "https://app.box.com/search",
    "https://app.box.com/file/123abc",
    "https://app.box.com/?next=https://app.box.com/file/123",
  ]) {
    assert.ok(bg.unavailableReason(url));
    assert.equal(bg.unavailableReason(url, "${url} ${url_simple} $${file_name}"), "");
    assert.ok(bg.unavailableReason(url, "${url} ${file_name}"));
  }
});

test("共有パスと絶対パスの分離、URLエンコード、macOSのルート", async () => {
  const bg = background("file/1", {
    id: "1", name: "表 #100%.xlsx",
    path_collection: {entries: [{name:"All"}, {name:"A&B"}]},
  }, {
    boxdrive_win: "%USERPROFILE%\\Share\\",
    boxdrive_win_absolute: "D:\\Box Drive\\",
    boxdrive_mac: "/Volumes/Drive/",
    boxdrive_mac_old: "~/Share",
  });
  assert.equal(await bg.resolveVariable("boxdrive_win"), "%USERPROFILE%\\Share\\A&B\\表 #100%.xlsx");
  assert.equal(await bg.resolveVariable("boxdrive_win_absolute"), "D:\\Box Drive\\A&B\\表 #100%.xlsx");
  assert.equal(await bg.resolveVariable("boxdrive_win_file_url"), "file:///D:/Box%20Drive/A%26B/%E8%A1%A8%20%23100%25.xlsx");
  assert.equal(await bg.resolveVariable("boxdrive_mac"), "/Volumes/Drive/A&B/表 #100%.xlsx");
  assert.equal(await bg.resolveVariable("boxdrive_mac_old"), "~/Share/A&B/表 #100%.xlsx");
});

test("未設定時は絶対パスの利用だけを拒否し、通常ルートが絶対パスなら流用する", async () => {
  const root = {id:"0", path_collection:{entries:[]}};
  const bg = background("folder/0", root);
  for (const name of ["boxdrive_win_absolute", "boxdrive_win_file_url"]) {
    await assert.rejects(bg.resolveVariable(name), /絶対ルート/);
  }
  for (const [path, url] of [["D:\\","file:///D:/"], ["D:\\Box","file:///D:/Box"], ["\\\\server\\Share A","file://server/Share%20A"]]) {
    const local = background("folder/0", root, {boxdrive_win:path});
    assert.equal(await local.resolveVariable("boxdrive_win_absolute"), path);
    assert.equal(await local.resolveVariable("boxdrive_win_file_url"), url);
  }
  for (const path of ["D:Box","%USERPROFILE%\\Box","\\\\server","D:\\Box\\..","D:\\%TEMP%"]) {
    assert.equal(bg.isAbsoluteWindowsRoot(path), false);
  }
});

test("日本語と英語のメッセージキー、置換引数、画面からの参照が一致する", () => {
  const en = require("../_locales/en/messages.json");
  const ja = require("../_locales/ja/messages.json");
  assert.deepEqual(Object.keys(ja).sort(), Object.keys(en).sort());
  for (const [key, {message}] of Object.entries(en)) {
    assert.ok(message.trim() && ja[key].message.trim(), key);
    assert.deepEqual(message.match(/\$\d/g)?.sort(), ja[key].message.match(/\$\d/g)?.sort(),key);
  }
  for (const file of fs.readdirSync("src").filter(file => /\.(js|html)$/.test(file))) {
    const source = fs.readFileSync("src/" + file, "utf8");
    for (const [,key] of source.matchAll(/(?:chrome\.i18n\.getMessage\(\s*|data-i18n(?:-\w+)?=)"(\w+)"/g)) {
      assert.ok(Object.hasOwn(en,key), file + " " + key);
    }
  }
});

test("全プリセットの旧書式と不明なアイコンを安全に処理する", () => {
  const bg = background("");
  const presets = vm.runInContext("COPY_PRESETS", bg);
  assert.equal(presets.length, 12);
  for (const {icon, ...legacy} of presets) {
    assert.ok(bg.knownIcon(icon));
    assert.equal(bg.copyIcon({...legacy, name: "Renamed"}), icon);
    assert.equal(bg.copyIcon({...legacy, search: "x"}), "none");
    for (const id of ["none", "constructor", "<svg>", null, {}])
      assert.equal(bg.copyIcon({...legacy, icon: id}), "none");
  }
  assert.equal(bg.copyIcon({output: "custom"}), "none");
});

test("既定コピーは表示対象のみ、旧設定の幅は自動", () => {
  const bg = background("");
  assert.equal(bg.defaultCopyIndex([{}, {}]), 0);
  assert.equal(bg.defaultCopyIndex([{hidden:true, isDefault:true}, {}]), 1);
  assert.equal(bg.defaultCopyIndex([{hidden:true}]), -1);
  assert.equal(bg.defaultCopyIndex([]), -1);
  assert.equal(bg.copyWidth({}), "auto");
  assert.equal(bg.copyWidth({width:"unknown"}), "auto");
});

test("VERSION から開発版、試験版、正式版の manifest を生成する", () => {
  const { execFileSync } = require("node:child_process");
  const dir = fs.mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "boxutils-"));
  try {
    for (const file of ["Makefile", "manifest.json.tmpl"])
      fs.copyFileSync(file, dir + "/" + file);
    function generate(version) {
      fs.writeFileSync(dir + "/VERSION", version + "\n");
      execFileSync("make", ["-B", "manifest.json"], { cwd: dir, stdio: "pipe" });
      return JSON.parse(fs.readFileSync(dir + "/manifest.json", "utf8"));
    }
    for (const suffix of ["-dev", "-beta.1", "-rc.2", ""]) {
      const manifest = generate("0.10.0" + suffix);
      assert.equal(manifest.version, "0.10.0");
      assert.equal(manifest.version_name, suffix ? "0.10.0" + suffix : undefined);
    }
    for (const invalid of ["0.10.0b1", "0.01.0", "0.65536.0", "0.0.0"])
      assert.throws(() => generate(invalid));
    assert.deepEqual(generate(fs.readFileSync("VERSION","utf8").trim()), require("../manifest.json"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("リンクメニューは表示順と元のインデックスを保持し、非表示の既定を出さない", () => {
  const bg = background("");
  const items = bg.linkMenuItems([
    { name: "A", isDefault: true, menuVisible: false },
    { name: "B", hidden: true },
    { name: "C", hidden: true, menuVisible: true },
    { name: "D" },
  ]);
  assert.deepEqual(Array.from(items, item => item.id), [
    "boxutils", "openFolder", "openFile", "folderList", "diffMark", "diffCompare", "diffClear", "mdRead", "mdBase", "copySeparator", "copy-2", "copy-3",
  ]);
  assert.ok(!items[2].targetUrlPatterns.some(pattern => pattern.includes("/folder/")));
  assert.equal(bg.linkMenuItems([]).length, 9);
  for (const action of items.slice(4, 9))
    assert.deepEqual(Array.from(action.targetUrlPatterns), ["https://*.app.box.com/file/*"]);
  assert.ok(bg.linkMenuItems([{name:"A"}]).some(item => item.id === "copy-default"));
  for (const url of ["http://app.box.com/file/1", "https://app.box.com.example/file/1", "bad"])
    assert.equal(bg.boxPage(url), false);
});

test("Box Web 用のルート判定は境界と最長一致を守り、相対移動を拒否する", () => {
  const bg = background("");
  const roots = ["D:\\Box", "D:\\Box\\Local", "%USERPROFILE%\\Box", "\\\\server\\share"];
  const parts = path => bg.webPathParts(path, roots)?.join("/");
  assert.equal(parts("d:/box/LOCAL/a b/日本語.xlsx"), "a b/日本語.xlsx");
  assert.equal(parts("%userprofile%\\box\\"), "");
  assert.equal(parts("\\\\server\\share\\案件"), "案件");
  for (const invalid of ["D:\\BoxOld\\a", "D:\\Box\\..\\a", "D:\\Box\\a:b", "D:\\Box\\a\\\\b", "X:\\Box\\file"])
    assert.equal(parts(invalid), undefined);
});

test("Box Web の逆引きはページをまたぐ同名候補、不正なID、繰り返すマーカーを拒否する", async () => {
  const bg = background("");
  const entry = {name:"Sample",id:"21",type:"file"};
  const page = (entries, next_marker) => ({json: async () => ({entries,next_marker})});
  const pages = [page([entry],"more"),page([{...entry,name:"SAMPLE",id:"22"}])];
  await assert.rejects(bg.findBoxChild("0","Sample",()=>pages.shift()), /複数/);
  await assert.rejects(bg.findBoxChild("0","Sample",()=>page([{...entry,id:"1?bad"}])), {name:"Error"});
  await assert.rejects(bg.findBoxChild("0","Sample",()=>page([],"loop")), {name:"Error"});
});

test("追加変数はファイル・フォルダ・Notes と欠損値に対応し、取得結果を共有する", async () => {
  const bg = background("file/123");
  let requests = 0;
  bg.getInfo = async (_, step, version) => {
    requests++;
    assert.equal(version, true);
    return {name:"draft.2026.xlsx", size:1310720, parent:{name:"Team"},
      created_at:"2026-01-01T10:05:00",modified_at:"2026-01-02T14:22:00",
      created_by:{name:"Alex"},modified_by:{name:"Sam"},version_number:"3"};
  };
  const url = "https://app.box.com/notes/123";
  const result = await bg.prepareCopy({
    output:"${file_id}|${item_type}|${file_size}|${file_size_bytes}|${file_ext}|${file_stem}|${parent_name}|${created_at}|${modified_at}|${created_by}|${modified_by}",
    htmlOutput:"<b>${version} ${file_name}</b>"
  },url);
  assert.equal(result.message,"123|file|1.25 MB|1310720|xlsx|draft.2026|Team|2026/01/01 10:05|2026/01/02 14:22|Alex|Sam");
  assert.equal(result.rich.values.version,"V3");
  assert.equal(requests,1);
  const root = background("folder/0",{name:"Root.v2",size:0});
  assert.equal(await root.constructOutput("${file_stem}|${file_ext}|${version}|${modified_by}|${file_size}|${parent_name}"),"Root.v2||||0 B|");
  assert.equal(bg.itemVariables({name:".env"},"file","1").file_ext,"");
  const local = background("folder/42");
  assert.equal(await local.constructOutput("${file_id}:${item_type}"),"42:folder");
});

test("表の展開は値の改行やタブを列にせず数式の先頭を保護する", () => {
  const bg = background("");
  const row = bg.sheetRow({output:"${file_name}\\t${modified_by}",sheetHeader:true},
    {file_name:"=1+2\tx\ny",modified_by:" @name"});
  assert.equal(bg.sheetText(row),"名前\t更新者\n'=1+2 x y\t' @name");
});

test("一覧は 2,505 件を 3 ページで取得し、項目ごとの API 呼び出しを行わない", async () => {
  const bg = background("");
  const target = new URL("https://app.box.com/folder/0");
  let requests = 0,
    count = 0;
  const request = async (href) => {
    const url = new URL(href);
    assert.equal(url.searchParams.get("limit"), "1000");
    const start = Number(url.searchParams.get("marker") ?? 0);
    assert.equal(start, requests++ * 1000);
    return {
      json: async () => ({
        entries: Array.from(
          { length: Math.min(1000, 2505 - start) },
          (_, i) => ({
            type: "file",
            id: String(start + i + 1),
            name: "Sample" + (start + i + 1),
          }),
        ),
        next_marker: start === 2000 ? null : String(start + 1000),
      }),
    };
  };
  await bg.collectFolderRows(
    target,
    { id: "0", name: "All" },
    {
      depth: 1,
      kind: "file",
      setting: {
        output: "${file_name}\\t${url_simple}",
        sheet: true,
        sheetHeader: true,
      },
    },
    request,
    new AbortController().signal,
    (data) => {
      if (data.rows) {
        assert.ok(data.rows.length <= 100);
        for (const row of data.rows) {
          count++;
          assert.equal(row.rich.sheet.cells[0], "Sample" + count);
          assert.equal(
            row.rich.sheet.cells[1],
            "https://app.box.com/file/" + count,
          );
        }
      }
    },
  );
  assert.equal(count, 2505);
  assert.equal(requests, 3);
});

test("閲覧専用タブの対象は同じ拡張機能の正規の Box ファイル URL に限る", async () => {
  const bg = background("file/123", {
    id: "123", name: "仕様.md",
    path_collection: { entries: [{name:"Root"}, {name:"Project"}] },
  });
  const page = "chrome-extension://test/src/reader.html?file=";
  const file = "https://example.app.box.com/file/123";
  bg.chrome.tabs.query = async () => [{id: 7, url: page + encodeURIComponent(file) + "#section"}];
  assert.equal(await bg.resolveVariable("url_simple"), file);
  assert.equal(await bg.resolveVariable("boxdrive_win"), "%USERPROFILE%\\Box\\Project\\仕様.md");
  assert.equal(bg.readerSource(page.replace("test","other") + file), null);
  for (const url of ["https://evil.example/file/123", file+"?token=x", file+"/extra", "bad", "https://app.box.com/folder/1"])
    assert.equal(bg.readerSource(page + encodeURIComponent(url)), null);
});

test("Box Note の旧形式は本文だけを抽出し、未知の構造は拒否する", () => {
  const { noteMarkdown } = vm.runInNewContext(
    fs.readFileSync("src/markdown-path.js", "utf8") + "\n" +
      fs.readFileSync("src/note-markdown.js", "utf8") + ";({noteMarkdown})",
    { URL },
  );
  assert.equal(noteMarkdown({ atext: { text: "# old" } }).text, "\\# old");
  assert.throws(() => noteMarkdown({ doc: {} }), /format/);
});

test("Box Note の表、チェックリスト、外部リンクと未対応要素を区別する", () => {
  const { noteMarkdown } = vm.runInNewContext(
    fs.readFileSync("src/markdown-path.js", "utf8") + "\n" +
      fs.readFileSync("src/note-markdown.js", "utf8") + ";({noteMarkdown})",
    { URL },
  );
  const text = (text, marks = []) => ({ type: "text", text, marks });
  const block = (type, ...content) => ({ type, content });
  const item = block("check_list_item", block("paragraph", text("確認")));
  item.attrs = { checked: true };
  const row = value => block("table_row", block("table_cell", text(value)));
  const link = href => text("参照", [{ type: "link", attrs: { href } }]);
  const result = noteMarkdown({
    doc: block("doc",
      block("check_list", item),
      block("table", row("列"), row("A|B")),
      block("paragraph", link("https://example.org/")),
      block("paragraph", link("javascript:void(0)")),
    ),
  });
  assert.equal(result.text, "- [x] 確認\n\n| 列 |\n| --- |\n| A\\|B |\n\n[参照](https://example.org/)\n\n参照");
  assert.ok(result.omitted.includes("link"));
});

test("Box Note の往復で入れ子、空段落、数式、相対リンク、コード末尾を整える", () => {
  const { noteMarkdown } = vm.runInNewContext(
    fs.readFileSync("src/markdown-path.js", "utf8") + "\n" +
      fs.readFileSync("src/note-markdown.js", "utf8") + ";({noteMarkdown})",
    { URL },
  );
  const text = text => ({ type: "text", text });
  const item = s => ({ type: "list_item", content: [text(s)] });
  const sub = { type: "bullet_list", content: [item("子")] };
  for (const nested of [sub, { type: "list_item", content: [sub] }]) {
    const { text: result } = noteMarkdown({ doc: { content: [
      { type: "ordered_list", content: [item("親"), nested, item("次")] },
      { type: "paragraph" },
      text("数式 $a^2+b^2=c^2$"),
      { ...text("資料"), marks: [{ type: "link", attrs: { href: "./guide.md" } }] },
      { type: "code_block", attrs: { language: "js" }, content: [text("foo();\n")] },
    ] } });
    assert.equal(result, "1. 親\n   - 子\n2. 次\n\n数式 $a^2+b^2=c^2$\n\n[資料](./guide.md)\n\n```js\nfoo();\n```");
  }
});

test("Box Note の右寄せと相対リンクを保持し、診断には件数だけを返す", () => {
  const { noteMarkdown } = vm.runInNewContext(
    fs.readFileSync("src/markdown-path.js", "utf8") + "\n" +
      fs.readFileSync("src/note-markdown.js", "utf8") + ";({noteMarkdown})",
    { URL },
  );
  const row = (text, alignment) => ({ type: "table_row", content: [{
    type: "table_cell", content: [{ type: "paragraph", attrs: { alignment },
      content: [{ type: "text", text }] }],
  }] });
  const result = noteMarkdown({ doc: { content: [
    { type: "table", content: [row("件数", "center"), row("2", "right")] },
    { type: "text", text: "資料", marks: [{ type: "link", attrs: { url: "./guide.md" } }] },
  ] } });
  assert.equal(result.text, "| 件数 |\n| ---: |\n| 2 |\n\n[資料](./guide.md)");
  assert.deepEqual({ ...result.stats }, { links: 1, tables: 1, images: 0 });
  const headerOnly = noteMarkdown({ doc: { content: [
    { type: "table", content: [row("項目", "center"), row("確認済み")] },
  ] } });
  assert.equal(headerOnly.text, "| 項目 |\n| --- |\n| 確認済み |");
  const centered = noteMarkdown({ doc: { content: [
    { type: "table", content: [row("項目"), row("確認済み", "center")] },
  ] } });
  assert.match(centered.text, /:---:/);
});

test("Box Note 名の連番は既存の番号を進め、長い名前でも絵文字を分割しない", async () => {
  const bg = background("");
  const empty = async () => Response.json({ entries: [] });
  assert.equal(await bg.suggestNoteName("議事録 (9)", "33", empty), "議事録 (10)");
  const stem = "あ".repeat(242);
  assert.equal(await bg.suggestNoteName(stem + "📁資料", "33", empty), stem + " (2)");
});

test("直接挿入画像の空の Box 属性を参照先とせず、属性値を出力しない", () => {
  const { noteMarkdown } = vm.runInNewContext(
    fs.readFileSync("src/note-markdown.js", "utf8") + ";({noteMarkdown})",
    { URL },
  );
  const ref = "12345678-abcd-abcd-abcd-123456789abc";
  const data = {
    assets: { [ref]: {} },
    doc: { content: [{ type: "image", attrs: {
      boxFileId: "", boxSharedLink: "", fileName: "private-photo.png",
      embeddedResourceUuid: ref,
    } }] },
  };
  const result = noteMarkdown(data, "https://app.box.com", () => assert.fail());
  assert.equal(result.stats.images, 1);
  assert.doesNotMatch(JSON.stringify(result), /private|12345678|embeddedResourceUuid/);
});

test("日英ガイドの章・節と固定アンカーが一致し、同梱 HTML のリンクが解決できる", () => {
  function outline(base, other) {
    const md = fs.readFileSync(base + ".md", "utf8");
    const html = fs.readFileSync(base + ".html", "utf8");
    const policy = base.replace("README", "PrivacyPolicy") + ".md";
    const otherPolicy = other.replace("README", "PrivacyPolicy") + ".md";
    assert.ok(md.includes("/master/" + policy + ")"));
    assert.ok(fs.readFileSync(policy, "utf8").includes("](" + otherPolicy + ")"));
    assert.ok(md.includes("](" + other + ".md)"));
    assert.ok(html.includes('href="' + other + '.html"'));
    const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
    const targets = new Set(ids);
    assert.equal(targets.size, ids.length);
    for (const [, key] of html.matchAll(/href="#([^"]+)"/g))
      assert.ok(targets.has(decodeURIComponent(key)), base + "#" + key);
    const sections = [...md.matchAll(
      /^<a id="([^"]+)" name="\1"><\/a>\s*#{2,3} (\d+\.\d*) /gm,
    )].map(([, id, number]) => {
      assert.ok(targets.has(id), id);
      assert.ok(md.includes("](#" + id + ")"), id);
      return [id, number];
    });
    assert.equal(sections.length, (md.match(/^#{2,3} \d+\./gm) || []).length);
    assert.ok(sections.length > 0);
    return sections;
  }
  assert.deepEqual(outline("README", "README.ja"), outline("README.ja", "README"));
});

test("日英ガイドの図が同じ章・節にあり、未参照の画像や HTML への埋め込み漏れがない", () => {
  function figures(base, lang) {
    const md = fs.readFileSync(base + ".md", "utf8");
    const html = fs.readFileSync(base + ".html", "utf8");
    const files = [lang, "common"].flatMap((dir) =>
      fs.readdirSync("docs/" + dir)
        .filter((file) => /\.(png|svg)$/i.test(file))
        .map((file) => "docs/" + dir + "/" + file),
    );
    const used = [];
    const bySection = {};
    let section;
    for (const line of md.split("\n")) {
      const heading = line.match(/^#{2,3} (\d+\.\d*) /);
      if (heading) section = heading[1];
      const image = line.match(/^!\[.+?\]\((docs\/[^)]+)\)/);
      if (!image) continue;
      used.push(image[1]);
      (bySection[section] ??= []).push(image[1].replace("docs/" + lang + "/", ""));
    }
    assert.deepEqual([...new Set(used)].sort(), files.sort());
    assert.equal((html.match(/<img\s+src="data:image\//g) || []).length, used.length);
    for (const names of Object.values(bySection)) names.sort();
    return bySection;
  }
  assert.deepEqual(figures("README", "en"), figures("README.ja", "ja"));
});

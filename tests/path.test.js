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
      runtime: { onInstalled: listener, onMessage: listener, onConnect: listener },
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
  assert.equal(presets.length, 11);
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
    "boxutils", "openFolder", "openFile", "copySeparator", "copy-2", "copy-3",
  ]);
  assert.ok(!items[2].targetUrlPatterns.some(pattern => pattern.includes("/folder/")));
  assert.equal(bg.linkMenuItems([]).length, 3);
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

const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");

function background(resource, info) {
  const url = "https://example.app.box.com/" + resource;
  const listener = { addListener() {} };
  const context = vm.createContext({
    URL,
    chrome: {
      runtime: { onInstalled: listener, onMessage: listener },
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

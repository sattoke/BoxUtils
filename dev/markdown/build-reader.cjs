const fs = require("node:fs");
const { inputs } = require("esbuild").buildSync({
  entryPoints: [
    "dev/markdown/reader-worker.js",
    "dev/markdown/reader-mermaid.js",
  ],
  bundle: true,
  minify: true,
  metafile: true,
  outdir: "src/vendor",
}).metafile;
const packages = new Set(
  Object.keys(inputs)
    .map((file) => file.match(/^node_modules\/((?:@[^/]+\/)?[^/]+)/)?.[1])
    .filter(Boolean),
);
fs.writeFileSync(
  "src/vendor/reader-worker.LICENSE",
  [...packages]
    .sort()
    .map((name) => {
      const dir = "node_modules/" + name;
      return (
        name +
        " " +
        JSON.parse(fs.readFileSync(dir + "/package.json")).version +
        "\n" +
        fs.readFileSync(dir + "/LICENSE", "utf8") +
        (fs.existsSync(dir + "/THIRD_PARTY_NOTICES")
          ? "\n" + fs.readFileSync(dir + "/THIRD_PARTY_NOTICES", "utf8")
          : "")
      );
    })
    .join("\n\n"),
);

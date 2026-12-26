// Run with the repository's Playwright Chromium. No external assets or fonts.
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("@playwright/test");
const root = path.resolve(__dirname, "..");
// Keep picker order independent of filesystem ordering and translations.
async function generateActions(page) {
  const order = require("./action-order.json");
  const dir = path.join(root, "icons", "actions");
  const files = fs.readdirSync(dir).filter((name) => name.endsWith(".svg"));
  const ids = new Set(order);
  if (
    files.length !== order.length ||
    files.some((name) => !ids.has(name.slice(0, -4)))
  )
    throw new Error("icons/actions and dev/action-order.json differ");

  const lines = [];
  for (const id of order) {
    if (!/^[a-z][a-zA-Z0-9]*$/.test(id) || id === "none")
      throw new Error("Invalid icon ID: " + id);
    const source = fs.readFileSync(path.join(dir, id + ".svg"), "utf8");
    const d = await page.evaluate(
      ({ id, source }) => {
        const svg = new DOMParser().parseFromString(
          source,
          "image/svg+xml",
        ).documentElement;
        const shape = svg.firstElementChild;
        const style = {
          viewBox: "0 0 24 24",
          fill: "none",
          stroke: "currentColor",
          "stroke-width": "2",
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        };
        // Only the path geometry is embedded. Reject unsupported styling or transforms.
        if (
          !(svg instanceof SVGSVGElement) ||
          svg.childElementCount !== 1 ||
          !(shape instanceof SVGPathElement) ||
          shape.childElementCount ||
          shape.attributes.length !== 1 ||
          !shape.getAttribute("d")?.trim() ||
          Object.entries(style).some(
            ([key, value]) => svg.getAttribute(key) !== value,
          ) ||
          svg
            .getAttributeNames()
            .some(
              (key) =>
                !Object.hasOwn(style, key) &&
                !["xmlns", "width", "height"].includes(key),
            )
        )
          throw new Error(
            id +
              ".svg: expected a single path with the standard BoxUtils stroke",
          );
        return shape.getAttribute("d").trim();
      },
      { id, source },
    );
    lines.push("  " + id + ": " + JSON.stringify(d) + ",");
  }
  const template = fs.readFileSync(
    path.join(__dirname, "icons.js.tmpl"),
    "utf8",
  );
  const output = template.replace("__PATHS__", () => lines.join("\n"));
  const target = path.join(root, "src", "icons.js");
  if (process.argv.includes("--check")) {
    if (
      fs.readFileSync(target, "utf8").replaceAll("\r\n", "\n") !==
      output.replaceAll("\r\n", "\n")
    )
      throw new Error("src/icons.js is outdated. Run npm run icons.");
  } else fs.writeFileSync(target, output);
}

async function render() {
  const browser = await chromium.launch({ channel: "chromium" });
  try {
    const page = await browser.newPage({ offline: true });
    await generateActions(page);
    if (process.argv.includes("--check")) return;
    const source = fs.readFileSync(
      path.join(root, "icons", "boxutils.svg"),
      "utf8",
    );
    const files = require("../manifest.json").icons;
    for (const [size, file] of Object.entries(files)) {
      const png = await page.evaluate(
        async ({ source, size }) => {
          const img = new Image();
          img.src =
            "data:image/svg+xml;charset=utf-8," + encodeURIComponent(source);
          await img.decode();
          const canvas = document.createElement("canvas");
          canvas.width = canvas.height = Number(size);
          canvas
            .getContext("2d")
            .drawImage(img, 0, 0, canvas.width, canvas.height);
          return canvas.toDataURL().split(",")[1];
        },
        { source, size },
      );
      fs.writeFileSync(path.join(root, file), Buffer.from(png, "base64"));
    }
  } finally {
    await browser.close();
  }
}
render().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

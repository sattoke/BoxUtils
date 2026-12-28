// Run after make package. Use only temporary profiles and generated test data.
const { chromium } = require("@playwright/test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
const root = path.resolve(__dirname, "..");
const manifest = require("../manifest.json");
const baseline = process.argv[2] || "v0.10.0";
assert.ok(["v0.9.0", "v0.10.0"].includes(baseline), "Unsupported baseline");
const name = manifest.version_name || manifest.version;
const zip = path.join(root, "dist", "BoxUtils-" + name + ".zip");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "boxutils-upgrade-"));
const extension = path.join(temp, "extension");
const profile = path.join(temp, "profile");
async function run(check) {
  const context = await chromium.launchPersistentContext(profile, {
    channel: "chromium",
    headless: true,
    args: [
      "--disable-extensions-except=" + extension,
      "--load-extension=" + extension,
    ],
  });
  try {
    const worker =
      context.serviceWorkers()[0] ||
      (await context.waitForEvent("serviceworker", { timeout: 15000 }));
    await check(worker, context);
  } finally {
    await context.close();
  }
}
async function upgrade() {
  fs.mkdirSync(extension);
  const tar = execFileSync("git", ["archive", baseline], {
    cwd: root,
    maxBuffer: 32 * 1024 * 1024,
  });
  execFileSync("tar", ["-xf", "-", "-C", extension], { input: tar });
  let id;
  await run(async (worker, context) => {
    id = new URL(worker.url()).hostname;
    assert.equal(
      await worker.evaluate(() => chrome.runtime.getManifest().version),
      baseline.slice(1),
    );
    await worker.evaluate(async (legacy) => {
      for (
        let i = 0;
        i < 100 && !(await chrome.storage.sync.get("initialized")).initialized;
        i++
      )
        await new Promise((resolve) => setTimeout(resolve, 50));
      if (!(await chrome.storage.sync.get("initialized")).initialized)
        throw Error("Installation timed out");
      const settings = {
        copySettings: [
          {
            name: "Legacy",
            output: "${file_name}",
            htmlOutput: "<b>${file_name}</b>",
            search: "",
            replace: "",
          },
        ],
        detailedDateTime: true,
        badgeSettings: [],
        pathConversionRules: [{ search: "^legacy", replace: "Box" }],
        diffSettings: { diffCommandOptions: "sample" },
      };
      const generated = {
        clientId: crypto.randomUUID(),
        clientSecret: crypto.randomUUID(),
      };
      await chrome.storage.local.set({
        driveRoots: { boxdrive_win: "D:\\Box" },
        testExpected: settings,
        testGenerated: generated,
        ...(legacy ? {} : generated),
      });
      await chrome.storage.sync.set({ ...settings, ...(legacy ? generated : {}) });
    }, baseline === "v0.9.0");
    // Stop the old worker before reloading the unpacked directory.
    await worker.evaluate(() => {
      setTimeout(() => chrome.runtime.reload(), 10);
    });
    await context.pages()[0].waitForTimeout(500);
  });
  fs.rmSync(extension, { recursive: true });
  execFileSync("unzip", ["-q", zip, "-d", extension]);
  await run(async (probe, context) => {
    assert.equal(new URL(probe.url()).hostname, id);
    assert.equal(
      await probe.evaluate(() => chrome.runtime.getManifest().version),
      manifest.version,
    );
    const migrated = await probe.evaluate(async () => {
      for (let i = 0; i < 100; i++) {
        const local = await chrome.storage.local.get([
          "clientId",
          "clientSecret",
          "driveRoots",
          "testExpected",
          "testGenerated",
        ]);
        const sync = await chrome.storage.sync.get();
        if (
          local.clientId === local.testGenerated.clientId &&
          local.clientSecret === local.testGenerated.clientSecret &&
          !("clientId" in sync) &&
          !("clientSecret" in sync)
        ) {
          return (
            local.driveRoots.boxdrive_win === "D:\\Box" &&
            Object.entries(local.testExpected).every(
              ([key, value]) =>
                JSON.stringify(sync[key]) === JSON.stringify(value),
            )
          );
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      return false;
    });
    assert.ok(
      migrated,
      "Upgrade did not preserve settings or migrate the generated client fields",
    );
    const page = await context.newPage();
    await page.goto(new URL("options.html", probe.url()).href);
    await page.waitForSelector(".copy-setting-input-name", {
      state: "attached",
    });
    assert.equal(
      await page.locator(".copy-setting-input-name").first().inputValue(),
      "Legacy",
    );
    await page.locator("#save").click();
    await page.waitForFunction(
      () =>
        document.querySelector("#status").textContent ===
        chrome.i18n.getMessage("saved"),
    );
    assert.ok(
      await probe.evaluate(async () => {
        const { copySettings } = await chrome.storage.sync.get("copySettings");
        return (
          copySettings.length === 1 &&
          copySettings[0].htmlOutput === "<b>${file_name}</b>"
        );
      }),
    );
  });
  console.log("Upgrade from " + baseline + " to " + name + " passed");
}
upgrade()
  .finally(() => fs.rmSync(temp, { recursive: true, force: true }))
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });

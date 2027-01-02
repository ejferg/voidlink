import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  auditWebOsAppInfo,
  packageWebOsIpk,
  sanitizeWebOsVersion,
} from "../scripts/package-ipk.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(__dirname, "..");

describe("@cynthia/webos appinfo.json audit, .ipk packager, and chrome79 CSS invariants", () => {
  it("sanitizes versions strictly to X.Y.Z and audits appinfo.json invariants", () => {
    assert.equal(sanitizeWebOsVersion("v1.2.3"), "1.2.3");
    assert.equal(sanitizeWebOsVersion("1.0.0-rc.1"), "1.0.0");
    assert.throws(() => sanitizeWebOsVersion("1.0"), /Invalid webOS app version/);
    assert.throws(() => sanitizeWebOsVersion(""), /Invalid webOS app version/);

    const appInfo = JSON.parse(fs.readFileSync(path.join(appDir, "webos/appinfo.json"), "utf8"));
    const meta = auditWebOsAppInfo(appInfo);
    assert.equal(meta.id, "io.github.cynthiaplay.cynthia");
    assert.equal(meta.icon, "icon.png");
    assert.equal(meta.largeIcon, "largeIcon.png");

    // Must enforce disableBackHistoryAPI: true for LG Back key 461
    assert.throws(
      () => auditWebOsAppInfo({ ...appInfo, disableBackHistoryAPI: false }),
      /disableBackHistoryAPI: true/
    );
    assert.throws(
      () => auditWebOsAppInfo({ ...appInfo, id: "Com.Invalid.ID" }),
      /lowercase reverse-DNS/
    );
  });

  it("packages a spec-compliant opkg/webOS .ipk archive verifiable by ar and tar", () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cynthia-ipk-test-"));
    try {
      const fakeDist = path.join(tmpRoot, "dist");
      const fakeStage = path.join(tmpRoot, "stage");
      const outIpk = path.join(tmpRoot, "release", "io.github.cynthiaplay.cynthia_1.4.0_all.ipk");
      fs.mkdirSync(path.join(fakeDist, "assets"), { recursive: true });

      fs.copyFileSync(path.join(appDir, "webos/appinfo.json"), path.join(fakeDist, "appinfo.json"));
      fs.copyFileSync(path.join(appDir, "webos/icon.png"), path.join(fakeDist, "icon.png"));
      fs.copyFileSync(path.join(appDir, "webos/largeIcon.png"), path.join(fakeDist, "largeIcon.png"));
      fs.writeFileSync(
        path.join(fakeDist, "index.html"),
        '<!doctype html><html><head><script defer src="./assets/app.js"></script></head><body></body></html>',
        "utf8"
      );
      fs.writeFileSync(path.join(fakeDist, "assets/app.js"), "console.log('cynthia-webos');", "utf8");
      fs.writeFileSync(path.join(fakeDist, ".DS_Store"), "junk", "utf8");
      fs.mkdirSync(path.join(fakeDist, "__MACOSX"), { recursive: true });
      fs.writeFileSync(path.join(fakeDist, "__MACOSX/junk"), "junk", "utf8");

      const result = packageWebOsIpk({
        appDir,
        distDir: fakeDist,
        stageDir: fakeStage,
        outIpk,
        aliasIpk: false,
        releaseVersion: "v1.4.0-beta.1",
        skipBuild: true,
      });

      assert.equal(result.id, "io.github.cynthiaplay.cynthia");
      assert.equal(result.version, "1.4.0");
      assert.ok(fs.existsSync(outIpk));
      assert.equal(
        result.entryNames.some((n) => /\.DS_Store|__MACOSX/i.test(n)),
        false
      );

      // Verify Unix `ar` magic header & exact member order
      const rawBuf = fs.readFileSync(outIpk);
      assert.equal(rawBuf.subarray(0, 8).toString("ascii"), "!<arch>\n");

      try {
        const members = execFileSync("ar", ["-t", outIpk], { encoding: "utf8" })
          .trim()
          .split(/\r?\n/);
        assert.deepEqual(members, ["debian-binary", "control.tar.gz", "data.tar.gz"]);

        const debianBinary = execFileSync("ar", ["-p", outIpk, "debian-binary"], {
          encoding: "utf8",
        });
        assert.equal(debianBinary, "2.0\n");

        const controlTarGz = execFileSync("ar", ["-p", outIpk, "control.tar.gz"]);
        const controlText = execFileSync("tar", ["-xzOf", "-", "./control"], {
          input: controlTarGz,
          encoding: "utf8",
        });
        assert.ok(controlText.includes("Package: io.github.cynthiaplay.cynthia"));
        assert.ok(controlText.includes("Version: 1.4.0"));
        assert.ok(controlText.includes("webOS-Package-Format-Version: 2"));

        const dataTarGz = execFileSync("ar", ["-p", outIpk, "data.tar.gz"]);
        const dataListing = execFileSync("tar", ["-tzf", "-"], {
          input: dataTarGz,
          encoding: "utf8",
        });
        assert.ok(dataListing.includes("./usr/palm/applications/io.github.cynthiaplay.cynthia/appinfo.json"));
        assert.ok(dataListing.includes("./usr/palm/applications/io.github.cynthiaplay.cynthia/index.html"));
        assert.ok(dataListing.includes("./usr/palm/applications/io.github.cynthiaplay.cynthia/icon.png"));
        assert.ok(dataListing.includes("./usr/palm/applications/io.github.cynthiaplay.cynthia/largeIcon.png"));
        assert.ok(dataListing.includes("./usr/palm/applications/io.github.cynthiaplay.cynthia/assets/app.js"));
      } catch (err) {
        if (/** @type {NodeJS.ErrnoException} */ (err).code !== "ENOENT") {
          throw err;
        }
      }
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("emits zero type=module or chrome79-unsafe CSS features in built dist/", () => {
    const distHtmlPath = path.join(appDir, "dist/index.html");
    const assetsDir = path.join(appDir, "dist/assets");
    if (!fs.existsSync(distHtmlPath) || !fs.existsSync(assetsDir)) return;

    const distHtml = fs.readFileSync(distHtmlPath, "utf8");
    assert.equal(distHtml.includes('type="module"'), false, 'dist/index.html must not contain type="module"');

    const cssFiles = fs.readdirSync(assetsDir).filter((f) => f.endsWith(".css"));
    assert.ok(cssFiles.length > 0, "Expected CSS bundle in apps/webos/dist/assets/");
    for (const file of cssFiles) {
      const css = fs.readFileSync(path.join(assetsDir, file), "utf8");
      assert.equal(css.includes("oklch("), false, `${file} must not contain oklch()`);
      assert.equal(css.includes("color-mix("), false, `${file} must not contain color-mix()`);
      assert.equal(css.includes(":focus-visible"), false, `${file} must not contain :focus-visible`);
      assert.equal(css.includes(":has("), false, `${file} must not contain :has()`);
      assert.equal(/(?:^|[;{\s])inset\s*:/.test(css), false, `${file} must not contain inset:`);
      assert.equal(/aspect-ratio\s*:/.test(css), false, `${file} must not contain aspect-ratio:`);
      assert.ok(css.includes("html.is-tv"), `${file} must include html.is-tv compositor fast-path`);
    }
  });
});

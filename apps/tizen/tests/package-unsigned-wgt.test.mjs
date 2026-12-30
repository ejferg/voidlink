import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  applyVersionToConfigXml,
  auditPublicTizenConfigXml,
  packageUnsignedWgt,
  sanitizeTizenVersion,
} from "../scripts/package-unsigned-wgt.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(__dirname, "..");

describe("@voidlink/tizen unsigned .wgt version sanitizer & public packager", () => {
  it("sanitizes release tags and semver strings strictly to X.Y.Z", () => {
    assert.equal(sanitizeTizenVersion("v1.2.3"), "1.2.3");
    assert.equal(sanitizeTizenVersion("V10.20.30"), "10.20.30");
    assert.equal(sanitizeTizenVersion("v0.2.0-rc.1"), "0.2.0");
    assert.equal(sanitizeTizenVersion("1.4.0-beta.2+sha.abcdef"), "1.4.0");
    assert.equal(sanitizeTizenVersion("  2.0.1+build.9  "), "2.0.1");

    for (const invalid of ["", "   ", "1.0", "v1.2", "1.2.3.4", "v1.2.x", "latest", "v-1.0.0"]) {
      assert.throws(
        () => sanitizeTizenVersion(invalid),
        /Invalid Tizen widget version/,
        `Expected sanitizeTizenVersion(${JSON.stringify(invalid)}) to throw`
      );
    }
    assert.throws(() => sanitizeTizenVersion(/** @type {any} */ (null)), /Invalid Tizen widget version/);
  });

  it("updates only <widget version> without modifying required_version", () => {
    const sample = fs.readFileSync(path.join(appDir, "tizen/config.xml"), "utf8");
    const updated = applyVersionToConfigXml(sample, "v2.5.1-rc.3");

    assert.ok(updated.includes('version="2.5.1"'), "Expected widget version to become 2.5.1");
    assert.ok(updated.includes('required_version="6.5"'), "required_version must remain 6.5");
    assert.equal(auditPublicTizenConfigXml(updated).version, "2.5.1");
  });

  it("rejects Partner/Platform privileges and non-X.Y.Z versions in public config.xml audit", () => {
    const validXml = fs.readFileSync(path.join(appDir, "tizen/config.xml"), "utf8");
    assert.doesNotThrow(() => auditPublicTizenConfigXml(validXml));

    const partnerXml = validXml.replace(
      '<tizen:privilege name="http://tizen.org/privilege/system"/>',
      '<tizen:privilege name="http://tizen.org/privilege/systemmanager"/>'
    );
    assert.throws(() => auditPublicTizenConfigXml(partnerXml), /non-public or unapproved privileges/i);

    const badVerXml = validXml.replace(/(<widget\b[^>]*?\bversion=")[^"]+(")/, "$11.0.0-rc.1$2");
    assert.throws(() => auditPublicTizenConfigXml(badVerXml), /does not strictly match X\.Y\.Z/);
  });

  it("packages a flat unsigned .wgt with sanitized version and strips signature XMLs & OS junk", () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "voidlink-wgt-test-"));
    try {
      const fakeDist = path.join(tmpRoot, "dist");
      const fakeStage = path.join(tmpRoot, "stage");
      const outWgt = path.join(tmpRoot, "release", "VoidLinkTizen.wgt");
      fs.mkdirSync(path.join(fakeDist, "assets"), { recursive: true });

      fs.copyFileSync(path.join(appDir, "tizen/config.xml"), path.join(fakeDist, "config.xml"));
      fs.copyFileSync(path.join(appDir, "tizen/icon.png"), path.join(fakeDist, "icon.png"));
      fs.writeFileSync(
        path.join(fakeDist, "index.html"),
        '<!doctype html><html><head><script type="text/javascript" src="$WEBAPIS/webapis/webapis.js"></script></head><body><script defer src="./assets/app.js"></script></body></html>',
        "utf8"
      );
      fs.writeFileSync(path.join(fakeDist, "assets/app.js"), "console.log('voidlink');", "utf8");

      // Inject forbidden signing and OS files that must be stripped before archiving
      fs.writeFileSync(path.join(fakeDist, "author-signature.xml"), "<Signature/>", "utf8");
      fs.writeFileSync(path.join(fakeDist, "signature1.xml"), "<Signature/>", "utf8");
      fs.writeFileSync(path.join(fakeDist, ".DS_Store"), "junk", "utf8");
      fs.mkdirSync(path.join(fakeDist, "__MACOSX"), { recursive: true });
      fs.writeFileSync(path.join(fakeDist, "__MACOSX/junk"), "junk", "utf8");

      const result = packageUnsignedWgt({
        appDir,
        distDir: fakeDist,
        stageDir: fakeStage,
        outWgt,
        releaseVersion: "v1.3.0-rc.2",
        skipBuild: true,
      });

      assert.equal(result.version, "1.3.0");
      assert.ok(fs.existsSync(outWgt), "Expected VoidLinkTizen.wgt to be written");
      assert.ok(result.entryNames.includes("config.xml"));
      assert.ok(result.entryNames.includes("index.html"));
      assert.ok(result.entryNames.includes("icon.png"));
      assert.ok(result.entryNames.includes("assets/app.js"));
      assert.equal(
        result.entryNames.some((n) => /signature|\.DS_Store|__MACOSX|^dist\//i.test(n)),
        false,
        `Unexpected forbidden entry in archive: ${result.entryNames.join(", ")}`
      );

      // Verify ZIP integrity & extracted contents with system `unzip` when available
      try {
        execFileSync("unzip", ["-t", outWgt], { stdio: "pipe" });
        const entries = execFileSync("unzip", ["-Z1", outWgt], { encoding: "utf8" })
          .trim()
          .split(/\r?\n/);
        assert.ok(entries.includes("config.xml"));
        assert.ok(entries.includes("index.html"));
        assert.equal(entries.some((e) => e.startsWith("dist/")), false);

        const extractedConfig = execFileSync("unzip", ["-p", outWgt, "config.xml"], {
          encoding: "utf8",
        });
        assert.ok(extractedConfig.includes('version="1.3.0"'));
        assert.ok(extractedConfig.includes("http://developer.samsung.com/privilege/network.public"));
      } catch (err) {
        if (/** @type {NodeJS.ErrnoException} */ (err).code !== "ENOENT") {
          throw err;
        }
      }
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});

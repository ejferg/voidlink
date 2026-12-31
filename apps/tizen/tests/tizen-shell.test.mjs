import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(__dirname, "..");

describe("@voidlink/tizen thin shell packaging, $WEBAPIS, and chrome79/chrome80 CSS gates", () => {
  it("preserves $WEBAPIS/webapis/webapis.js in index.html and Samsung + system privileges in config.xml", () => {
    const srcHtml = fs.readFileSync(path.join(appDir, "index.html"), "utf8");
    assert.ok(
      srcHtml.includes('<script type="text/javascript" src="$WEBAPIS/webapis/webapis.js"></script>'),
      "apps/tizen/index.html must include $WEBAPIS script tag"
    );

    const srcConfig = fs.readFileSync(path.join(appDir, "tizen/config.xml"), "utf8");
    assert.ok(
      srcConfig.includes('<tizen:privilege name="http://developer.samsung.com/privilege/network.public"/>'),
      "apps/tizen/tizen/config.xml must declare Samsung network.public privilege"
    );
    assert.ok(
      srcConfig.includes('<tizen:privilege name="http://tizen.org/privilege/system"/>'),
      "apps/tizen/tizen/config.xml must declare http://tizen.org/privilege/system privilege"
    );

    const distHtmlPath = path.join(appDir, "dist/index.html");
    const distConfigPath = path.join(appDir, "dist/config.xml");
    if (fs.existsSync(distHtmlPath) && fs.existsSync(distConfigPath)) {
      const distHtml = fs.readFileSync(distHtmlPath, "utf8");
      const distConfig = fs.readFileSync(distConfigPath, "utf8");
      assert.ok(
        distHtml.includes('src="$WEBAPIS/webapis/webapis.js"'),
        'dist/index.html must literally preserve src="$WEBAPIS/webapis/webapis.js"'
      );
      assert.equal(
        distHtml.includes('type="module"'),
        false,
        'dist/index.html must not contain type="module"'
      );
      assert.ok(
        distConfig.includes("http://developer.samsung.com/privilege/network.public"),
        "dist/config.xml must contain Samsung network.public privilege"
      );
      assert.ok(
        distConfig.includes("http://tizen.org/privilege/system"),
        "dist/config.xml must contain http://tizen.org/privilege/system privilege"
      );
    }
  });

  it("emits zero chrome79/chrome80-unsafe CSS features in built dist/assets/*.css", () => {
    const assetsDir = path.join(appDir, "dist/assets");
    if (!fs.existsSync(assetsDir)) return;
    const cssFiles = fs.readdirSync(assetsDir).filter((f) => f.endsWith(".css"));
    assert.ok(cssFiles.length > 0, "Expected at least one CSS bundle in dist/assets/");
    for (const file of cssFiles) {
      const css = fs.readFileSync(path.join(assetsDir, file), "utf8");
      assert.equal(css.includes("oklch("), false, `${file} must not contain oklch()`);
      assert.equal(css.includes("color-mix("), false, `${file} must not contain color-mix()`);
      assert.equal(css.includes(":focus-visible"), false, `${file} must not contain :focus-visible`);
      assert.equal(css.includes(":has("), false, `${file} must not contain :has()`);
      assert.equal(/(?:^|[;{\s])inset\s*:/.test(css), false, `${file} must not contain CSS inset:`);
      assert.equal(/aspect-ratio\s*:/.test(css), false, `${file} must not contain aspect-ratio:`);
      assert.ok(css.includes("html.is-tizen"), `${file} must retain html.is-tizen fast-path rules`);
      assert.ok(css.includes("html.is-tv"), `${file} must include shared html.is-tv fast-path rules`);
    }
  });
});

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { renderAppShellMarkup } from "../src/cynthia-ui/shell-markup.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgDir = path.resolve(__dirname, "..");

describe("@cynthia/client-ui shared shell markup & chrome79/chrome80 CSS invariants", () => {
  it("renders platform-aware app shell markup preserving core 10-foot IDs and escaping labels", () => {
    const tizenHtml = renderAppShellMarkup({
      appName: "Cynthia-Tizen",
      designSystemLabel: "One UI Tizen 2026 × Cynthia TV",
      fpsHintText:
        "Stream refresh cadence (60 FPS recommended on Samsung Tizen TVs for lowest WebRTC latency)",
    });
    assert.ok(tizenHtml.includes('id="video"'));
    assert.ok(tizenHtml.includes('id="home-screen"'));
    assert.ok(tizenHtml.includes('id="radial-menu"'));
    assert.ok(tizenHtml.includes('id="exit-app-dialog"'));
    assert.ok(tizenHtml.includes('aria-label="Cynthia-Tizen"'));
    assert.ok(tizenHtml.includes("Exit Cynthia?"));

    const webosHtml = renderAppShellMarkup({
      appName: "Cynthia-webOS",
      designSystemLabel: "One UI TV × Cynthia webOS",
      fpsHintText: "Stream refresh cadence (60 FPS recommended on LG webOS TVs)",
    });
    assert.ok(webosHtml.includes('aria-label="Cynthia-webOS"'));
    assert.ok(webosHtml.includes("One UI TV × Cynthia webOS"));
    assert.ok(webosHtml.includes("60 FPS recommended on LG webOS TVs"));
    assert.equal(webosHtml.includes("Cynthia-Tizen"), false);

    const escaped = renderAppShellMarkup({ appName: '<script>alert("x")</script>' });
    assert.equal(escaped.includes("<script>"), false);
    assert.ok(escaped.includes("&lt;script&gt;"));
  });

  it("keeps shared styles.css strictly chrome79/chrome80 compatible", () => {
    const css = fs.readFileSync(path.join(pkgDir, "src/cynthia-ui/styles.css"), "utf8");
    // Strip CSS comments before checking forbidden properties/selectors
    const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
    assert.equal(stripped.includes("oklch("), false, "styles.css must not use oklch()");
    assert.equal(stripped.includes("color-mix("), false, "styles.css must not use color-mix()");
    assert.equal(stripped.includes(":focus-visible"), false, "styles.css must not use :focus-visible");
    assert.equal(stripped.includes(":has("), false, "styles.css must not use :has()");
    assert.equal(/(?:^|[;{\s])inset\s*:/.test(stripped), false, "styles.css must not use inset:");
    assert.equal(/aspect-ratio\s*:/.test(stripped), false, "styles.css must not use aspect-ratio:");
    assert.ok(stripped.includes("html.is-tizen"), "styles.css must keep html.is-tizen fast-path");
    assert.ok(stripped.includes("html.is-tv"), "styles.css must include html.is-tv fast-path");
  });
});

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { describe, it } from "node:test";

import { WEB_PLAY_PATH, createBridgeServer } from "../vibepollo-lan-bridge.mjs";

async function invokeServer(server, { method = "GET", url = "/", remoteAddress = "10.0.0.50", headers = {} }) {
  return new Promise((resolve, reject) => {
    const req = new PassThrough();
    /** @type {any} */ (req).method = method;
    /** @type {any} */ (req).url = url;
    /** @type {any} */ (req).headers = Object.assign({ host: "10.0.0.40:47991" }, headers);
    /** @type {any} */ (req).socket = { remoteAddress };

    let statusCode = 200;
    /** @type {Record<string, string>} */
    const respHeaders = {};
    const chunks = [];
    const res = {
      headersSent: false,
      writeHead(code, hdrs) {
        statusCode = code;
        res.headersSent = true;
        if (hdrs) {
          for (const [k, v] of Object.entries(hdrs)) {
            respHeaders[k.toLowerCase()] = String(v);
          }
        }
        return res;
      },
      setHeader(k, v) {
        respHeaders[k.toLowerCase()] = String(v);
      },
      write(chunk) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        return true;
      },
      end(chunk) {
        if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        res.headersSent = true;
        resolve({
          statusCode,
          headers: respHeaders,
          body: Buffer.concat(chunks).toString("utf8"),
        });
      },
    };

    try {
      server.emit("request", req, res);
      req.end();
    } catch (err) {
      reject(err);
    }
  });
}

describe("@voidlink/bridge optional /play static route security & serving", () => {
  it("serves /play/ static bundle over RFC1918 LAN, rejects public IPs (403), and blocks path traversal", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "voidlink-play-route-"));
    try {
      const webDir = path.join(tmpDir, "play");
      fs.mkdirSync(path.join(webDir, "assets"), { recursive: true });
      fs.writeFileSync(path.join(tmpDir, "secret.txt"), "TOP_SECRET", "utf8");
      fs.writeFileSync(
        path.join(webDir, "index.html"),
        '<!doctype html><html><head><title>VoidLink Web</title></head><body><script src="./assets/app.js"></script></body></html>',
        "utf8"
      );
      fs.writeFileSync(path.join(webDir, "assets/app.js"), "console.log('ok');", "utf8");

      const bridge = createBridgeServer({
        listenPort: 47991,
        hostName: "Gaming-PC",
        webClientDir: webDir,
      });

      // 1. Public IP rejected by Bridge allowlist before reaching /play
      const pubRes = await invokeServer(bridge.server, {
        url: `${WEB_PLAY_PATH}/`,
        remoteAddress: "8.8.8.8",
      });
      assert.equal(pubRes.statusCode, 403);

      // 2. GET /play redirects to /play/ so relative ./assets/ resolve cleanly
      const redirRes = await invokeServer(bridge.server, {
        url: WEB_PLAY_PATH,
        remoteAddress: "10.0.0.50",
      });
      assert.equal(redirRes.statusCode, 302);
      assert.equal(redirRes.headers.location, "/play/");

      // 3. GET /play/ serves index.html on RFC1918 & Tailscale CGNAT
      const htmlRes = await invokeServer(bridge.server, {
        url: `${WEB_PLAY_PATH}/`,
        remoteAddress: "100.80.12.34",
      });
      assert.equal(htmlRes.statusCode, 200);
      assert.ok(htmlRes.headers["content-type"].includes("text/html"));
      assert.equal(htmlRes.headers["x-content-type-options"], "nosniff");
      assert.ok(htmlRes.body.includes("<title>VoidLink Web</title>"));

      // 4. Static JS asset served with correct MIME type
      const jsRes = await invokeServer(bridge.server, {
        url: `${WEB_PLAY_PATH}/assets/app.js`,
        remoteAddress: "192.168.1.25",
      });
      assert.equal(jsRes.statusCode, 200);
      assert.ok(jsRes.headers["content-type"].includes("application/javascript"));
      assert.equal(jsRes.body, "console.log('ok');");

      // 5. Encoded path traversal must NEVER escape webDir
      const travRes = await invokeServer(bridge.server, {
        url: `${WEB_PLAY_PATH}/%2e%2e/secret.txt`,
        remoteAddress: "127.0.0.1",
      });
      assert.equal(travRes.statusCode, 403);
      assert.equal(travRes.body.includes("TOP_SECRET"), false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

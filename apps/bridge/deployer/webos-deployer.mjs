/**
 * Zero-Dependency LG webOS Developer Mode Auto-Pair & `.ipk` Deployer Engine.
 *
 * Uses ONLY built-in Node.js modules + the OS's built-in OpenSSH client
 * (`ssh.exe` on Windows 10/11, `/usr/bin/ssh` on macOS/Linux) so standalone
 * Windows `apps/bridge/dist/` requires zero `node_modules` or LG SDK install.
 *
 * Security invariants:
 *  - Strictly rejects non-RFC1918 / non-Tailscale / non-loopback target TV IPs.
 *  - Never logs Developer Mode passphrases, decrypted SSH keys, or Vibepollo tokens.
 *  - Persists decrypted TV SSH keys strictly in a locked-down `0o600` directory
 *    (`lockdownPathPermissions`) and never returns private key bytes over HTTP.
 */

import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { lockdownPathPermissions } from "./cert-store.mjs";
import {
  WEBOS_DEFAULT_APP_ID,
  injectBootstrapHostIntoIpk,
} from "./ipk-resolver.mjs";
import {
  getLocalLanIpv4Addresses,
  isPrivateOrLoopbackIpv4,
} from "./tv-discovery.mjs";

export const WEBOS_DEV_SSH_PORT = 9922;
export const WEBOS_KEY_SERVER_PORT = 9991;
export const WEBOS_SSH_USER = "prisoner";
export const WEBOS_IPK_TMP_PATH = "/media/developer/temp/com.voidlink.webos.ipk";

/**
 * Computes actionable LG webOS Developer Mode diagnostics.
 * @param {{ ip: string, sshPortOpen: boolean, keyServerOpen: boolean, paired: boolean }} input
 * @returns {string | undefined}
 */
export function diagnoseWebOsTv(input) {
  if (!input.sshPortOpen) {
    return (
      "LG Developer Mode SSH port 9922 is closed on " +
      input.ip +
      ". Open the Developer Mode app on your LG TV / Smart Monitor and turn Dev Mode Status ON."
    );
  }
  if (!input.paired && !input.keyServerOpen) {
    return (
      "LG Key Server (port 9991) is not active on " +
      input.ip +
      ". Turn Key Server ON in the Developer Mode app so VoidLink Bridge can Auto-Pair with your 6-character passphrase."
    );
  }
  return undefined;
}

/**
 * Resolves the locked-down directory for paired LG webOS SSH keys.
 * @param {string} [overrideDir]
 */
export function resolveWebOsKeyStoreDir(overrideDir) {
  const explicit =
    (typeof overrideDir === "string" && overrideDir.trim()) ||
    (typeof process.env.VOIDLINK_WEBOS_KEYS_DIR === "string" &&
      process.env.VOIDLINK_WEBOS_KEYS_DIR.trim()) ||
    "";
  if (explicit) return path.resolve(explicit);

  if (process.platform === "win32") {
    const localAppData =
      process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    return path.join(localAppData, "VoidLinkBridge", "webos-keys");
  }
  return path.join(os.homedir(), ".voidlink-bridge", "webos-keys");
}

/**
 * Checks whether a TCP port is open on a target LAN IP.
 * @param {string} ip
 * @param {number} port
 * @param {number} [timeoutMs]
 * @returns {Promise<boolean>}
 */
export function probeTcpPort(ip, port, timeoutMs = 450) {
  return new Promise((resolve) => {
    if (!isPrivateOrLoopbackIpv4(ip)) {
      resolve(false);
      return;
    }
    let settled = false;
    /** @param {boolean} open */
    const finish = (open) => {
      if (settled) return;
      settled = true;
      try {
        socket.destroy();
      } catch (_err) {}
      resolve(open);
    };
    const socket = net.connect({ host: ip, port });
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
  });
}

/**
 * Creates a locked-down file store for decrypted LG webOS Developer Mode SSH keys.
 * Never returns raw key material in `listPairedIps()`.
 *
 * @param {{ dir?: string }} [options]
 */
export function createWebOsKeyStore(options = {}) {
  const dir = resolveWebOsKeyStoreDir(options.dir);

  /** @param {string} tvIp */
  function keyPathForIp(tvIp) {
    if (!isPrivateOrLoopbackIpv4(tvIp)) {
      throw new Error("Invalid LG webOS TV IP: only RFC1918 LAN, Tailscale, or loopback IPs are allowed.");
    }
    const safeName = tvIp.replace(/[^0-9]/g, "_");
    return path.join(dir, `webos_${safeName}.pem`);
  }

  /** @param {string} tvIp */
  function hasKey(tvIp) {
    try {
      const p = keyPathForIp(tvIp);
      return fs.existsSync(p) && fs.statSync(p).isFile();
    } catch (_err) {
      return false;
    }
  }

  /** @param {string} tvIp */
  function getKeyPath(tvIp) {
    const p = keyPathForIp(tvIp);
    return fs.existsSync(p) ? p : null;
  }

  /**
   * Saves a decrypted PKCS#8 PEM key with strict `0o600` / Windows ACL permissions.
   * @param {string} tvIp
   * @param {string} pkcs8Pem
   */
  function saveKey(tvIp, pkcs8Pem) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    try {
      lockdownPathPermissions(dir, true);
    } catch (_err) {}
    const p = keyPathForIp(tvIp);
    fs.writeFileSync(p, pkcs8Pem, { encoding: "utf8", mode: 0o600 });
    try {
      lockdownPathPermissions(p, false);
    } catch (_err) {}
    return p;
  }

  /** @param {string} tvIp */
  function removeKey(tvIp) {
    try {
      const p = keyPathForIp(tvIp);
      if (fs.existsSync(p)) {
        fs.rmSync(p, { force: true });
        return true;
      }
    } catch (_err) {}
    return false;
  }

  function listPairedIps() {
    try {
      if (!fs.existsSync(dir)) return [];
      return fs
        .readdirSync(dir)
        .filter((f) => /^webos_[0-9_]+\.pem$/.test(f))
        .map((f) => f.replace(/^webos_/, "").replace(/\.pem$/, "").replace(/_/g, "."))
        .filter((ip) => isPrivateOrLoopbackIpv4(ip))
        .sort();
    } catch (_err) {
      return [];
    }
  }

  return {
    dir,
    hasKey,
    getKeyPath,
    saveKey,
    removeKey,
    listPairedIps,
  };
}

/**
 * Probes a single IP for LG webOS Developer Mode (`:9922` SSH & `:9991` Key Server).
 * @param {string} ip
 * @param {{
 *   sshPort?: number,
 *   keyServerPort?: number,
 *   timeoutMs?: number,
 *   paired?: boolean,
 *   probePortFn?: (ip: string, port: number, timeoutMs: number) => Promise<boolean>,
 * }} [options]
 */
export async function probeWebOsTv(ip, options = {}) {
  const cleanIp = String(ip || "").trim();
  if (!isPrivateOrLoopbackIpv4(cleanIp)) {
    throw new Error("Invalid tvIp: only RFC1918 LAN, Tailscale, or loopback IPs are allowed.");
  }
  const sshPort = options.sshPort || WEBOS_DEV_SSH_PORT;
  const keyServerPort = options.keyServerPort || WEBOS_KEY_SERVER_PORT;
  const timeoutMs = options.timeoutMs || 500;
  const probeFn = typeof options.probePortFn === "function" ? options.probePortFn : probeTcpPort;

  const [sshPortOpen, keyServerOpen] = await Promise.all([
    probeFn(cleanIp, sshPort, timeoutMs),
    probeFn(cleanIp, keyServerPort, timeoutMs),
  ]);

  const paired = Boolean(options.paired);
  const diagnostic = diagnoseWebOsTv({
    ip: cleanIp,
    sshPortOpen,
    keyServerOpen,
    paired,
  });

  return {
    ip: cleanIp,
    friendlyName: `LG webOS TV (${cleanIp})`,
    sshPortOpen,
    keyServerOpen,
    paired,
    ...(diagnostic ? { diagnostic } : {}),
  };
}

/**
 * Scans local RFC1918 `/24` subnet(s) concurrently for LG webOS Developer Mode TVs/Monitors.
 * @param {{
 *   pairedIps?: string[],
 *   subnets?: string[],
 *   timeoutMs?: number,
 *   concurrency?: number,
 *   probePortFn?: (ip: string, port: number, timeoutMs: number) => Promise<boolean>,
 * }} [options]
 */
export async function discoverWebOsTvs(options = {}) {
  const pairedSet = new Set(Array.isArray(options.pairedIps) ? options.pairedIps : []);
  const timeoutMs = options.timeoutMs || 350;
  const concurrency = Math.max(8, Math.min(48, Number(options.concurrency) || 32));
  const probeFn = typeof options.probePortFn === "function" ? options.probePortFn : probeTcpPort;

  const localAddrs = getLocalLanIpv4Addresses();
  const localIpSet = new Set(localAddrs);
  const subnetSet = new Set(
    Array.isArray(options.subnets) && options.subnets.length > 0
      ? options.subnets
      : localAddrs.map((addr) => addr.split(".").slice(0, 3).join("."))
  );

  /** @type {string[]} */
  const candidates = [];
  for (const ip of pairedSet) {
    if (isPrivateOrLoopbackIpv4(ip) && !candidates.includes(ip)) {
      candidates.push(ip);
    }
  }
  for (const prefix of subnetSet) {
    for (let host = 1; host <= 254; host += 1) {
      const ip = `${prefix}.${host}`;
      if (!localIpSet.has(ip) && !candidates.includes(ip)) {
        candidates.push(ip);
      }
    }
  }

  /** @type {Array<import("@voidlink/core").DiscoveredWebOsTv>} */
  const discovered = [];
  let cursor = 0;
  const worker = async () => {
    while (cursor < candidates.length) {
      const ip = candidates[cursor++];
      const [sshOpen, keyOpen] = await Promise.all([
        probeFn(ip, WEBOS_DEV_SSH_PORT, timeoutMs),
        probeFn(ip, WEBOS_KEY_SERVER_PORT, timeoutMs),
      ]);
      if (sshOpen || keyOpen || pairedSet.has(ip)) {
        const paired = pairedSet.has(ip);
        const diagnostic = diagnoseWebOsTv({
          ip,
          sshPortOpen: sshOpen,
          keyServerOpen: keyOpen,
          paired,
        });
        discovered.push({
          ip,
          friendlyName: `LG webOS TV (${ip})`,
          sshPortOpen: sshOpen,
          keyServerOpen: keyOpen,
          paired,
          ...(diagnostic ? { diagnostic } : {}),
        });
      }
    }
  };

  const workers = [];
  for (let i = 0; i < Math.min(concurrency, Math.max(1, candidates.length)); i += 1) {
    workers.push(worker());
  }
  await Promise.all(workers);

  return discovered.sort((a, b) => a.ip.localeCompare(b.ip));
}

/**
 * Fetches the passphrase-encrypted RSA private key (`webos_rsa`) from the TV's
 * LG Developer Mode Key Server (`http://<tvIp>:9991/webos_rsa`).
 *
 * @param {string} tvIp
 * @param {{ keyServerPort?: number, timeoutMs?: number }} [options]
 * @returns {Promise<string>}
 */
export function fetchWebOsKeyFromTv(tvIp, options = {}) {
  const cleanIp = String(tvIp || "").trim();
  if (!isPrivateOrLoopbackIpv4(cleanIp)) {
    return Promise.reject(
      new Error("Invalid tvIp: only RFC1918 LAN, Tailscale, or loopback IPs are allowed.")
    );
  }
  const port = options.keyServerPort || WEBOS_KEY_SERVER_PORT;
  const timeoutMs = options.timeoutMs || 5000;

  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: cleanIp,
        port,
        path: "/webos_rsa",
        method: "GET",
        timeout: timeoutMs,
      },
      (res) => {
        /** @type {Buffer[]} */
        const chunks = [];
        let total = 0;
        res.on("data", (chunk) => {
          total += chunk.length;
          if (total > 64 * 1024) {
            req.destroy();
            reject(new Error("Key server response exceeded 64 KB limit."));
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => {
          if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
            const err = /** @type {Error & { code?: string }} */ (
              new Error(
                `LG Key Server at ${cleanIp}:${port} returned HTTP ${res.statusCode || 0}. Make sure Key Server is ON in the Developer Mode app.`
              )
            );
            err.code = "KEY_SERVER_UNAVAILABLE";
            reject(err);
            return;
          }
          const pem = Buffer.concat(chunks).toString("utf8").trim();
          if (!pem.includes("PRIVATE KEY")) {
            const err = /** @type {Error & { code?: string }} */ (
              new Error("LG Key Server did not return a valid PEM private key.")
            );
            err.code = "INVALID_KEY_PAYLOAD";
            reject(err);
            return;
          }
          resolve(pem + "\n");
        });
      }
    );
    req.on("timeout", () => {
      req.destroy();
      const err = /** @type {Error & { code?: string }} */ (
        new Error(
          `Timed out fetching /webos_rsa from ${cleanIp}:${port}. Verify Key Server is ON in the LG Developer Mode app.`
        )
      );
      err.code = "KEY_SERVER_TIMEOUT";
      reject(err);
    });
    req.on("error", (netErr) => {
      const err = /** @type {Error & { code?: string }} */ (
        new Error(
          `Could not connect to LG Key Server at ${cleanIp}:${port} (${netErr.message}). Turn Key Server ON in the LG Developer Mode app.`
        )
      );
      err.code = "KEY_SERVER_UNAVAILABLE";
      reject(err);
    });
    req.end();
  });
}

/**
 * Decrypts the passphrase-encrypted PEM key from LG Developer Mode into an
 * unencrypted PKCS#8 PEM key suitable for OpenSSH `-i`.
 * Never includes the passphrase or key material in error messages.
 *
 * @param {string} encryptedPem
 * @param {string} passphrase
 * @returns {string}
 */
export function decryptWebOsPrivateKey(encryptedPem, passphrase) {
  const cleanPem = String(encryptedPem || "").trim();
  const cleanPass = String(passphrase || "").trim();
  if (!cleanPem.includes("PRIVATE KEY")) {
    const err = /** @type {Error & { code?: string }} */ (
      new Error("Missing or invalid LG webOS PEM private key.")
    );
    err.code = "INVALID_KEY_PAYLOAD";
    throw err;
  }
  try {
    const keyObj = crypto.createPrivateKey({
      key: cleanPem,
      format: "pem",
      ...(cleanPass ? { passphrase: cleanPass } : {}),
    });
    return String(keyObj.export({ type: "pkcs8", format: "pem" }));
  } catch (_err) {
    const err = /** @type {Error & { code?: string }} */ (
      new Error(
        "Failed to decrypt LG webOS SSH key. Double-check the 6-character Passphrase shown in your LG Developer Mode app (case-sensitive)."
      )
    );
    err.code = "INVALID_PASSPHRASE";
    throw err;
  }
}

/**
 * Builds OpenSSH arguments compatible with LG webOS Dropbear SSH (:9922) across
 * Windows 10/11 OpenSSH, macOS, and Linux (enables `+ssh-rsa` for webOS RSA keys).
 *
 * @param {{ tvIp: string, sshPort?: number, keyPath: string, remoteCommand: string }} options
 * @returns {string[]}
 */
export function buildWebOsSshArgs(options) {
  const port = String(options.sshPort || WEBOS_DEV_SSH_PORT);
  const nullDev = process.platform === "win32" ? "NUL" : "/dev/null";
  return [
    "-p",
    port,
    "-i",
    options.keyPath,
    "-o",
    "BatchMode=yes",
    "-o",
    "ConnectTimeout=10",
    "-o",
    "StrictHostKeyChecking=no",
    "-o",
    `UserKnownHostsFile=${nullDev}`,
    "-o",
    "PubkeyAcceptedAlgorithms=+ssh-rsa",
    "-o",
    "HostKeyAlgorithms=+ssh-rsa",
    `${WEBOS_SSH_USER}@${options.tvIp}`,
    options.remoteCommand,
  ];
}

/**
 * Executes an SSH command against the LG webOS TV using the system OpenSSH binary.
 * @param {{
 *   tvIp: string,
 *   sshPort?: number,
 *   keyPath: string,
 *   remoteCommand: string,
 *   stdinBuffer?: Buffer,
 *   timeoutMs?: number,
 * }} options
 * @returns {Promise<{ code: number, stdout: string, stderr: string }>}
 */
export function runWebOsSshCommand(options) {
  const sshBin = process.platform === "win32" ? "ssh.exe" : "ssh";
  const args = buildWebOsSshArgs(options);
  const timeoutMs = options.timeoutMs || 60000;

  return new Promise((resolve, reject) => {
    const child = spawn(sshBin, args, {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });

    /** @type {Buffer[]} */
    const stdoutChunks = [];
    /** @type {Buffer[]} */
    const stderrChunks = [];
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        child.kill("SIGKILL");
      } catch (_err) {}
      const err = /** @type {Error & { code?: string }} */ (
        new Error(`SSH command to ${options.tvIp} timed out after ${Math.round(timeoutMs / 1000)}s.`)
      );
      err.code = "SSH_TIMEOUT";
      reject(err);
    }, timeoutMs);

    child.stdout.on("data", (d) => stdoutChunks.push(d));
    child.stderr.on("data", (d) => stderrChunks.push(d));

    child.on("error", (spawnErr) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const err = /** @type {Error & { code?: string }} */ (
        new Error(
          `Could not run OpenSSH (${sshBin}): ${spawnErr.message}. Ensure Windows OpenSSH Client is enabled.`
        )
      );
      err.code = "SSH_BINARY_MISSING";
      reject(err);
    });

    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        code: typeof code === "number" ? code : 1,
        stdout: Buffer.concat(stdoutChunks).toString("utf8"),
        stderr: Buffer.concat(stderrChunks).toString("utf8"),
      });
    });

    if (options.stdinBuffer) {
      child.stdin.write(options.stdinBuffer);
    }
    child.stdin.end();
  });
}

/**
 * Parses `luna-send` / `luna-send-pub` output from `appInstallService/dev/install`.
 * @param {string} stdout
 * @param {string} stderr
 * @returns {{ ok: boolean, message: string }}
 */
export function parseWebOsLunaInstallOutput(stdout, stderr) {
  const combined = `${stdout || ""}\n${stderr || ""}`.trim();
  if (/install\s*failed|failed|errorCode|returnValue"\s*:\s*false/i.test(combined)) {
    const reasonMatch = combined.match(/"(?:errorText|reason|message)"\s*:\s*"([^"]+)"/i);
    return {
      ok: false,
      message: reasonMatch
        ? `webOS install failed: ${reasonMatch[1]}`
        : `webOS install failed: ${combined.slice(0, 220)}`,
    };
  }
  if (/"state"\s*:\s*"installed"|"statusValue"\s*:\s*30|"returnValue"\s*:\s*true/i.test(combined)) {
    return { ok: true, message: "Installed on LG webOS TV." };
  }
  return {
    ok: false,
    message: combined
      ? `Unexpected webOS install output: ${combined.slice(0, 220)}`
      : "webOS install returned no confirmation.",
  };
}

/**
 * Pairs an LG webOS TV by fetching `/webos_rsa` from `:9991`, decrypting with the
 * 6-character Developer Mode passphrase, and persisting the key in `keyStore`.
 *
 * @param {{
 *   tvIp: string,
 *   passphrase: string,
 *   keyStore: ReturnType<typeof createWebOsKeyStore>,
 *   keyServerPort?: number,
 *   fetchKeyFn?: (tvIp: string, opts?: { keyServerPort?: number }) => Promise<string>,
 * }} options
 */
export async function pairWebOsTv(options) {
  const cleanIp = String(options.tvIp || "").trim();
  if (!isPrivateOrLoopbackIpv4(cleanIp)) {
    throw new Error("Invalid tvIp: only RFC1918 LAN, Tailscale, or loopback IPs are allowed.");
  }
  const fetchFn = typeof options.fetchKeyFn === "function" ? options.fetchKeyFn : fetchWebOsKeyFromTv;
  const encryptedPem = await fetchFn(cleanIp, { keyServerPort: options.keyServerPort });
  const pkcs8Pem = decryptWebOsPrivateKey(encryptedPem, options.passphrase);
  const keyPath = options.keyStore.saveKey(cleanIp, pkcs8Pem);
  return { tvIp: cleanIp, keyPath, paired: true };
}

/**
 * End-to-end LG webOS `.ipk` Auto-Pair & Deploy pipeline:
 *  `connecting` -> `fetching_key` (if needed) -> `preparing_ipk` -> `uploading` ->
 *  `installing` -> `launching` (optional) -> `complete` | `error`
 *
 * @param {{
 *   tvIp: string,
 *   sshPort?: number,
 *   keyServerPort?: number,
 *   passphrase?: string,
 *   ipkBuffer: Buffer,
 *   bootstrapHost?: import("@voidlink/core").BootstrapHostPayload | null,
 *   launchAfterInstall?: boolean,
 *   keyStore: ReturnType<typeof createWebOsKeyStore>,
 *   fetchKeyFn?: (tvIp: string, opts?: { keyServerPort?: number }) => Promise<string>,
 *   sshRunner?: typeof runWebOsSshCommand,
 *   onProgress?: (event: import("@voidlink/core").WebOsDeployProgressEvent) => void,
 * }} options
 */
export async function deployIpkToWebOsTv(options) {
  const emit = typeof options.onProgress === "function" ? options.onProgress : () => {};
  const cleanIp = String(options.tvIp || "").trim();
  const sshRunner = typeof options.sshRunner === "function" ? options.sshRunner : runWebOsSshCommand;

  try {
    if (!isPrivateOrLoopbackIpv4(cleanIp)) {
      const err = /** @type {Error & { code?: string }} */ (
        new Error("Invalid tvIp: only RFC1918 LAN, Tailscale, or loopback IPs are allowed.")
      );
      err.code = "INVALID_TV_IP";
      throw err;
    }

    emit({
      phase: "connecting",
      percent: 10,
      message: `Checking LG webOS Developer Mode key for ${cleanIp}…`,
      tvIp: cleanIp,
    });

    let keyPath = options.keyStore.getKeyPath(cleanIp);
    const trimmedPassphrase =
      typeof options.passphrase === "string" ? options.passphrase.trim() : "";
    const hasPassphrase = trimmedPassphrase.length > 0;
    if (!keyPath || hasPassphrase) {
      if (!hasPassphrase) {
        const err = /** @type {Error & { code?: string }} */ (
          new Error(
            "LG webOS TV is not paired yet. Turn Key Server ON in the Developer Mode app and enter the 6-character Passphrase."
          )
        );
        err.code = "WEBOS_PASSPHRASE_REQUIRED";
        throw err;
      }
      emit({
        phase: "fetching_key",
        percent: 22,
        message: `Fetching Developer Mode SSH key from ${cleanIp}:${options.keyServerPort || WEBOS_KEY_SERVER_PORT}…`,
        tvIp: cleanIp,
      });
      const paired = await pairWebOsTv({
        tvIp: cleanIp,
        passphrase: trimmedPassphrase,
        keyStore: options.keyStore,
        keyServerPort: options.keyServerPort,
        fetchKeyFn: options.fetchKeyFn,
      });
      keyPath = paired.keyPath;
    }

    emit({
      phase: "preparing_ipk",
      percent: 38,
      message: options.bootstrapHost
        ? "Injecting Auto-Pair bootstrap-host.json into VoidLinkWebOS.ipk…"
        : "Preparing VoidLinkWebOS.ipk payload…",
      tvIp: cleanIp,
    });

    const { ipkBuffer: preparedIpk, appId, injectedBootstrap } = injectBootstrapHostIntoIpk(
      options.ipkBuffer,
      options.bootstrapHost || null
    );

    emit({
      phase: "uploading",
      percent: 58,
      message: `Uploading ${appId} (${Math.round(preparedIpk.length / 1024)} KB) over SSH :${options.sshPort || WEBOS_DEV_SSH_PORT}…`,
      tvIp: cleanIp,
      appId,
    });

    const uploadRes = await sshRunner({
      tvIp: cleanIp,
      sshPort: options.sshPort || WEBOS_DEV_SSH_PORT,
      keyPath,
      remoteCommand: `mkdir -p /media/developer/temp && cat > ${WEBOS_IPK_TMP_PATH}`,
      stdinBuffer: preparedIpk,
      timeoutMs: 60000,
    });
    if (uploadRes.code !== 0) {
      const err = /** @type {Error & { code?: string }} */ (
        new Error(
          `SSH upload to ${cleanIp} failed (exit ${uploadRes.code}): ${(uploadRes.stderr || uploadRes.stdout || "connection refused or key rejected").trim().slice(0, 200)}`
        )
      );
      err.code = "SSH_UPLOAD_FAILED";
      throw err;
    }

    emit({
      phase: "installing",
      percent: 78,
      message: `Installing ${appId} via webOS appInstallService…`,
      tvIp: cleanIp,
      appId,
    });

    const installPayload = JSON.stringify({
      id: appId || WEBOS_DEFAULT_APP_ID,
      ipkUrl: WEBOS_IPK_TMP_PATH,
      subscribe: true,
    });
    // Use luna-send-pub when available (webOS 6+), falling back to luna-send.
    const installCmd =
      `(command -v luna-send-pub >/dev/null 2>&1 && LUNA=luna-send-pub || LUNA=luna-send); ` +
      `$LUNA -n 2 luna://com.webos.appInstallService/dev/install '${installPayload}'`;

    const installRes = await sshRunner({
      tvIp: cleanIp,
      sshPort: options.sshPort || WEBOS_DEV_SSH_PORT,
      keyPath,
      remoteCommand: installCmd,
      timeoutMs: 60000,
    });
    const parsedInstall = parseWebOsLunaInstallOutput(installRes.stdout, installRes.stderr);
    if (installRes.code !== 0 || !parsedInstall.ok) {
      const err = /** @type {Error & { code?: string }} */ (
        new Error(parsedInstall.message || `webOS install failed (exit ${installRes.code}).`)
      );
      err.code = "WEBOS_INSTALL_FAILED";
      throw err;
    }

    let launched = false;
    if (options.launchAfterInstall !== false) {
      emit({
        phase: "launching",
        percent: 92,
        message: `Launching ${appId} on LG webOS TV…`,
        tvIp: cleanIp,
        appId,
      });
      const launchPayload = JSON.stringify({ id: appId || WEBOS_DEFAULT_APP_ID });
      const launchCmd =
        `(command -v luna-send-pub >/dev/null 2>&1 && LUNA=luna-send-pub || LUNA=luna-send); ` +
        `$LUNA -n 1 luna://com.webos.applicationManager/launch '${launchPayload}'`;
      try {
        const launchRes = await sshRunner({
          tvIp: cleanIp,
          sshPort: options.sshPort || WEBOS_DEV_SSH_PORT,
          keyPath,
          remoteCommand: launchCmd,
          timeoutMs: 15000,
        });
        launched = launchRes.code === 0;
      } catch (_launchErr) {
        launched = false;
      }
    }

    emit({
      phase: "complete",
      percent: 100,
      message: launched
        ? `VoidLink (${appId}) installed and launched on LG webOS TV!`
        : `VoidLink (${appId}) installed on LG webOS TV!`,
      tvIp: cleanIp,
      appId,
    });

    return {
      tvIp: cleanIp,
      appId,
      remotePath: WEBOS_IPK_TMP_PATH,
      injectedBootstrap,
      launched,
    };
  } catch (err) {
    const anyErr = /** @type {Error & { code?: string }} */ (err);
    emit({
      phase: "error",
      percent: 0,
      message: anyErr && anyErr.message ? anyErr.message : String(err),
      tvIp: cleanIp,
      errorCode: anyErr && anyErr.code ? String(anyErr.code) : "WEBOS_DEPLOY_FAILED",
    });
    throw err;
  }
}

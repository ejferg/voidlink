/**
 * Pure-Node Samsung SDB (`:26101`) Wire Protocol Client (ADB/SDB 24-byte framing).
 *
 * Uses ONLY built-in `node:net` (zero `sdb.exe` / Tizen Studio SDK dependency).
 * Supports:
 *  - `CNXN` handshake with `awaiting_tv_approval` callback & timeout for Tizen 8/9/10 prompts
 *  - `OPEN` / `WRTE` / `OKAY` / `CLSE` stream multiplexer
 *  - TV DUID extraction (`shell:0 getduid` with `/opt/etc/duid-gadget` fallback)
 *  - File sync (`sync:` `SEND` / `DATA` / `DONE` -> `OKAY` / `FAIL`) with upload percentage events
 *  - Package install (`was_install` / `pkgcmd`) with live progress percentage & error parsing
 */

import net from "node:net";
import { isPrivateOrLoopbackIpv4 } from "./tv-discovery.mjs";

/** @typedef {import("@voidlink/core").SdbDeployProgressEvent} SdbDeployProgressEvent */
/** @typedef {import("@voidlink/core").SdbDeployPhase} SdbDeployPhase */

export const SDB_HEADER_BYTES = 24;
export const SDB_PROTOCOL_VERSION = 0x01000000;
export const SDB_DEFAULT_MAX_DATA = 256 * 1024;
export const SDB_SYNC_MAX_CHUNK = 64 * 1024;

export const SDB_CMD_CNXN = 0x4e584e43; // "CNXN"
export const SDB_CMD_AUTH = 0x48545541; // "AUTH"
export const SDB_CMD_OPEN = 0x4e45504f; // "OPEN"
export const SDB_CMD_OKAY = 0x59414b4f; // "OKAY"
export const SDB_CMD_CLSE = 0x45534c43; // "CLSE"
export const SDB_CMD_WRTE = 0x45545257; // "WRTE"

export const SAMSUNG_WGT_PRIMARY_TMP =
  "/home/owner/share/tmp/sdk_tools/tmp/VoidLinkTizen.wgt";
export const SAMSUNG_WGT_FALLBACK_TMP = "/tmp/VoidLinkTizen.wgt";

// ---------------------------------------------------------------------------
// Low-Level 24-Byte ADB/SDB Packet Codec
// ---------------------------------------------------------------------------

/**
 * Computes the standard ADB/SDB payload byte-sum checksum.
 * @param {Buffer} payload
 * @returns {number}
 */
export function computeSdbChecksum(payload) {
  let sum = 0;
  for (let i = 0; i < payload.length; i += 1) {
    sum = (sum + payload[i]) >>> 0;
  }
  return sum >>> 0;
}

/**
 * Encodes a 24-byte SDB header + payload into a single Buffer.
 *
 * @param {number} command
 * @param {number} arg0
 * @param {number} arg1
 * @param {Buffer | string} [payload]
 * @returns {Buffer}
 */
export function encodeSdbPacket(command, arg0, arg1, payload) {
  const data =
    payload === undefined || payload === null
      ? Buffer.alloc(0)
      : Buffer.isBuffer(payload)
        ? payload
        : Buffer.from(String(payload), "utf8");

  const header = Buffer.alloc(SDB_HEADER_BYTES);
  const cmd = command >>> 0;
  header.writeUInt32LE(cmd, 0);
  header.writeUInt32LE(arg0 >>> 0, 4);
  header.writeUInt32LE(arg1 >>> 0, 8);
  header.writeUInt32LE(data.length >>> 0, 12);
  header.writeUInt32LE(computeSdbChecksum(data), 16);
  header.writeUInt32LE((cmd ^ 0xffffffff) >>> 0, 20);

  return data.length > 0 ? Buffer.concat([header, data]) : header;
}

/**
 * Attempts to decode one complete SDB packet from `buffer`.
 * Returns `{ packet, rest }` when a full frame is present, or `null` if more bytes are needed.
 * Throws if the 24-byte header magic fails validation.
 *
 * @param {Buffer} buffer
 * @returns {{
 *   packet: { command: number, arg0: number, arg1: number, dataLength: number, checksum: number, payload: Buffer },
 *   rest: Buffer,
 * } | null}
 */
export function tryDecodeSdbPacket(buffer) {
  if (buffer.length < SDB_HEADER_BYTES) {
    return null;
  }
  const command = buffer.readUInt32LE(0);
  const arg0 = buffer.readUInt32LE(4);
  const arg1 = buffer.readUInt32LE(8);
  const dataLength = buffer.readUInt32LE(12);
  const checksum = buffer.readUInt32LE(16);
  const magic = buffer.readUInt32LE(20);

  const expectedMagic = (command ^ 0xffffffff) >>> 0;
  if (magic !== expectedMagic) {
    throw new Error(
      `Invalid SDB packet magic 0x${magic.toString(16)} (expected 0x${expectedMagic.toString(16)})`
    );
  }
  if (dataLength > 16 * 1024 * 1024) {
    throw new Error(`SDB packet payload exceeds safety ceiling (${dataLength} bytes)`);
  }

  const totalBytes = SDB_HEADER_BYTES + dataLength;
  if (buffer.length < totalBytes) {
    return null;
  }

  const payload = Buffer.from(buffer.subarray(SDB_HEADER_BYTES, totalBytes));
  const rest = Buffer.from(buffer.subarray(totalBytes));
  return {
    packet: { command, arg0, arg1, dataLength, checksum, payload },
    rest,
  };
}

// ---------------------------------------------------------------------------
// DUID & Tizen Package Install Output Parsers
// ---------------------------------------------------------------------------

/**
 * Extracts a Samsung TV DUID from `0 getduid` or `/opt/etc/duid-gadget` stdout.
 * @param {string} rawStdout
 * @returns {string | null}
 */
export function parseSamsungDuidOutput(rawStdout) {
  const lines = String(rawStdout || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (const line of lines) {
    if (/not found|no such file|permission denied|error|failed|usage:/i.test(line)) {
      continue;
    }
    // Strip optional "DUID:" or "duid=" prefixes
    const stripped = line.replace(/^(?:duid\s*[:=]\s*)/i, "").trim();
    const tokenMatch = stripped.match(/^([A-Za-z0-9_-]{8,64})$/);
    if (tokenMatch) {
      return tokenMatch[1];
    }
  }
  return null;
}

/**
 * Parses live Tizen `vd_appinstall`, `was_install`, and `pkgcmd` progress and final status lines.
 *
 * @param {string} stdout
 * @returns {{
 *   percent: number | null,
 *   finished: boolean,
 *   ok: boolean,
 *   errorCode: string | null,
 *   message: string,
 * }}
 */
export function parseTizenInstallOutput(stdout) {
  const text = String(stdout || "");
  let percent = null;

  // 1. Modern retail Samsung TV `0 vd_appinstall` progress: `installing[25]`
  const vdPctMatches = text.matchAll(/installing\[(\d{1,3})\]/gi);
  for (const m of vdPctMatches) {
    const n = Number(m[1]);
    if (Number.isFinite(n)) {
      percent = Math.min(100, Math.max(0, n));
    }
  }

  // 2. Classic `0 was_install` / `pkgcmd` progress: `key[install_percent] val[25]`
  const pctMatches = text.matchAll(/key\[install_percent\]\s*val\[(\d{1,3})\]/gi);
  for (const m of pctMatches) {
    const n = Number(m[1]);
    if (Number.isFinite(n)) {
      percent = Math.min(100, Math.max(0, n));
    }
  }
  if (percent === null) {
    const genericPct = text.match(/(\d{1,3})\s*%/g);
    if (genericPct && genericPct.length > 0) {
      const lastNum = Number(genericPct[genericPct.length - 1].replace(/[^0-9]/g, ""));
      if (Number.isFinite(lastNum)) {
        percent = Math.min(100, Math.max(0, lastNum));
      }
    }
  }

  /** @type {string | null} */
  let errorCode = null;
  /** @type {string | null} */
  let rawErrorCodes = null;
  /** @type {string | null} */
  let failureReason = null;

  // Parse `vd_appinstall` failure: `install failed[118, -11], reason: Author certificate not match`
  const vdFailMatch = text.match(/install\s+failed\[([^\]]+)\](?:,\s*reason:\s*([^\r\n]+))?/i);
  if (vdFailMatch) {
    rawErrorCodes = vdFailMatch[1].trim();
    const parts = rawErrorCodes
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean);
    const subcode = parts.find((p) => /^-\d+$/.test(p));
    errorCode = subcode || parts[parts.length - 1] || rawErrorCodes;
    if (vdFailMatch[2]) {
      failureReason = vdFailMatch[2].trim();
    }
  }

  const keyErrMatch = text.match(/key\[error\]\s*val\[([^\]]+)\]/i);
  if (!errorCode && keyErrMatch) {
    errorCode = keyErrMatch[1].trim();
  }
  const bracketErrMatch = text.match(/\[(-?\d{1,4})\]\s*failed/i);
  if (!errorCode && bracketErrMatch) {
    errorCode = bracketErrMatch[1].trim();
  }
  const code118Match = text.match(/\berror\s*[:=]?\s*(118|-11|-12|-14)\b/i);
  if (!errorCode && code118Match) {
    errorCode = code118Match[1].trim();
  }

  const endOk = /install\s+completed/i.test(text) || /key\[end\]\s*val\[ok\]/i.test(text);
  const endFail = Boolean(vdFailMatch) || /key\[end\]\s*val\[fail\]/i.test(text);
  const hasCertError =
    errorCode === "118" ||
    errorCode === "-11" ||
    errorCode === "-12" ||
    /CERT_INVALID|AUTHOR_CERT_NOT_MATCH|Author certificate not match|DISTRIBUTOR_CERT|SIGNATURE_INVALID|Invalid format of certificate/i.test(
      text
    );

  if (endOk && !endFail && !errorCode) {
    return {
      percent: 100,
      finished: true,
      ok: true,
      errorCode: null,
      message: "Installed VoidLink on Samsung TV successfully.",
    };
  }

  if (endFail || errorCode || hasCertError) {
    const code = errorCode || (hasCertError ? "118" : "INSTALL_FAILED");
    const displayCode = rawErrorCodes || code;
    const reasonSuffix = failureReason ? ` (${failureReason})` : "";

    let message = failureReason
      ? `Samsung TV package installation failed (code ${displayCode}): ${failureReason}`
      : `Samsung TV package installation failed (code ${displayCode}).`;

    if (
      code === "-11" ||
      /Author certificate not match|AUTHOR_CERT_NOT_MATCH/i.test(text)
    ) {
      message =
        `Author certificate mismatch (error ${displayCode})${reasonSuffix}: ` +
        "an existing VoidLink app on this TV was signed with a different author certificate. " +
        "Delete the existing VoidLink app on your Samsung TV once and retry installation.";
    } else if (
      code === "-12" ||
      /SIGNATURE|Invalid format of certificate/i.test(text)
    ) {
      message =
        `Widget signature verification failed (error ${displayCode})${reasonSuffix}: ` +
        "re-sign VoidLinkTizen.wgt with a valid Author + Distributor certificate pair.";
    } else if (code === "118" || /CERT|DUID/i.test(text)) {
      message =
        `Samsung certificate mismatch (error ${displayCode})${reasonSuffix}: ` +
        "ensure the distributor certificate was generated for this TV's DUID and signed with a matching author certificate.";
    }

    return {
      percent,
      finished: true,
      ok: false,
      errorCode: code,
      message,
    };
  }

  return {
    percent,
    finished: false,
    ok: false,
    errorCode: null,
    message: percent !== null ? `Installing on TV (${percent}%)…` : "Installing on TV…",
  };
}

/**
 * Helper to create a structured Error with `.code`.
 * @param {string} code
 * @param {string} message
 * @param {Record<string, any>} [extra]
 */
function makeSdbError(code, message, extra) {
  /** @type {Error & { code?: string, [k: string]: any }} */
  const err = new Error(message);
  err.code = code;
  if (extra) {
    Object.assign(err, extra);
  }
  return err;
}

// ---------------------------------------------------------------------------
// SDB Client Implementation (Connection + Stream Multiplexer)
// ---------------------------------------------------------------------------

/**
 * @param {SdbDeployPhase} phase
 * @param {number} percent
 * @param {string} message
 * @param {Partial<SdbDeployProgressEvent>} [extra]
 * @returns {SdbDeployProgressEvent}
 */
function makeProgress(phase, percent, message, extra) {
  return Object.assign(
    {
      phase,
      percent: Math.min(100, Math.max(0, Math.round(percent))),
      message,
    },
    extra || {}
  );
}

/**
 * Creates a pure-Node SDB protocol client bound to a Samsung TV on TCP `:26101`.
 *
 * @param {{
 *   host: string,
 *   port?: number,
 *   connectTimeoutMs?: number,
 *   approvalTimeoutMs?: number,
 *   approvalHintDelayMs?: number,
 *   banner?: string,
 *   socketFactory?: (opts: { host: string, port: number }) => any,
 * }} options
 */
export function createSdbClient(options) {
  const host = String(options.host || "").trim();
  const port = Number(options.port) || 26101;
  const connectTimeoutMs = Math.max(500, Number(options.connectTimeoutMs) || 5000);
  const approvalTimeoutMs = Math.max(1000, Number(options.approvalTimeoutMs) || 30000);
  const approvalHintDelayMs = Math.max(100, Number(options.approvalHintDelayMs) || 1500);
  const clientBanner = options.banner || "host::voidlink-bridge";
  const createSock = options.socketFactory || net.createConnection;

  /** @type {any} */
  let socket = null;
  /** @type {Buffer} */
  let rxBuffer = Buffer.alloc(0);
  let connected = false;
  let closed = false;
  let maxData = 4096;
  let remoteBanner = "";
  let nextLocalId = 1;

  /**
   * @typedef {{
   *   localId: number,
   *   remoteId: number,
   *   openResolve?: (remoteId: number) => void,
   *   openReject?: (err: Error) => void,
   *   okayResolve?: () => void,
   *   okayReject?: (err: Error) => void,
   *   dataChunks: Buffer[],
   *   dataWaiters: Array<(chunk: Buffer | null) => void>,
   *   onData?: (chunk: Buffer) => void,
   *   closed: boolean,
   *   closeResolvers: Array<() => void>,
   * }} StreamState
   */

  /** @type {Map<number, StreamState>} */
  const streams = new Map();

  /** @type {((packet: { command: number, arg0: number, arg1: number, payload: Buffer }) => void) | null} */
  let handshakeHandler = null;

  /** @param {Buffer} buf */
  function writeRaw(buf) {
    if (!socket || socket.destroyed || closed) {
      throw makeSdbError("SDB_CLOSED", "SDB connection is closed.");
    }
    socket.write(buf);
  }

  /** @param {Error} err */
  function failAllPending(err) {
    for (const st of streams.values()) {
      st.closed = true;
      if (st.openReject) {
        const rej = st.openReject;
        st.openResolve = undefined;
        st.openReject = undefined;
        rej(err);
      }
      if (st.okayReject) {
        const rej = st.okayReject;
        st.okayResolve = undefined;
        st.okayReject = undefined;
        rej(err);
      }
      while (st.dataWaiters.length > 0) {
        const waiter = st.dataWaiters.shift();
        if (waiter) waiter(null);
      }
      while (st.closeResolvers.length > 0) {
        const res = st.closeResolvers.shift();
        if (res) res();
      }
    }
    streams.clear();
  }

  /** @param {{ command: number, arg0: number, arg1: number, payload: Buffer }} packet */
  function dispatchPacket(packet) {
    if (!connected && handshakeHandler) {
      handshakeHandler(packet);
      return;
    }

    const { command, arg0, arg1, payload } = packet;
    if (command === SDB_CMD_OKAY) {
      const st = streams.get(arg1);
      if (!st) return;
      if (st.remoteId === 0) {
        st.remoteId = arg0;
        if (st.openResolve) {
          const res = st.openResolve;
          st.openResolve = undefined;
          st.openReject = undefined;
          res(arg0);
        }
        return;
      }
      if (st.okayResolve) {
        const res = st.okayResolve;
        st.okayResolve = undefined;
        st.okayReject = undefined;
        res();
      }
      return;
    }

    if (command === SDB_CMD_WRTE) {
      const st = streams.get(arg1);
      if (!st) return;
      if (st.remoteId === 0) {
        st.remoteId = arg0;
      }
      // Immediately acknowledge WRTE so the TV keeps streaming data.
      try {
        writeRaw(encodeSdbPacket(SDB_CMD_OKAY, st.localId, st.remoteId));
      } catch (_err) {}

      if (typeof st.onData === "function") {
        st.onData(payload);
      }
      if (st.dataWaiters.length > 0) {
        const waiter = st.dataWaiters.shift();
        if (waiter) waiter(payload);
      } else {
        st.dataChunks.push(payload);
      }
      return;
    }

    if (command === SDB_CMD_CLSE) {
      const st = streams.get(arg1);
      if (!st) return;
      const wasOpen = !st.closed;
      st.closed = true;
      if (wasOpen && st.remoteId !== 0) {
        try {
          writeRaw(encodeSdbPacket(SDB_CMD_CLSE, st.localId, st.remoteId));
        } catch (_err) {}
      }
      if (st.openReject) {
        const rej = st.openReject;
        st.openResolve = undefined;
        st.openReject = undefined;
        rej(makeSdbError("SDB_STREAM_REFUSED", "TV refused to open SDB stream."));
      }
      if (st.okayReject) {
        const rej = st.okayReject;
        st.okayResolve = undefined;
        st.okayReject = undefined;
        rej(makeSdbError("SDB_STREAM_CLOSED", "SDB stream closed before OKAY."));
      }
      while (st.dataWaiters.length > 0) {
        const waiter = st.dataWaiters.shift();
        if (waiter) waiter(null);
      }
      while (st.closeResolvers.length > 0) {
        const res = st.closeResolvers.shift();
        if (res) res();
      }
      streams.delete(arg1);
    }
  }

  /** @param {Buffer} chunk */
  function onSocketData(chunk) {
    rxBuffer = rxBuffer.length > 0 ? Buffer.concat([rxBuffer, chunk]) : Buffer.from(chunk);
    while (rxBuffer.length >= SDB_HEADER_BYTES) {
      let decoded;
      try {
        decoded = tryDecodeSdbPacket(rxBuffer);
      } catch (err) {
        const parseErr = err instanceof Error ? err : new Error(String(err));
        close();
        failAllPending(parseErr);
        return;
      }
      if (!decoded) {
        return;
      }
      rxBuffer = decoded.rest;
      dispatchPacket(decoded.packet);
    }
  }

  /**
   * Opens TCP `:26101` and executes the SDB `CNXN` handshake.
   * Emits `connecting` and `awaiting_tv_approval` progress events when Tizen 8/9/10
   * shows an on-TV debugging approval dialog.
   *
   * @param {{ onProgress?: (event: SdbDeployProgressEvent) => void }} [connectOpts]
   * @returns {Promise<{ banner: string, maxData: number }>}
   */
  function connect(connectOpts = {}) {
    const emit =
      typeof connectOpts.onProgress === "function" ? connectOpts.onProgress : () => {};

    if (!isPrivateOrLoopbackIpv4(host)) {
      return Promise.reject(
        makeSdbError(
          "FORBIDDEN_NETWORK",
          `Refusing SDB connection to non-local host "${host}". Only RFC1918 LAN, Tailscale, or loopback IPs are allowed.`
        )
      );
    }

    emit(makeProgress("connecting", 5, `Connecting to Samsung TV (${host}:${port})…`, { tvIp: host }));

    return new Promise((resolve, reject) => {
      let settled = false;
      /** @type {ReturnType<typeof setTimeout> | null} */
      let connectTimer = null;
      /** @type {ReturnType<typeof setTimeout> | null} */
      let approvalHintTimer = null;
      /** @type {ReturnType<typeof setTimeout> | null} */
      let approvalTimer = null;

      const clearTimers = () => {
        if (connectTimer) clearTimeout(connectTimer);
        if (approvalHintTimer) clearTimeout(approvalHintTimer);
        if (approvalTimer) clearTimeout(approvalTimer);
        connectTimer = null;
        approvalHintTimer = null;
        approvalTimer = null;
      };

      /** @param {Error} err */
      const fail = (err) => {
        if (settled) return;
        settled = true;
        clearTimers();
        handshakeHandler = null;
        close();
        reject(err);
      };

      const sock = createSock({ host, port });
      socket = sock;
      closed = false;

      connectTimer = setTimeout(() => {
        fail(
          makeSdbError(
            "SDB_CONNECT_TIMEOUT",
            `Timed out connecting to Samsung TV SDB port ${host}:${port}. Verify Developer Mode is ON and cold-reboot the TV.`
          )
        );
      }, connectTimeoutMs);

      sock.on("data", onSocketData);

      sock.on("error", (/** @type {any} */ err) => {
        const msg = err && err.message ? err.message : String(err);
        if (!settled) {
          fail(
            makeSdbError(
              "SDB_CONNECTION_ERROR",
              `Cannot connect to Samsung TV (${host}:${port}): ${msg}`
            )
          );
        } else {
          failAllPending(makeSdbError("SDB_SOCKET_ERROR", msg));
        }
      });

      sock.on("close", () => {
        closed = true;
        connected = false;
        if (!settled) {
          fail(
            makeSdbError(
              "SDB_CONNECTION_CLOSED",
              "Samsung TV closed the SDB connection before completing handshake (debugging may have been denied on TV)."
            )
          );
        } else {
          failAllPending(makeSdbError("SDB_CLOSED", "SDB connection closed by TV."));
        }
      });

      sock.once("connect", () => {
        if (connectTimer) {
          clearTimeout(connectTimer);
          connectTimer = null;
        }

        handshakeHandler = (packet) => {
          if (packet.command === SDB_CMD_CNXN) {
            if (settled) return;
            settled = true;
            clearTimers();
            handshakeHandler = null;
            connected = true;
            const negotiated = Number(packet.arg1) || 4096;
            maxData = Math.max(1024, Math.min(SDB_DEFAULT_MAX_DATA, negotiated));
            remoteBanner = packet.payload.toString("utf8").replace(/\0+$/, "");
            resolve({ banner: remoteBanner, maxData });
            return;
          }
          if (packet.command === SDB_CMD_AUTH) {
            emit(
              makeProgress(
                "awaiting_tv_approval",
                10,
                "Waiting for on-TV approval — select Allow on your Samsung TV remote…",
                { tvIp: host }
              )
            );
          }
        };

        approvalHintTimer = setTimeout(() => {
          if (!settled) {
            emit(
              makeProgress(
                "awaiting_tv_approval",
                10,
                "Waiting for on-TV debugging approval — press Allow on your Samsung TV…",
                { tvIp: host }
              )
            );
          }
        }, approvalHintDelayMs);

        approvalTimer = setTimeout(() => {
          fail(
            makeSdbError(
              "TV_APPROVAL_TIMEOUT",
              "Timed out waiting for Samsung TV debugging approval. Accept the 'Allow debugging connection' prompt on your TV and retry."
            )
          );
        }, approvalTimeoutMs);

        try {
          writeRaw(
            encodeSdbPacket(
              SDB_CMD_CNXN,
              SDB_PROTOCOL_VERSION,
              SDB_DEFAULT_MAX_DATA,
              `${clientBanner}\0`
            )
          );
        } catch (err) {
          fail(err instanceof Error ? err : new Error(String(err)));
        }
      });
    });
  }

  /**
   * Opens a multiplexed SDB stream (`shell:...`, `sync:`, etc.).
   * @param {string} destination
   * @param {{ timeoutMs?: number, onData?: (chunk: Buffer) => void }} [openOpts]
   */
  async function openStream(destination, openOpts = {}) {
    if (!connected || !socket || closed) {
      throw makeSdbError("SDB_NOT_CONNECTED", "SDB client is not connected.");
    }
    const timeoutMs = Math.max(500, Number(openOpts.timeoutMs) || 15000);
    const localId = nextLocalId;
    nextLocalId += 1;

    /** @type {StreamState} */
    const state = {
      localId,
      remoteId: 0,
      dataChunks: [],
      dataWaiters: [],
      onData: openOpts.onData,
      closed: false,
      closeResolvers: [],
    };
    streams.set(localId, state);

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        streams.delete(localId);
        reject(makeSdbError("SDB_OPEN_TIMEOUT", `Timed out opening SDB stream "${destination}".`));
      }, timeoutMs);

      state.openResolve = (rid) => {
        clearTimeout(timer);
        resolve(rid);
      };
      state.openReject = (err) => {
        clearTimeout(timer);
        reject(err);
      };

      try {
        writeRaw(encodeSdbPacket(SDB_CMD_OPEN, localId, 0, `${destination}\0`));
      } catch (err) {
        clearTimeout(timer);
        streams.delete(localId);
        reject(err);
      }
    });

    /**
     * Writes `buf` over the stream respecting negotiated `maxData` and OKAY flow control.
     * @param {Buffer} buf
     */
    async function write(buf) {
      let offset = 0;
      while (offset < buf.length) {
        if (state.closed || closed) {
          throw makeSdbError("SDB_STREAM_CLOSED", "Cannot write to closed SDB stream.");
        }
        const slice = buf.subarray(offset, Math.min(buf.length, offset + maxData));
        offset += slice.length;

        await new Promise((resolve, reject) => {
          state.okayResolve = () => resolve(undefined);
          state.okayReject = (err) => reject(err);
          try {
            writeRaw(encodeSdbPacket(SDB_CMD_WRTE, state.localId, state.remoteId, slice));
          } catch (err) {
            state.okayResolve = undefined;
            state.okayReject = undefined;
            reject(err);
          }
        });
      }
    }

    /**
     * Reads the next incoming WRTE payload chunk, or `null` when stream closes.
     * @param {number} [readTimeoutMs]
     * @returns {Promise<Buffer | null>}
     */
    function readChunk(readTimeoutMs) {
      if (state.dataChunks.length > 0) {
        return Promise.resolve(state.dataChunks.shift() || null);
      }
      if (state.closed) {
        return Promise.resolve(null);
      }
      return new Promise((resolve, reject) => {
        /** @type {ReturnType<typeof setTimeout> | null} */
        let timer = null;
        /** @param {Buffer | null} chunk */
        const waiter = (chunk) => {
          if (timer) clearTimeout(timer);
          resolve(chunk);
        };
        if (readTimeoutMs && readTimeoutMs > 0) {
          timer = setTimeout(() => {
            const idx = state.dataWaiters.indexOf(waiter);
            if (idx >= 0) state.dataWaiters.splice(idx, 1);
            reject(makeSdbError("SDB_READ_TIMEOUT", "Timed out reading SDB stream response."));
          }, readTimeoutMs);
        }
        state.dataWaiters.push(waiter);
      });
    }

    /**
     * Reads until stream closes and returns concatenated Buffer.
     * @param {number} [totalTimeoutMs]
     * @returns {Promise<Buffer>}
     */
    async function readAll(totalTimeoutMs) {
      /** @type {Buffer[]} */
      const parts = [];
      const deadline =
        totalTimeoutMs && totalTimeoutMs > 0 ? Date.now() + totalTimeoutMs : 0;

      while (true) {
        const remaining = deadline ? Math.max(1, deadline - Date.now()) : 0;
        const chunk = await readChunk(remaining);
        if (chunk === null) break;
        parts.push(chunk);
      }
      return Buffer.concat(parts);
    }

    function closeStream() {
      if (state.closed) return;
      state.closed = true;
      try {
        if (state.remoteId !== 0 && !closed) {
          writeRaw(encodeSdbPacket(SDB_CMD_CLSE, state.localId, state.remoteId));
        }
      } catch (_err) {}
      streams.delete(state.localId);
    }

    return {
      localId: state.localId,
      remoteId: state.remoteId,
      write,
      readChunk,
      readAll,
      close: closeStream,
    };
  }

  /**
   * Executes a remote shell command over SDB (`shell:<command>`).
   *
   * @param {string} command
   * @param {{ onStdout?: (chunkText: string, fullText: string) => void, timeoutMs?: number }} [shellOpts]
   * @returns {Promise<string>}
   */
  async function shell(command, shellOpts = {}) {
    let accumulated = "";
    const stream = await openStream(`shell:${command}`, {
      timeoutMs: shellOpts.timeoutMs || 15000,
      onData: (chunk) => {
        const text = chunk.toString("utf8");
        accumulated += text;
        if (typeof shellOpts.onStdout === "function") {
          shellOpts.onStdout(text, accumulated);
        }
      },
    });
    const raw = await stream.readAll(shellOpts.timeoutMs || 60000);
    return accumulated || raw.toString("utf8");
  }

  /**
   * Reads the Samsung TV's DUID via `shell:0 getduid`, falling back to
   * reading `/opt/etc/duid-gadget` when `0 getduid` is unavailable.
   *
   * @param {{ onProgress?: (event: SdbDeployProgressEvent) => void, timeoutMs?: number }} [duidOpts]
   * @returns {Promise<string>}
   */
  async function getDuid(duidOpts = {}) {
    const emit =
      typeof duidOpts.onProgress === "function" ? duidOpts.onProgress : () => {};
    emit(makeProgress("reading_duid", 20, "Reading Samsung TV Device Unique ID (DUID)…", { tvIp: host }));

    const timeoutMs = duidOpts.timeoutMs || 10000;
    try {
      const primaryOut = await shell("0 getduid", { timeoutMs });
      const duid = parseSamsungDuidOutput(primaryOut);
      if (duid) return duid;
    } catch (_err) {
      // Fallback below.
    }

    try {
      const fallbackOut = await shell("cat /opt/etc/duid-gadget", { timeoutMs });
      const duid = parseSamsungDuidOutput(fallbackOut);
      if (duid) return duid;
    } catch (_err) {
      // Error below.
    }

    throw makeSdbError(
      "DUID_READ_FAILED",
      "Could not read Samsung TV DUID via `0 getduid` or `/opt/etc/duid-gadget`."
    );
  }

  /**
   * Uploads a file buffer over the SDB `sync:` protocol (`SEND` -> `DATA`* -> `DONE` -> `OKAY`/`FAIL`)
   * with live upload byte percentage callbacks.
   *
   * @param {string} remotePath
   * @param {Buffer} fileBuffer
   * @param {{
   *   mode?: number,
   *   mtimeSec?: number,
   *   timeoutMs?: number,
   *   onProgress?: (event: SdbDeployProgressEvent) => void,
   * }} [pushOpts]
   * @returns {Promise<{ remotePath: string, bytesSent: number }>}
   */
  async function pushFile(remotePath, fileBuffer, pushOpts = {}) {
    const emit =
      typeof pushOpts.onProgress === "function" ? pushOpts.onProgress : () => {};
    const mode = Number.isInteger(pushOpts.mode) ? Number(pushOpts.mode) : 0o100644;
    const mtimeSec =
      typeof pushOpts.mtimeSec === "number" && Number.isFinite(pushOpts.mtimeSec)
        ? Math.floor(pushOpts.mtimeSec)
        : Math.floor(Date.now() / 1000);
    const timeoutMs = pushOpts.timeoutMs || 60000;

    const stream = await openStream("sync:", { timeoutMs });
    try {
      const specBuf = Buffer.from(`${remotePath},${mode}`, "utf8");
      const sendHdr = Buffer.alloc(8);
      sendHdr.write("SEND", 0, 4, "ascii");
      sendHdr.writeUInt32LE(specBuf.length >>> 0, 4);
      await stream.write(Buffer.concat([sendHdr, specBuf]));

      const totalBytes = fileBuffer.length;
      const chunkSize = Math.max(1024, Math.min(SDB_SYNC_MAX_CHUNK, maxData - 8));
      let bytesSent = 0;

      emit(
        makeProgress("uploading", 0, `Uploading VoidLink package (0%)…`, {
          tvIp: host,
          bytesSent: 0,
          totalBytes,
        })
      );

      while (bytesSent < totalBytes) {
        const end = Math.min(totalBytes, bytesSent + chunkSize);
        const slice = fileBuffer.subarray(bytesSent, end);
        const dataHdr = Buffer.alloc(8);
        dataHdr.write("DATA", 0, 4, "ascii");
        dataHdr.writeUInt32LE(slice.length >>> 0, 4);
        await stream.write(Buffer.concat([dataHdr, slice]));

        bytesSent = end;
        const pct = totalBytes > 0 ? Math.round((bytesSent / totalBytes) * 100) : 100;
        emit(
          makeProgress("uploading", pct, `Uploading VoidLink package (${pct}%)…`, {
            tvIp: host,
            bytesSent,
            totalBytes,
          })
        );
      }

      const donePkt = Buffer.alloc(8);
      donePkt.write("DONE", 0, 4, "ascii");
      donePkt.writeUInt32LE(mtimeSec >>> 0, 4);
      await stream.write(donePkt);

      // Read sync response (at least 8 bytes: "OKAY"+0 or "FAIL"+len+msg)
      /** @type {Buffer} */
      let resp = Buffer.alloc(0);
      while (resp.length < 8) {
        const chunk = await stream.readChunk(timeoutMs);
        if (chunk === null) break;
        resp = Buffer.concat([resp, chunk]);
      }
      if (resp.length < 4) {
        throw makeSdbError("SDB_SYNC_FAILED", "Empty response from TV sync: service.");
      }

      const statusTag = resp.subarray(0, 4).toString("ascii");
      if (statusTag === "FAIL") {
        const errLen = resp.length >= 8 ? resp.readUInt32LE(4) : 0;
        while (resp.length < 8 + errLen) {
          const more = await stream.readChunk(timeoutMs);
          if (more === null) break;
          resp = Buffer.concat([resp, more]);
        }
        const reason =
          errLen > 0
            ? resp.subarray(8, 8 + errLen).toString("utf8")
            : "Unknown sync failure";
        throw makeSdbError("SDB_SYNC_FAILED", `TV refused file upload to ${remotePath}: ${reason}`);
      }

      if (statusTag !== "OKAY") {
        throw makeSdbError(
          "SDB_SYNC_FAILED",
          `Unexpected TV sync response "${statusTag}" uploading to ${remotePath}.`
        );
      }

      return { remotePath, bytesSent };
    } finally {
      stream.close();
    }
  }

  /**
   * Installs an uploaded `.wgt` on the Samsung TV via `0 vd_appinstall` (modern retail
   * Samsung TVs), with automatic fallback to `0 was_install` and `pkgcmd -i -t wgt -p <path> -q`
   * whenever stdout is empty or the command is unavailable. Emits live progress events.
   *
   * @param {string} remoteWgtPath
   * @param {{
   *   pkgId?: string,
   *   timeoutMs?: number,
   *   onProgress?: (event: SdbDeployProgressEvent) => void,
   * }} [installOpts]
   * @returns {Promise<{ ok: true, remotePath: string, rawOutput: string }>}
   */
  async function installWgt(remoteWgtPath, installOpts = {}) {
    const emit =
      typeof installOpts.onProgress === "function" ? installOpts.onProgress : () => {};
    const pkgId = typeof installOpts.pkgId === "string" ? installOpts.pkgId.trim() : "";
    const timeoutMs = installOpts.timeoutMs || 120000;

    emit(makeProgress("installing", 0, "Installing VoidLink on Samsung TV…", { tvIp: host }));

    const installCommands = [
      `0 vd_appinstall ${pkgId || "VoidLink"} ${remoteWgtPath}`,
      pkgId ? `0 was_install ${pkgId} ${remoteWgtPath}` : `0 was_install ${remoteWgtPath}`,
      `pkgcmd -i -t wgt -p ${remoteWgtPath} -q`,
    ];

    /** @param {string} cmd */
    const runInstallCmd = async (cmd) => {
      let lastPct = -1;
      const output = await shell(cmd, {
        timeoutMs,
        onStdout: (_chunk, full) => {
          const parsed = parseTizenInstallOutput(full);
          if (parsed.percent !== null && parsed.percent !== lastPct) {
            lastPct = parsed.percent;
            emit(
              makeProgress(
                "installing",
                parsed.percent,
                `Installing VoidLink on Samsung TV (${parsed.percent}%)…`,
                { tvIp: host }
              )
            );
          }
        },
      });
      return output;
    };

    let rawOutput = "";
    let parsed = parseTizenInstallOutput("");
    let lastNonEmptyOutput = "";

    for (let i = 0; i < installCommands.length; i += 1) {
      rawOutput = await runInstallCmd(installCommands[i]);
      if (rawOutput.trim()) {
        lastNonEmptyOutput = rawOutput;
      }
      parsed = parseTizenInstallOutput(rawOutput);

      if (parsed.ok) {
        return { ok: true, remotePath: remoteWgtPath, rawOutput };
      }

      if (parsed.finished) {
        // Definitive TV installer error (e.g. -11 / -12 / 118) — do not retry fallback commands.
        break;
      }

      const shouldFallback =
        rawOutput.trim() === "" ||
        /not found|unknown command|invalid command/i.test(rawOutput);
      if (!shouldFallback) {
        break;
      }
    }

    if (parsed.finished) {
      throw makeSdbError(
        parsed.errorCode || "INSTALL_FAILED",
        parsed.message,
        { rawOutput }
      );
    }

    const diagOutput = (rawOutput.trim() || lastNonEmptyOutput.trim()).slice(0, 240);
    const diagMessage = diagOutput
      ? `Samsung TV installer exited without reporting completion. Output: ${diagOutput}`
      : "Samsung TV did not respond to vd_appinstall, was_install, or pkgcmd. Verify Developer Mode is enabled, the TV was cold-rebooted, and the debugging connection is authorized.";
    throw makeSdbError("INSTALL_INCOMPLETE", diagMessage, {
      rawOutput: rawOutput || lastNonEmptyOutput,
    });
  }

  function close() {
    closed = true;
    connected = false;
    if (socket && !socket.destroyed) {
      try {
        socket.destroy();
      } catch (_err) {}
    }
    socket = null;
  }

  return {
    connect,
    openStream,
    shell,
    getDuid,
    pushFile,
    installWgt,
    close,
    getMaxData: () => maxData,
    getRemoteBanner: () => remoteBanner,
  };
}

/**
 * VoidLink Bridge — Core Samsung TV Deployer Engine (Zero-Dependency Pure Node.js)
 *
 * Orchestrates:
 *  1. LAN Samsung TV Discovery (`:8001/api/v2/`, optional SSDP, TCP `:26101`)
 *  2. Pure-Node SDB (`:26101`) connection, on-TV approval handling & DUID read
 *  3. In-memory `.wgt` `bootstrap-host.json` injection & W3C XML-DSig signing
 *  4. SDB `sync:` upload & `was_install` / `pkgcmd` installation with progress events
 */

import {
  SAMSUNG_TV_HTTP_PORT,
  SAMSUNG_TV_SDB_PORT,
  diagnoseSamsungTv,
  discoverSamsungTvs,
  discoverSsdpSamsungIps,
  getLocalLanIpv4Addresses,
  isPrivateOrLoopbackIpv4,
  probeSamsungTv,
  probeSamsungTvHttp,
  probeSdbPort,
} from "./tv-discovery.mjs";
import {
  SAMSUNG_WGT_FALLBACK_TMP,
  SAMSUNG_WGT_PRIMARY_TMP,
  SDB_CMD_AUTH,
  SDB_CMD_CLSE,
  SDB_CMD_CNXN,
  SDB_CMD_OKAY,
  SDB_CMD_OPEN,
  SDB_CMD_WRTE,
  SDB_DEFAULT_MAX_DATA,
  SDB_HEADER_BYTES,
  SDB_PROTOCOL_VERSION,
  SDB_SYNC_MAX_CHUNK,
  computeSdbChecksum,
  createSdbClient,
  encodeSdbPacket,
  parseSamsungDuidOutput,
  parseTizenInstallOutput,
  tryDecodeSdbPacket,
} from "./sdb-client.mjs";
import {
  AUTHOR_SIGNATURE_FILENAME,
  BOOTSTRAP_HOST_FILENAME,
  DISTRIBUTOR_SIGNATURE_FILENAME,
  buildW3cWidgetSignatureXml,
  crc32,
  extractPemCertBodies,
  extractPkcs12Credentials,
  readZipEntries,
  registerPkcs12Adapter,
  signWgtBuffer,
  verifyWgtSignatures,
  writeZipEntries,
} from "./wgt-signer.mjs";

/** @typedef {import("@voidlink/core").BootstrapHostPayload} BootstrapHostPayload */
/** @typedef {import("@voidlink/core").DiscoveredSamsungTv} DiscoveredSamsungTv */
/** @typedef {import("@voidlink/core").SdbDeployProgressEvent} SdbDeployProgressEvent */
/** @typedef {import("./wgt-signer.mjs").SignerCredentialInput} SignerCredentialInput */

export {
  AUTHOR_SIGNATURE_FILENAME,
  BOOTSTRAP_HOST_FILENAME,
  DISTRIBUTOR_SIGNATURE_FILENAME,
  SAMSUNG_TV_HTTP_PORT,
  SAMSUNG_TV_SDB_PORT,
  SAMSUNG_WGT_FALLBACK_TMP,
  SAMSUNG_WGT_PRIMARY_TMP,
  SDB_CMD_AUTH,
  SDB_CMD_CLSE,
  SDB_CMD_CNXN,
  SDB_CMD_OKAY,
  SDB_CMD_OPEN,
  SDB_CMD_WRTE,
  SDB_DEFAULT_MAX_DATA,
  SDB_HEADER_BYTES,
  SDB_PROTOCOL_VERSION,
  SDB_SYNC_MAX_CHUNK,
  buildW3cWidgetSignatureXml,
  computeSdbChecksum,
  crc32,
  createSdbClient,
  diagnoseSamsungTv,
  discoverSamsungTvs,
  discoverSsdpSamsungIps,
  encodeSdbPacket,
  extractPemCertBodies,
  extractPkcs12Credentials,
  getLocalLanIpv4Addresses,
  isPrivateOrLoopbackIpv4,
  parseSamsungDuidOutput,
  parseTizenInstallOutput,
  probeSamsungTv,
  probeSamsungTvHttp,
  probeSdbPort,
  readZipEntries,
  registerPkcs12Adapter,
  signWgtBuffer,
  tryDecodeSdbPacket,
  verifyWgtSignatures,
  writeZipEntries,
};

/**
 * End-to-end pure-Node Samsung TV deploy pipeline:
 *  `connecting` -> `awaiting_tv_approval` -> `reading_duid` -> `signing_wgt` ->
 *  `uploading` -> `installing` -> `complete` | `error`
 *
 * @param {{
 *   tvIp: string,
 *   sdbPort?: number,
 *   unsignedWgt: Buffer,
 *   pkgId?: string,
 *   bootstrapHost?: BootstrapHostPayload | null,
 *   author?: SignerCredentialInput,
 *   distributor?: SignerCredentialInput,
 *   resolveCredentialsForDuid?: (duid: string) => Promise<{ author: SignerCredentialInput, distributor: SignerCredentialInput }>,
 *   connectTimeoutMs?: number,
 *   approvalTimeoutMs?: number,
 *   approvalHintDelayMs?: number,
 *   socketFactory?: (opts: { host: string, port: number }) => any,
 *   onProgress?: (event: SdbDeployProgressEvent) => void,
 * }} options
 * @returns {Promise<{ tvIp: string, duid: string, remotePath: string, injectedBootstrap: boolean }>}
 */
export async function deployWgtToSamsungTv(options) {
  const emit =
    typeof options.onProgress === "function" ? options.onProgress : () => {};
  const client = createSdbClient({
    host: options.tvIp,
    port: options.sdbPort || SAMSUNG_TV_SDB_PORT,
    connectTimeoutMs: options.connectTimeoutMs,
    approvalTimeoutMs: options.approvalTimeoutMs,
    approvalHintDelayMs: options.approvalHintDelayMs,
    socketFactory: options.socketFactory,
  });

  try {
    await client.connect({ onProgress: emit });
    const duid = await client.getDuid({ onProgress: emit });

    emit({
      phase: "signing_wgt",
      percent: 35,
      message: "Signing VoidLinkTizen.wgt for this Samsung TV…",
      tvIp: options.tvIp,
      duid,
    });

    const creds =
      typeof options.resolveCredentialsForDuid === "function"
        ? await options.resolveCredentialsForDuid(duid)
        : options.author && options.distributor
          ? { author: options.author, distributor: options.distributor }
          : null;

    if (!creds) {
      /** @type {Error & { code?: string }} */
      const err = new Error(
        "Signing credentials are required (pass author/distributor or resolveCredentialsForDuid)."
      );
      err.code = "MISSING_CREDENTIALS";
      throw err;
    }

    const { signedWgt, injectedBootstrap } = await signWgtBuffer(options.unsignedWgt, {
      author: creds.author,
      distributor: creds.distributor,
      bootstrapHost: options.bootstrapHost || null,
    });

    // Try standard Tizen SDK temp path first, falling back to `/tmp/VoidLinkTizen.wgt` for older Tizen 6.5 TVs.
    let uploadedPath = SAMSUNG_WGT_PRIMARY_TMP;
    try {
      await client.pushFile(SAMSUNG_WGT_PRIMARY_TMP, signedWgt, { onProgress: emit });
    } catch (primaryUploadErr) {
      uploadedPath = SAMSUNG_WGT_FALLBACK_TMP;
      try {
        await client.pushFile(SAMSUNG_WGT_FALLBACK_TMP, signedWgt, { onProgress: emit });
      } catch (_fallbackErr) {
        throw primaryUploadErr;
      }
    }

    await client.installWgt(uploadedPath, {
      pkgId: options.pkgId || "VdLnkTz001",
      onProgress: emit,
    });

    emit({
      phase: "complete",
      percent: 100,
      message: "VoidLink installed on Samsung TV!",
      tvIp: options.tvIp,
      duid,
    });

    return {
      tvIp: options.tvIp,
      duid,
      remotePath: uploadedPath,
      injectedBootstrap,
    };
  } catch (err) {
    const anyErr = /** @type {Error & { code?: string }} */ (err);
    emit({
      phase: "error",
      percent: 0,
      message: anyErr && anyErr.message ? anyErr.message : String(err),
      tvIp: options.tvIp,
      errorCode: anyErr && anyErr.code ? String(anyErr.code) : "DEPLOY_FAILED",
    });
    throw err;
  } finally {
    client.close();
  }
}

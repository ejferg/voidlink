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

import {
  AUTHOR_CERT_FILENAME,
  AUTHOR_KEY_FILENAME,
  CERT_METADATA_FILENAME,
  DISTRIBUTOR_CERT_FILENAME,
  DISTRIBUTOR_KEY_FILENAME,
  buildPkcs10CsrPem,
  buildSamsungOAuthStartUrl,
  buildWin32Pkcs12ExtractScript,
  createCertStore,
  encodeRsaParamsToPkcs8Pem,
  extractDuidsFromX509,
  extractPkcs12ViaOsNative,
  lockdownPathPermissions,
  normalizeDuidList,
  parseWin32Pkcs12Output,
  requestSamsungVdCertificate,
  resolveCertStoreDir,
  validatePemKeyCertPair,
  verifyPkcs10CsrPem,
} from "./cert-store.mjs";
import {
  WGT_FILENAME,
  WGT_SHA256_FILENAME,
  compareSemver,
  inspectWgtMetadata,
  resolveUnsignedWgtInfo,
  resolveWgtCacheDir,
} from "./wgt-resolver.mjs";
import {
  GITHUB_LATEST_RELEASE_URL,
  applyLatestWgtUpdate,
  assertTrustedGitHubHttpsUrl,
  checkLatestWgtRelease,
  fetchTrustedGitHubBuffer,
  parseSha256SumsText,
} from "./wgt-updater.mjs";
import {
  IPK_FILENAME,
  IPK_SHA256_FILENAME,
  WEBOS_DEFAULT_APP_ID,
  buildArArchive,
  buildTarArchive,
  injectBootstrapHostIntoIpk,
  inspectIpkMetadata,
  parseArArchive,
  parseTarArchive,
  resolveIpkCacheDir,
  resolveIpkInfo,
} from "./ipk-resolver.mjs";
import {
  WEBOS_DEV_SSH_PORT,
  WEBOS_IPK_TMP_PATH,
  WEBOS_KEY_SERVER_PORT,
  WEBOS_SSH_USER,
  buildWebOsSshArgs,
  createWebOsKeyStore,
  decryptWebOsPrivateKey,
  deployIpkToWebOsTv,
  diagnoseWebOsTv,
  discoverWebOsTvs,
  fetchWebOsKeyFromTv,
  pairWebOsTv,
  parseWebOsLunaInstallOutput,
  probeTcpPort,
  probeWebOsTv,
  resolveWebOsKeyStoreDir,
  runWebOsSshCommand,
} from "./webos-deployer.mjs";
import {
  ADMIN_CERTS_IMPORT_PATH,
  ADMIN_CERTS_OAUTH_ISSUE_PATH,
  ADMIN_CERTS_OAUTH_URL_PATH,
  ADMIN_CSRF_HEADER,
  ADMIN_DASHBOARD_PATH,
  ADMIN_DEPLOY_PATH,
  ADMIN_STATUS_PATH,
  ADMIN_TVS_PROBE_PATH,
  ADMIN_TVS_SCAN_PATH,
  ADMIN_WEBOS_DEPLOY_PATH,
  ADMIN_WEBOS_PAIR_PATH,
  ADMIN_WEBOS_PROBE_PATH,
  ADMIN_WEBOS_SCAN_PATH,
  ADMIN_WGT_APPLY_UPDATE_PATH,
  ADMIN_WGT_CHECK_UPDATE_PATH,
  renderAdminDashboardPage,
} from "./admin-dashboard.mjs";
/** @typedef {import("@voidlink/core").BootstrapHostPayload} BootstrapHostPayload */
/** @typedef {import("@voidlink/core").DiscoveredSamsungTv} DiscoveredSamsungTv */
/** @typedef {import("@voidlink/core").SdbDeployProgressEvent} SdbDeployProgressEvent */
/** @typedef {import("./wgt-signer.mjs").SignerCredentialInput} SignerCredentialInput */

export {
  ADMIN_CERTS_IMPORT_PATH,
  ADMIN_CERTS_OAUTH_ISSUE_PATH,
  ADMIN_CERTS_OAUTH_URL_PATH,
  ADMIN_CSRF_HEADER,
  ADMIN_DASHBOARD_PATH,
  ADMIN_DEPLOY_PATH,
  ADMIN_STATUS_PATH,
  ADMIN_TVS_PROBE_PATH,
  ADMIN_TVS_SCAN_PATH,
  ADMIN_WEBOS_DEPLOY_PATH,
  ADMIN_WEBOS_PAIR_PATH,
  ADMIN_WEBOS_PROBE_PATH,
  ADMIN_WEBOS_SCAN_PATH,
  ADMIN_WGT_APPLY_UPDATE_PATH,
  ADMIN_WGT_CHECK_UPDATE_PATH,
  AUTHOR_CERT_FILENAME,
  AUTHOR_KEY_FILENAME,
  AUTHOR_SIGNATURE_FILENAME,
  BOOTSTRAP_HOST_FILENAME,
  CERT_METADATA_FILENAME,
  DISTRIBUTOR_CERT_FILENAME,
  DISTRIBUTOR_KEY_FILENAME,
  DISTRIBUTOR_SIGNATURE_FILENAME,
  GITHUB_LATEST_RELEASE_URL,
  IPK_FILENAME,
  IPK_SHA256_FILENAME,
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
  WEBOS_DEFAULT_APP_ID,
  WEBOS_DEV_SSH_PORT,
  WEBOS_IPK_TMP_PATH,
  WEBOS_KEY_SERVER_PORT,
  WEBOS_SSH_USER,
  WGT_FILENAME,
  WGT_SHA256_FILENAME,
  applyLatestWgtUpdate,
  assertTrustedGitHubHttpsUrl,
  buildArArchive,
  buildPkcs10CsrPem,
  buildSamsungOAuthStartUrl,
  buildTarArchive,
  buildW3cWidgetSignatureXml,
  buildWebOsSshArgs,
  buildWin32Pkcs12ExtractScript,
  checkLatestWgtRelease,
  compareSemver,
  computeSdbChecksum,
  crc32,
  createCertStore,
  createSdbClient,
  createWebOsKeyStore,
  decryptWebOsPrivateKey,
  deployIpkToWebOsTv,
  diagnoseSamsungTv,
  diagnoseWebOsTv,
  discoverSamsungTvs,
  discoverSsdpSamsungIps,
  discoverWebOsTvs,
  encodeRsaParamsToPkcs8Pem,
  encodeSdbPacket,
  extractDuidsFromX509,
  extractPemCertBodies,
  extractPkcs12Credentials,
  extractPkcs12ViaOsNative,
  fetchTrustedGitHubBuffer,
  fetchWebOsKeyFromTv,
  getLocalLanIpv4Addresses,
  injectBootstrapHostIntoIpk,
  inspectIpkMetadata,
  inspectWgtMetadata,
  isPrivateOrLoopbackIpv4,
  lockdownPathPermissions,
  normalizeDuidList,
  pairWebOsTv,
  parseArArchive,
  parseSamsungDuidOutput,
  parseSha256SumsText,
  parseTarArchive,
  parseTizenInstallOutput,
  parseWebOsLunaInstallOutput,
  parseWin32Pkcs12Output,
  probeSamsungTv,
  probeSamsungTvHttp,
  probeSdbPort,
  probeTcpPort,
  probeWebOsTv,
  readZipEntries,
  registerPkcs12Adapter,
  renderAdminDashboardPage,
  requestSamsungVdCertificate,
  resolveCertStoreDir,
  resolveIpkCacheDir,
  resolveIpkInfo,
  resolveUnsignedWgtInfo,
  resolveWebOsKeyStoreDir,
  resolveWgtCacheDir,
  runWebOsSshCommand,
  signWgtBuffer,
  tryDecodeSdbPacket,
  validatePemKeyCertPair,
  verifyPkcs10CsrPem,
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
    const anyErr = /** @type {Error & { code?: string, duid?: string, nextDuids?: string[] }} */ (err);
    emit(
      Object.assign(
        {
          phase: /** @type {const} */ ("error"),
          percent: 0,
          message: anyErr && anyErr.message ? anyErr.message : String(err),
          tvIp: options.tvIp,
          errorCode: anyErr && anyErr.code ? String(anyErr.code) : "DEPLOY_FAILED",
        },
        anyErr && anyErr.duid ? { duid: anyErr.duid } : {},
        anyErr && Array.isArray(anyErr.nextDuids) ? { nextDuids: anyErr.nextDuids } : {}
      )
    );
    throw err;
  } finally {
    client.close();
  }
}

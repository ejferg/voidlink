/**
 * Non-Destructive `bootstrap-host.json` Pre-Pair Hook for `@voidlink/tizen`
 *
 * Strictly Chrome 80+ safe, zero secret/token logging.
 *
 * When a signed `.wgt` built by the VoidLink Bridge Deployer includes a root
 * `bootstrap-host.json`, this hook silently validates it and non-destructively
 * upserts the host into `hostStore` without touching unrelated user-saved hosts,
 * video/bitrate settings, or controller remapping profiles.
 */

import { BOOTSTRAP_HOST_FILENAME, validateBootstrapHostPayload } from "@voidlink/core";
import { BACKENDS } from "./host-store.js";

export const DEFAULT_BOOTSTRAP_HOST_URL = "./" + BOOTSTRAP_HOST_FILENAME;

/**
 * Non-destructively applies a validated `bootstrap-host.json` payload to `hostStore`.
 * Never logs `apiToken` or raw secrets to console.
 */
export function applyBootstrapHost(hostStore, rawPayload) {
  if (!hostStore || typeof hostStore.list !== "function" || typeof hostStore.upsert !== "function") {
    return { applied: false, reason: "invalid-store" };
  }

  const valid = validateBootstrapHostPayload(rawPayload);
  if (!valid) {
    return { applied: false, reason: "invalid-payload" };
  }

  const existingHosts = hostStore.list();
  const normalizedUrlLower = valid.baseUrl.toLowerCase();
  let matchedHost = null;
  let matchedById = false;

  for (let i = 0; i < existingHosts.length; i += 1) {
    const h = existingHosts[i];
    if (!h) continue;
    if (h.id === valid.id) {
      matchedHost = h;
      matchedById = true;
      break;
    }
    if (
      h.backend === BACKENDS.VIBEPOLLO_NATIVE &&
      typeof h.baseUrl === "string" &&
      h.baseUrl.trim().replace(/\/+$/, "").toLowerCase() === normalizedUrlLower
    ) {
      matchedHost = h;
    }
  }

  if (!matchedHost) {
    const inserted = hostStore.upsert({
      id: valid.id,
      backend: BACKENDS.VIBEPOLLO_NATIVE,
      name: valid.name,
      baseUrl: valid.baseUrl,
      apiToken: valid.apiToken || "",
    });
    if (!inserted) {
      return { applied: false, reason: "upsert-failed" };
    }
    return { applied: true, action: "inserted", hostId: inserted.id };
  }

  // Refresh matching host only when it shares the same bootstrap ID or lacks a saved token.
  // Never overwrite a different user-created host record that already has a valid token.
  const hasExistingToken = Boolean(
    typeof matchedHost.apiToken === "string" && matchedHost.apiToken.trim().length > 0
  );
  if (!matchedById && hasExistingToken) {
    return { applied: false, reason: "already-authenticated", hostId: matchedHost.id };
  }

  const updated = hostStore.upsert({
    id: matchedHost.id,
    backend: BACKENDS.VIBEPOLLO_NATIVE,
    name: valid.name || matchedHost.name,
    baseUrl: valid.baseUrl,
    apiToken: valid.apiToken || "",
  });
  if (!updated) {
    return { applied: false, reason: "upsert-failed" };
  }
  return { applied: true, action: "updated", hostId: updated.id };
}

/**
 * Fetches `./bootstrap-host.json` with `cache: "no-store"` and applies it
 * non-destructively. Silently resolves `{ applied: false, reason: "absent" }`
 * on 404, missing file, network failure, or malformed JSON.
 */
export async function loadBootstrapHostFromUrl(hostStore, options) {
  const opts = options || {};
  const fetchFn =
    typeof opts.fetch === "function"
      ? opts.fetch
      : typeof fetch === "function"
        ? fetch
        : null;
  const url = typeof opts.url === "string" && opts.url ? opts.url : DEFAULT_BOOTSTRAP_HOST_URL;

  if (!fetchFn) {
    return { applied: false, reason: "fetch-unavailable" };
  }

  try {
    const response = await fetchFn(url, { cache: "no-store" });
    if (!response || !response.ok) {
      return { applied: false, reason: "absent" };
    }
    const text = await response.text();
    if (!text || !text.trim()) {
      return { applied: false, reason: "absent" };
    }
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (_parseErr) {
      return { applied: false, reason: "invalid-json" };
    }
    return applyBootstrapHost(hostStore, parsed);
  } catch (_err) {
    // Silent no-op on 404 / file:// missing asset / dev server absence.
    return { applied: false, reason: "absent" };
  }
}

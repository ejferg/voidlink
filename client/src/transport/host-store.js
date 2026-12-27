/**
 * Persistent Host Store for VoidLink-Tizen.
 *
 * Primary backend:  "vibepollo-native" (HTTPS :47990, LAN Bridge HTTP :47991, or /vibepollo-api dev proxy)
 * Secondary backend: "ws-gateway"       (WebSocket :8000 for tsoas Gateway v1 / OpenstreamCo Direct v2)
 */

export const BACKENDS = Object.freeze({
  VIBEPOLLO_NATIVE: "vibepollo-native",
  WS_GATEWAY: "ws-gateway",
});

const STORAGE_KEY = "voidlink.tizen.hosts.v1";
const LEGACY_GATEWAY_KEY = "moonlight-webrtc.client.gateways.v1";

function sanitizeBaseUrl(raw) {
  const trimmed = String(raw || "").trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  if (trimmed.indexOf("/") === 0) {
    return trimmed; // Relative dev proxy path like "/vibepollo-api"
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  // Default to http:// for LAN bridge port 47991, https:// otherwise (e.g. 47990).
  if (/:47991$/.test(trimmed)) {
    return "http://" + trimmed;
  }
  return "https://" + trimmed;
}

export function normalizeHostProfile(candidate) {
  if (!candidate || typeof candidate !== "object") {
    return null;
  }
  const backend =
    candidate.backend === BACKENDS.WS_GATEWAY
      ? BACKENDS.WS_GATEWAY
      : BACKENDS.VIBEPOLLO_NATIVE;

  if (backend === BACKENDS.VIBEPOLLO_NATIVE) {
    const baseUrl = sanitizeBaseUrl(candidate.baseUrl);
    if (!baseUrl) return null;
    const id =
      typeof candidate.id === "string" && candidate.id.trim()
        ? candidate.id.trim()
        : "vp:" + baseUrl.toLowerCase();
    const name =
      typeof candidate.name === "string" && candidate.name.trim()
        ? candidate.name.trim().slice(0, 96)
        : "Vibepollo (" + baseUrl.replace(/^https?:\/\//i, "") + ")";
    return {
      id: id,
      backend: BACKENDS.VIBEPOLLO_NATIVE,
      name: name,
      baseUrl: baseUrl,
      apiToken: typeof candidate.apiToken === "string" ? candidate.apiToken.trim() : "",
      clientUuid: typeof candidate.clientUuid === "string" ? candidate.clientUuid.trim() : "",
    };
  }

  const host = String(candidate.host || "").trim();
  if (!host) return null;
  const port =
    Number.isInteger(Number(candidate.port)) && Number(candidate.port) > 0 && Number(candidate.port) <= 65535
      ? Number(candidate.port)
      : 8000;
  const id =
    typeof candidate.id === "string" && candidate.id.trim()
      ? candidate.id.trim()
      : "ws:" + host + ":" + String(port);
  const name =
    typeof candidate.name === "string" && candidate.name.trim()
      ? candidate.name.trim().slice(0, 96)
      : "Gateway " + host;
  const profile = {
    id: id,
    backend: BACKENDS.WS_GATEWAY,
    name: name,
    host: host,
    port: port,
  };
  if (typeof candidate.macAddress === "string" && candidate.macAddress.trim()) {
    profile.macAddress = candidate.macAddress.trim();
  }
  if (typeof candidate.clientId === "string" && typeof candidate.clientSecret === "string") {
    profile.clientId = candidate.clientId;
    profile.clientSecret = candidate.clientSecret;
  }
  return profile;
}

export function createHostStore(storage) {
  const backing = storage || (typeof window !== "undefined" ? window.localStorage : null);
  let hosts = [];

  function save() {
    try {
      if (backing) {
        backing.setItem(STORAGE_KEY, JSON.stringify(hosts));
      }
    } catch (_err) {
      // Non-fatal if TV storage is temporarily read-only.
    }
  }

  function load() {
    hosts = [];
    try {
      const raw = backing ? backing.getItem(STORAGE_KEY) : null;
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          for (let i = 0; i < parsed.length; i += 1) {
            const norm = normalizeHostProfile(parsed[i]);
            if (norm) hosts.push(norm);
          }
        }
      } else if (backing) {
        // One-time migration from legacy GatewayStore entries if present.
        const legacyRaw = backing.getItem(LEGACY_GATEWAY_KEY);
        if (legacyRaw) {
          const legacyParsed = JSON.parse(legacyRaw);
          if (Array.isArray(legacyParsed)) {
            for (let i = 0; i < legacyParsed.length; i += 1) {
              const norm = normalizeHostProfile(
                Object.assign({}, legacyParsed[i], { backend: BACKENDS.WS_GATEWAY })
              );
              if (norm) hosts.push(norm);
            }
          }
        }
      }
    } catch (_err) {
      hosts = [];
    }

    // Convenience: in Vite dev mode with VIBEPOLLO_URL set, seed a ready-to-use
    // /vibepollo-api host entry when no hosts are saved yet.
    const hasDevProxy = typeof __VIBEPOLLO_DEV_PROXY__ !== "undefined" && __VIBEPOLLO_DEV_PROXY__;
    if (hosts.length === 0 && hasDevProxy) {
      hosts.push(
        normalizeHostProfile({
          id: "vp:/vibepollo-api",
          backend: BACKENDS.VIBEPOLLO_NATIVE,
          name: "Vibepollo (Dev Proxy)",
          baseUrl: "/vibepollo-api",
          apiToken: "",
        })
      );
      save();
    }

    return list();
  }

  function list() {
    return hosts.map(function (h) {
      return Object.assign({}, h);
    });
  }

  function find(id) {
    const match = hosts.find(function (h) {
      return h.id === String(id);
    });
    return match ? Object.assign({}, match) : null;
  }

  function upsert(candidate) {
    const norm = normalizeHostProfile(candidate);
    if (!norm) return null;
    const idx = hosts.findIndex(function (h) {
      return h.id === norm.id;
    });
    if (idx >= 0) {
      hosts[idx] = norm;
    } else {
      hosts.push(norm);
    }
    save();
    return Object.assign({}, norm);
  }

  function remove(id) {
    const idx = hosts.findIndex(function (h) {
      return h.id === String(id);
    });
    if (idx < 0) return false;
    hosts.splice(idx, 1);
    save();
    return true;
  }

  return {
    load: load,
    list: list,
    find: find,
    upsert: upsert,
    remove: remove,
  };
}

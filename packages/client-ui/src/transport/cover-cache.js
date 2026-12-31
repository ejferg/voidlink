/**
 * Authenticated Cover Art Fetcher & Cache (Memory + IndexedDB).
 *
 * Vibepollo's GET /api/apps/:uuid/cover requires Authorization: Bearer <token>,
 * so bare <img src="..."> tags fail with 401. This module fetches cover images
 * with the Bearer header, caches the Blobs in IndexedDB (when available) and
 * object URLs in memory, and revokes object URLs cleanly on teardown.
 */

const DB_NAME = "voidlink-tizen-cover-cache";
const DB_VERSION = 1;
const STORE_NAME = "covers";
const MAX_DB_ENTRIES = 120;

function openCoverDb(dbName) {
  const name = typeof dbName === "string" && dbName.trim() ? dbName.trim() : DB_NAME;
  return new Promise(function (resolve) {
    if (typeof indexedDB === "undefined") {
      resolve(null);
      return;
    }
    try {
      const req = indexedDB.open(name, DB_VERSION);
      req.onupgradeneeded = function () {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: "key" });
          store.createIndex("updatedAt", "updatedAt", { unique: false });
        }
      };
      req.onsuccess = function () {
        resolve(req.result);
      };
      req.onerror = function () {
        resolve(null);
      };
    } catch (_err) {
      resolve(null);
    }
  });
}

function idbGet(db, key) {
  return new Promise(function (resolve) {
    if (!db) {
      resolve(null);
      return;
    }
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = function () {
        resolve(req.result && req.result.blob ? req.result.blob : null);
      };
      req.onerror = function () {
        resolve(null);
      };
    } catch (_err) {
      resolve(null);
    }
  });
}

function idbPut(db, key, blob) {
  return new Promise(function (resolve) {
    if (!db || !blob) {
      resolve();
      return;
    }
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      store.put({ key: key, blob: blob, updatedAt: Date.now() });
      const countReq = store.count();
      countReq.onsuccess = function () {
        const excess = (countReq.result || 0) - MAX_DB_ENTRIES;
        if (excess > 0) {
          let removed = 0;
          const cursorReq = store.index("updatedAt").openCursor();
          cursorReq.onsuccess = function () {
            const cursor = cursorReq.result;
            if (cursor && removed < excess) {
              cursor.delete();
              removed += 1;
              cursor.continue();
            }
          };
        }
      };
      tx.oncomplete = function () { resolve(); };
      tx.onerror = function () { resolve(); };
    } catch (_err) {
      resolve();
    }
  });
}

export function createCoverCache(options) {
  const opts = options || {};
  const dbName =
    typeof opts.dbName === "string" && opts.dbName.trim() ? opts.dbName.trim() : DB_NAME;
  const memoryUrls = new Map(); // cacheKey -> blob: URL
  const inFlight = new Map(); // cacheKey -> Promise<string | null>
  let dbPromise = null;

  function getDb() {
    if (!dbPromise) {
      dbPromise = openCoverDb(dbName);
    }
    return dbPromise;
  }

  async function fetchAuthenticatedCover(cacheKey, url, headers) {
    if (!cacheKey || !url) {
      return null;
    }
    if (memoryUrls.has(cacheKey)) {
      return memoryUrls.get(cacheKey);
    }
    if (inFlight.has(cacheKey)) {
      return inFlight.get(cacheKey);
    }

    const task = (async function () {
      try {
        const db = await getDb();
        const cachedBlob = await idbGet(db, cacheKey);
        if (cachedBlob && cachedBlob.size > 0) {
          const objectUrl = URL.createObjectURL(cachedBlob);
          memoryUrls.set(cacheKey, objectUrl);
          return objectUrl;
        }

        const response = await fetch(url, {
          method: "GET",
          headers: headers || {},
        });
        if (!response.ok) {
          return null;
        }
        const contentType = (response.headers.get("content-type") || "").toLowerCase();
        if (contentType && contentType.indexOf("image/") !== 0) {
          return null;
        }
        const blob = await response.blob();
        if (!blob || blob.size === 0) {
          return null;
        }
        await idbPut(db, cacheKey, blob);
        const objectUrl = URL.createObjectURL(blob);
        memoryUrls.set(cacheKey, objectUrl);
        return objectUrl;
      } catch (_err) {
        return null;
      } finally {
        inFlight.delete(cacheKey);
      }
    })();

    inFlight.set(cacheKey, task);
    return task;
  }

  function revokeAll() {
    memoryUrls.forEach(function (url) {
      try {
        URL.revokeObjectURL(url);
      } catch (_err) {
        // Ignored.
      }
    });
    memoryUrls.clear();
  }

  return {
    fetchAuthenticatedCover: fetchAuthenticatedCover,
    revokeAll: revokeAll,
  };
}

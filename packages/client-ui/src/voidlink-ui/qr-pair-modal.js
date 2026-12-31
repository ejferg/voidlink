/**
 * Controller-Navigable RFC 8628 SVG QR Code + 4-Digit PIN Pairing Modal
 * for Samsung Tizen 6.5-10 (`chrome80` & `html.is-tizen` safe).
 *
 * Lifecycle:
 *  - POST <baseUrl>/vibepollo-bridge/pair/start -> renders inline SVG QR + 4-digit PIN
 *  - Polls POST <baseUrl>/vibepollo-bridge/pair/poll every 2000ms with 256-bit deviceCode
 *  - 1 Hz live MM:SS countdown timer (05:00 -> 00:00)
 *  - Auto-saves host & Bearer token on `approved`
 *  - Graceful fallback to manual token input if an older v1 bridge returns 404/405/501
 */

import {
  PAIR_POLL_INTERVAL_MS,
  PAIR_POLL_PATH,
  PAIR_START_PATH,
  PAIR_TTL_SECONDS,
  buildPairUrls,
} from "@voidlink/core";
import { focusElementWithRing } from "../input/index.js";
import { renderQrSvg } from "./qr-svg.js";

function formatCountdown(seconds) {
  const safe = Math.max(0, Math.floor(Number(seconds) || 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return String(mins) + ":" + (secs < 10 ? "0" : "") + String(secs);
}

function formatSpacedPin(pin) {
  const digits = String(pin || "").replace(/[^0-9]/g, "");
  if (!digits) return "— — — —";
  return digits.split("").join(" ");
}

function normalizeBridgeBaseUrl(rawUrl) {
  return String(rawUrl || "").trim().replace(/\/+$/, "");
}

function detectDeviceName(isTizen) {
  try {
    if (
      typeof window !== "undefined" &&
      window.webapis &&
      window.webapis.productinfo &&
      typeof window.webapis.productinfo.getRealModel === "function"
    ) {
      const model = window.webapis.productinfo.getRealModel();
      if (model && String(model).trim()) {
        return "Samsung TV (" + String(model).trim() + ")";
      }
    }
  } catch (_err) {}
  return isTizen ? "Samsung Tizen TV" : "VoidLink Web Client";
}

export function createQrPairModal(options) {
  const rootEl = options.rootEl;
  const platform = options.platform || null;
  const isTizen = Boolean(
    options.isTizen !== undefined
      ? options.isTizen
      : platform && typeof platform.isTizenWebView === "function" && platform.isTizenWebView()
  );
  const clientPlatform =
    (platform && platform.id) || (isTizen ? "tizen" : "web");
  const resolveDeviceName = function () {
    if (platform && typeof platform.getDeviceName === "function") {
      try {
        const name = platform.getDeviceName();
        if (name && String(name).trim()) return String(name).trim();
      } catch (_err) {}
    }
    return detectDeviceName(isTizen);
  };
  const onApproved = typeof options.onApproved === "function" ? options.onApproved : function () {};
  const onManualFallback =
    typeof options.onManualFallback === "function" ? options.onManualFallback : function () {};
  const onCancel = typeof options.onCancel === "function" ? options.onCancel : function () {};

  const qrSlot = rootEl.querySelector("#bridge-pair-qr-slot");
  const hostBadge = rootEl.querySelector("#bridge-pair-host-name");
  const pinDisplay = rootEl.querySelector("#bridge-pair-pin");
  const urlDisplay = rootEl.querySelector("#bridge-pair-url");
  const countdownEl = rootEl.querySelector("#bridge-pair-countdown");
  const statusEl = rootEl.querySelector("#bridge-pair-status");
  const refreshBtn = rootEl.querySelector("#bridge-pair-refresh-btn");
  const manualBtn = rootEl.querySelector("#bridge-pair-manual-btn");
  const cancelBtn = rootEl.querySelector("#bridge-pair-cancel-btn");

  let activeGen = 0;
  let pollTimer = null;
  let countdownTimer = null;
  let activeAbort = null;
  let currentBaseUrl = "";
  let currentHostHint = "";
  let currentDeviceCode = "";
  let remainingSeconds = PAIR_TTL_SECONDS;
  let pollIntervalMs = PAIR_POLL_INTERVAL_MS;

  function stopTimersAndRequests() {
    if (pollTimer !== null) {
      window.clearTimeout(pollTimer);
      pollTimer = null;
    }
    if (countdownTimer !== null) {
      window.clearInterval(countdownTimer);
      countdownTimer = null;
    }
    if (activeAbort) {
      try {
        activeAbort.abort();
      } catch (_err) {}
      activeAbort = null;
    }
  }

  function setStatus(text, tone) {
    if (!statusEl) return;
    statusEl.textContent = text || "";
    statusEl.className =
      "bridge-pair-status" +
      (tone === "error" ? " is-error" : tone === "success" ? " is-success" : "");
  }

  function renderCountdown() {
    if (!countdownEl) return;
    countdownEl.textContent = "Expires in " + formatCountdown(remainingSeconds);
    countdownEl.classList.toggle("is-low", remainingSeconds > 0 && remainingSeconds <= 30);
    countdownEl.classList.toggle("is-expired", remainingSeconds <= 0);
  }

  function renderQrPlaceholder(message) {
    if (!qrSlot) return;
    qrSlot.innerHTML =
      '<div class="bridge-pair-qr-loading">' +
      String(message || "Generating QR…") +
      "</div>";
  }

  function closeInternal() {
    activeGen += 1;
    stopTimersAndRequests();
    currentDeviceCode = "";
    rootEl.hidden = true;
  }

  function handleExpiredOrLocked(kind) {
    stopTimersAndRequests();
    currentDeviceCode = "";
    remainingSeconds = 0;
    renderCountdown();
    if (kind === "locked") {
      setStatus(
        "Pairing code locked after 5 failed attempts. Select Refresh Code to generate a new PIN.",
        "error"
      );
    } else {
      setStatus("Pairing code expired. Select Refresh Code to generate a new PIN.", "error");
    }
    focusElementWithRing(refreshBtn);
  }

  function fetchJsonWithTimeout(url, payload, timeoutMs) {
    return new Promise(function (resolve, reject) {
      let controller = null;
      if (typeof AbortController === "function") {
        controller = new AbortController();
        activeAbort = controller;
      }
      let settled = false;
      const timer = window.setTimeout(function () {
        if (settled) return;
        settled = true;
        if (controller) {
          try {
            controller.abort();
          } catch (_err) {}
        }
        reject(new Error("Request timed out"));
      }, timeoutMs || 6000);

      const fetchOpts = {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(payload || {}),
      };
      if (controller) {
        fetchOpts.signal = controller.signal;
      }

      fetch(url, fetchOpts)
        .then(function (res) {
          return res
            .text()
            .then(function (text) {
              let data = null;
              try {
                data = text ? JSON.parse(text) : null;
              } catch (_err) {}
              return { status: res.status, ok: res.ok, data: data };
            });
        })
        .then(function (out) {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          if (activeAbort === controller) activeAbort = null;
          resolve(out);
        })
        .catch(function (err) {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          if (activeAbort === controller) activeAbort = null;
          reject(err);
        });
    });
  }

  function scheduleNextPoll(gen) {
    if (gen !== activeGen || rootEl.hidden || !currentDeviceCode) return;
    pollTimer = window.setTimeout(function () {
      pollOnce(gen);
    }, pollIntervalMs);
  }

  async function pollOnce(gen) {
    if (gen !== activeGen || rootEl.hidden || !currentDeviceCode) return;
    try {
      const res = await fetchJsonWithTimeout(
        currentBaseUrl + PAIR_POLL_PATH,
        { deviceCode: currentDeviceCode },
        5000
      );
      if (gen !== activeGen || rootEl.hidden) return;

      if (res.status === 404 || res.status === 405 || res.status === 501) {
        closeInternal();
        onManualFallback(
          "This host/bridge does not support QR pairing (HTTP " +
            String(res.status) +
            "). Paste your scoped API token below."
        );
        return;
      }

      const data = res.data || {};
      if (data.status === "approved" && typeof data.token === "string" && data.token.trim()) {
        stopTimersAndRequests();
        const approvedHost =
          (typeof data.hostName === "string" && data.hostName.trim()) ||
          currentHostHint ||
          "Vibepollo PC";
        setStatus("Paired with " + approvedHost + "! Saving host…", "success");
        const savedBaseUrl = currentBaseUrl;
        const savedToken = data.token.trim();
        window.setTimeout(function () {
          if (gen !== activeGen) return;
          closeInternal();
          onApproved({
            token: savedToken,
            hostName: approvedHost,
            baseUrl: savedBaseUrl,
          });
        }, 350);
        return;
      }

      if (data.status === "locked") {
        handleExpiredOrLocked("locked");
        return;
      }

      if (data.status === "expired") {
        handleExpiredOrLocked("expired");
        return;
      }

      if (data.status === "pending" && typeof data.expiresIn === "number" && isFinite(data.expiresIn)) {
        remainingSeconds = Math.max(0, Math.floor(data.expiresIn));
        renderCountdown();
        if (remainingSeconds <= 0) {
          handleExpiredOrLocked("expired");
          return;
        }
      }
      scheduleNextPoll(gen);
    } catch (_err) {
      if (gen !== activeGen || rootEl.hidden) return;
      // Transient LAN hiccup — keep polling until TTL expires.
      scheduleNextPoll(gen);
    }
  }

  async function requestNewCode(gen) {
    stopTimersAndRequests();
    currentDeviceCode = "";
    remainingSeconds = PAIR_TTL_SECONDS;
    renderCountdown();
    if (pinDisplay) pinDisplay.textContent = "— — — —";
    if (urlDisplay) urlDisplay.textContent = currentBaseUrl + "/pair";
    renderQrPlaceholder("Requesting pairing code…");
    setStatus("Contacting Vibepollo LAN Bridge…", "info");

    try {
      const res = await fetchJsonWithTimeout(
        currentBaseUrl + PAIR_START_PATH,
        {
          deviceName: resolveDeviceName(),
          clientPlatform: clientPlatform,
        },
        6000
      );
      if (gen !== activeGen || rootEl.hidden) return;

      // Graceful fallback for older v1 LAN bridge or direct :47990 Vibepollo without /pair endpoints
      if (res.status === 404 || res.status === 405 || res.status === 501) {
        closeInternal();
        onManualFallback(
          "This LAN bridge does not support QR/PIN pairing yet (HTTP " +
            String(res.status) +
            "). Paste your scoped API token manually."
        );
        return;
      }

      if (res.status === 403) {
        setStatus(
          "Bridge rejected pairing request (HTTP 403 — check LAN / Tailscale network allowlist).",
          "error"
        );
        renderQrPlaceholder("Access denied");
        focusElementWithRing(manualBtn);
        return;
      }

      const data = res.data;
      if (!res.ok || !data || !data.deviceCode || !data.pin) {
        const errMsg =
          (data && typeof data.error === "string" && data.error) ||
          "Bridge returned HTTP " + String(res.status) + " while starting pairing.";
        setStatus(errMsg, "error");
        renderQrPlaceholder("Unavailable");
        focusElementWithRing(refreshBtn);
        return;
      }

      currentDeviceCode = String(data.deviceCode);
      pollIntervalMs = Math.max(1000, Number(data.pollIntervalMs) || PAIR_POLL_INTERVAL_MS);
      remainingSeconds = Math.max(10, Number(data.expiresIn) || PAIR_TTL_SECONDS);

      const resolvedHostName =
        (typeof data.hostName === "string" && data.hostName.trim()) ||
        currentHostHint ||
        "Vibepollo PC";
      if (hostBadge) hostBadge.textContent = resolvedHostName;
      if (pinDisplay) pinDisplay.textContent = formatSpacedPin(data.pin);

      const fallbackUrls = buildPairUrls(currentBaseUrl, data.pin);
      const verificationUrl =
        (typeof data.verificationUrl === "string" && data.verificationUrl.trim()) ||
        fallbackUrls.verificationUrl;
      const verificationUrlComplete =
        (typeof data.verificationUrlComplete === "string" && data.verificationUrlComplete.trim()) ||
        fallbackUrls.verificationUrlComplete;

      if (urlDisplay) urlDisplay.textContent = verificationUrl;
      if (qrSlot) {
        qrSlot.innerHTML = renderQrSvg(verificationUrlComplete, {
          sizePx: 232,
          quietZone: 4,
          fg: "#0B0D12",
          bg: "#FFFFFF",
          label: "Scan to pair with " + resolvedHostName + " using PIN " + String(data.pin),
        });
      }

      renderCountdown();
      setStatus(
        data.hasSavedHostToken
          ? "Scan QR on your phone for one-tap approval, or enter PIN at the URL above."
          : "Scan QR on your phone or open the URL above and enter the 4-digit PIN.",
        "info"
      );

      countdownTimer = window.setInterval(function () {
        if (gen !== activeGen || rootEl.hidden) return;
        remainingSeconds = Math.max(0, remainingSeconds - 1);
        renderCountdown();
        if (remainingSeconds <= 0) {
          handleExpiredOrLocked("expired");
        }
      }, 1000);

      scheduleNextPoll(gen);
      focusElementWithRing(refreshBtn);
    } catch (_err) {
      if (gen !== activeGen || rootEl.hidden) return;
      setStatus(
        "Could not reach LAN bridge for QR pairing. Verify port 47991 is running or enter token manually.",
        "error"
      );
      renderQrPlaceholder("Unreachable");
      focusElementWithRing(manualBtn);
    }
  }

  refreshBtn.addEventListener("click", function () {
    if (rootEl.hidden || !currentBaseUrl) return;
    activeGen += 1;
    requestNewCode(activeGen);
  });

  manualBtn.addEventListener("click", function () {
    closeInternal();
    onManualFallback("");
  });

  cancelBtn.addEventListener("click", function () {
    closeInternal();
    onCancel();
  });

  return {
    open: function (baseUrl, hostNameHint) {
      const normalized = normalizeBridgeBaseUrl(baseUrl);
      if (!normalized) {
        onManualFallback("Enter a valid LAN bridge URL first.");
        return;
      }
      activeGen += 1;
      currentBaseUrl = normalized;
      currentHostHint = String(hostNameHint || "").trim();
      if (hostBadge) hostBadge.textContent = currentHostHint || "Vibepollo PC";
      rootEl.hidden = false;
      focusElementWithRing(cancelBtn);
      requestNewCode(activeGen);
    },
    close: function (triggerCancel) {
      if (rootEl.hidden) return;
      closeInternal();
      if (triggerCancel) {
        onCancel();
      }
    },
    isOpen: function () {
      return !rootEl.hidden;
    },
  };
}

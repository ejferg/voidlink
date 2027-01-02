/**
 * Zero-Dependency Loopback Admin Dashboard UI (`http://127.0.0.1:47991/` & `/vibepollo-bridge/admin`).
 *
 * Strictly served ONLY to loopback (`127.0.0.1` / `::1`) clients with an in-memory
 * per-boot CSRF token (`X-Cynthia-CSRF`) embedded for all state-mutating requests.
 * Zero external CDN assets, strict CSP, dark One UI aesthetic.
 */

export const ADMIN_DASHBOARD_PATH = "/vibepollo-bridge/admin";
export const ADMIN_STATUS_PATH = "/vibepollo-bridge/admin/status";
export const ADMIN_TVS_SCAN_PATH = "/vibepollo-bridge/admin/tvs/scan";
export const ADMIN_TVS_PROBE_PATH = "/vibepollo-bridge/admin/tvs/probe";
export const ADMIN_CERTS_OAUTH_URL_PATH = "/vibepollo-bridge/admin/certs/oauth-url";
export const ADMIN_CERTS_OAUTH_ISSUE_PATH = "/vibepollo-bridge/admin/certs/oauth-issue";
export const ADMIN_CERTS_IMPORT_PATH = "/vibepollo-bridge/admin/certs/import";
export const ADMIN_DEPLOY_PATH = "/vibepollo-bridge/admin/deploy";
export const ADMIN_WGT_CHECK_UPDATE_PATH = "/vibepollo-bridge/admin/wgt/check-update";
export const ADMIN_WGT_APPLY_UPDATE_PATH = "/vibepollo-bridge/admin/wgt/apply-update";
export const ADMIN_WEBOS_SCAN_PATH = "/vibepollo-bridge/admin/webos/scan";
export const ADMIN_WEBOS_PROBE_PATH = "/vibepollo-bridge/admin/webos/probe";
export const ADMIN_WEBOS_PAIR_PATH = "/vibepollo-bridge/admin/webos/pair";
export const ADMIN_WEBOS_DEPLOY_PATH = "/vibepollo-bridge/admin/webos/deploy";
export const ADMIN_CSRF_HEADER = "x-cynthia-csrf";

/** @param {string} str */
function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Renders the self-contained dark-mode Loopback Admin Dashboard HTML.
 *
 * @param {{
 *   hostName: string,
 *   listenPort: number,
 *   csrfToken: string,
 * }} options
 * @returns {string}
 */
export function renderAdminDashboardPage(options) {
  const safeHost = escapeHtml(options.hostName || "Vibepollo PC");
  const port = Number(options.listenPort) || 47991;
  const csrfJson = JSON.stringify(String(options.csrfToken || ""));

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="theme-color" content="#0D1021" />
  <meta name="color-scheme" content="dark" />
  <title>Cynthia Bridge — TV Deployer</title>
  <link rel="icon" href="/favicon.ico" sizes="any" />
  <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
  <style>
    @font-face {
      font-family: "Outfit";
      font-style: normal;
      font-weight: 600;
      font-display: swap;
      src: url("/vibepollo-bridge/assets/fonts/outfit-600.woff2") format("woff2");
    }
    @font-face {
      font-family: "Outfit";
      font-style: normal;
      font-weight: 700;
      font-display: swap;
      src: url("/vibepollo-bridge/assets/fonts/outfit-700.woff2") format("woff2");
    }
    @font-face {
      font-family: "DM Sans";
      font-style: normal;
      font-weight: 400;
      font-display: swap;
      src: url("/vibepollo-bridge/assets/fonts/dm-sans-400.woff2") format("woff2");
    }
    @font-face {
      font-family: "DM Sans";
      font-style: normal;
      font-weight: 500;
      font-display: swap;
      src: url("/vibepollo-bridge/assets/fonts/dm-sans-500.woff2") format("woff2");
    }
    @font-face {
      font-family: "DM Sans";
      font-style: normal;
      font-weight: 600;
      font-display: swap;
      src: url("/vibepollo-bridge/assets/fonts/dm-sans-600.woff2") format("woff2");
    }
    @font-face {
      font-family: "Space Grotesk";
      font-style: normal;
      font-weight: 500;
      font-display: swap;
      src: url("/vibepollo-bridge/assets/fonts/space-grotesk-500.woff2") format("woff2");
    }
    @font-face {
      font-family: "Space Grotesk";
      font-style: normal;
      font-weight: 700;
      font-display: swap;
      src: url("/vibepollo-bridge/assets/fonts/space-grotesk-700.woff2") format("woff2");
    }
    * { box-sizing: border-box; }
    :root {
      /* Canvas & Satin Surfaces (Opaque / Alpha-safe, NO blur filters) */
      --cynthia-bg-canvas: #0D1021;
      --cynthia-bg-ambient: radial-gradient(circle at 14% 8%, #181F42 0%, #0D1021 60%);
      --cynthia-surface-1: #131830;
      --cynthia-surface-2: #1A2140;
      --cynthia-surface-overlay: rgba(13, 16, 33, 0.94);
      --cynthia-border-subtle: rgba(169, 184, 255, 0.14);
      --cynthia-border-strong: rgba(169, 184, 255, 0.28);

      /* Brand Accents & 10-Foot Contrast Pairing */
      --cynthia-periwinkle: #A9B8FF;
      --cynthia-iris: #7C6AE6;
      --cynthia-iris-hover: #8B7BF0;
      --cynthia-pearl: #EEF1FA;
      --cynthia-text-secondary: #B4BEE0;
      --cynthia-text-muted: #7E88B0;

      /* Focus Ring */
      --cynthia-focus-border: 2px solid #EEF1FA;
      --cynthia-focus-glow: 0 0 0 4px rgba(169, 184, 255, 0.28), 0 8px 24px rgba(13, 16, 33, 0.65);

      /* Harmonized Semantic Status */
      --cynthia-online-bg: rgba(34, 197, 94, 0.14);
      --cynthia-online-text: #86EFAC;
      --cynthia-online-dot: #22C55E;
      --cynthia-warning-bg: rgba(250, 204, 21, 0.14);
      --cynthia-warning-text: #FDE047;
      --cynthia-danger-bg: #351728;
      --cynthia-danger-border: rgba(255, 143, 163, 0.32);
      --cynthia-danger-text: #FF8FA3;

      /* Typography Roles */
      --cynthia-font-heading: 'Outfit', -apple-system, BlinkMacSystemFont, sans-serif;
      --cynthia-font-body: 'DM Sans', -apple-system, BlinkMacSystemFont, sans-serif;
      --cynthia-font-accent: 'Space Grotesk', ui-monospace, SFMono-Regular, monospace;
    }
    html, body {
      margin: 0;
      padding: 0;
      min-height: 100%;
      background-color: var(--cynthia-bg-canvas);
      background-image: var(--cynthia-bg-ambient);
      color: var(--cynthia-pearl);
      font-family: var(--cynthia-font-body);
      -webkit-font-smoothing: antialiased;
    }
    .shell {
      max-width: 1080px;
      margin: 0 auto;
      padding: 28px 20px 56px;
      display: flex;
      flex-direction: column;
      gap: 20px;
    }
    .topbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 14px;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 14px;
    }
    .brand-mark {
      width: 46px;
      height: 46px;
      border-radius: 15px;
      background: var(--cynthia-surface-1);
      border: 1px solid var(--cynthia-border-strong);
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .cynthia-wordmark {
      font-family: var(--cynthia-font-heading);
      font-weight: 700;
      letter-spacing: 0.16em;
      text-transform: uppercase;
      color: var(--cynthia-pearl);
    }
    .brand h1 {
      margin: 0;
      font-family: var(--cynthia-font-heading);
      font-size: 20px;
      font-weight: 700;
      display: flex;
      align-items: baseline;
      gap: 10px;
      flex-wrap: wrap;
    }
    .brand-subtitle-tag {
      font-family: var(--cynthia-font-body);
      font-size: 14px;
      font-weight: 500;
      letter-spacing: 0;
      color: var(--cynthia-periwinkle);
    }
    .brand p {
      margin: 3px 0 0;
      font-size: 13px;
      color: var(--cynthia-text-secondary);
      font-family: var(--cynthia-font-accent);
      font-variant-numeric: tabular-nums;
    }
    .loopback-pill {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 7px 14px;
      border-radius: 999px;
      background: var(--cynthia-online-bg);
      border: 1px solid rgba(34, 197, 94, 0.30);
      color: var(--cynthia-online-text);
      font-family: var(--cynthia-font-accent);
      font-variant-numeric: tabular-nums;
      font-size: 12px;
      font-weight: 600;
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(12, 1fr);
      gap: 18px;
    }
    .card {
      background: var(--cynthia-surface-1);
      border: 1px solid var(--cynthia-border-subtle);
      border-radius: 20px;
      padding: 20px;
      grid-column: span 12;
    }
    .card-half { grid-column: span 6; }
    @media (max-width: 860px) {
      .card-half { grid-column: span 12; }
    }
    .card-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
      margin-bottom: 16px;
    }
    .card-head h2 {
      margin: 0;
      font-family: var(--cynthia-font-heading);
      font-size: 17px;
      font-weight: 700;
      color: var(--cynthia-pearl);
    }
    .card-sub {
      margin: 2px 0 0;
      font-size: 13px;
      color: var(--cynthia-text-secondary);
    }
    .pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 4px 11px;
      border-radius: 999px;
      font-family: var(--cynthia-font-accent);
      font-variant-numeric: tabular-nums;
      font-size: 12px;
      font-weight: 600;
      border: 1px solid var(--cynthia-border-subtle);
      background: var(--cynthia-bg-canvas);
      color: var(--cynthia-text-secondary);
    }
    .pill.ok { background: var(--cynthia-online-bg); border-color: rgba(34, 197, 94, 0.32); color: var(--cynthia-online-text); }
    .pill.warn { background: var(--cynthia-warning-bg); border-color: rgba(250, 204, 21, 0.34); color: var(--cynthia-warning-text); }
    .pill.err { background: var(--cynthia-danger-bg); border-color: var(--cynthia-danger-border); color: var(--cynthia-danger-text); }
    .dot { width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
    .stat-list {
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .stat-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 10px 12px;
      border-radius: 12px;
      background: #0E1226;
      border: 1px solid var(--cynthia-border-subtle);
      font-size: 13px;
    }
    .stat-label { color: var(--cynthia-text-secondary); }
    .stat-val { font-weight: 600; text-align: right; color: var(--cynthia-pearl); }
    label {
      display: block;
      font-size: 12px;
      font-weight: 600;
      color: var(--cynthia-text-secondary);
      margin-bottom: 5px;
    }
    input[type="text"], input[type="password"], select, textarea {
      width: 100%;
      background: #0E1226;
      border: 1.5px solid var(--cynthia-border-strong);
      border-radius: 10px;
      color: var(--cynthia-pearl);
      padding: 9px 11px;
      font-size: 13px;
      font-family: var(--cynthia-font-body);
      outline: none;
    }
    textarea { min-height: 76px; font-family: var(--cynthia-font-accent); font-size: 11px; resize: vertical; }
    input:focus, select:focus, textarea:focus {
      border: var(--cynthia-focus-border);
      box-shadow: var(--cynthia-focus-glow);
      background: var(--cynthia-surface-2);
    }
    .field-highlight {
      border-color: var(--cynthia-warning-text) !important;
      box-shadow: 0 0 0 3px var(--cynthia-warning-bg);
    }
    .creds-box-highlight {
      border-color: rgba(250, 204, 21, 0.55) !important;
      box-shadow: 0 0 0 2px var(--cynthia-warning-bg);
    }
    .field { margin-bottom: 12px; }
    .row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
    .row > .grow { flex: 1; min-width: 160px; }
    .btn {
      appearance: none;
      border: 1.5px solid var(--cynthia-border-strong);
      border-radius: 11px;
      padding: 9px 14px;
      font-size: 13px;
      font-weight: 600;
      font-family: var(--cynthia-font-body);
      cursor: pointer;
      background: var(--cynthia-surface-2);
      color: var(--cynthia-pearl);
      transition: background 120ms ease, border-color 120ms ease;
    }
    .btn:hover:not(:disabled) { background: #232C54; border-color: var(--cynthia-periwinkle); }
    .btn:focus {
      border: var(--cynthia-focus-border);
      box-shadow: var(--cynthia-focus-glow);
      outline: none;
    }
    .btn:disabled { opacity: 0.45; cursor: not-allowed; }
    .btn-primary {
      background: var(--cynthia-iris);
      border-color: var(--cynthia-iris);
      color: var(--cynthia-pearl);
    }
    .btn-primary:hover:not(:disabled) { background: var(--cynthia-iris-hover); border-color: var(--cynthia-iris-hover); }
    .btn-sm { padding: 6px 10px; font-size: 12px; border-radius: 9px; }
    .tabs {
      display: flex;
      gap: 6px;
      padding: 4px;
      background: #0E1226;
      border: 1px solid var(--cynthia-border-subtle);
      border-radius: 12px;
      margin-bottom: 14px;
    }
    .tab {
      flex: 1;
      border: 2px solid transparent;
      border-radius: 9px;
      padding: 8px 10px;
      background: transparent;
      color: var(--cynthia-text-secondary);
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    .tab.active { background: var(--cynthia-iris); color: var(--cynthia-pearl); }
    .tab:focus { border: var(--cynthia-focus-border); box-shadow: var(--cynthia-focus-glow); outline: none; }
    .duid-chips {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin-top: 6px;
    }
    .chip {
      padding: 4px 9px;
      border-radius: 999px;
      background: rgba(124, 106, 230, 0.16);
      border: 1px solid var(--cynthia-border-strong);
      color: var(--cynthia-periwinkle);
      font-size: 11px;
      font-family: var(--cynthia-font-accent);
      font-variant-numeric: tabular-nums;
    }
    .tv-list {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(310px, 1fr));
      gap: 14px;
      margin-top: 14px;
    }
    .tv-card {
      background: #0E1226;
      border: 1px solid var(--cynthia-border-subtle);
      border-radius: 16px;
      padding: 16px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .tv-title { font-family: var(--cynthia-font-heading); font-size: 15px; font-weight: 700; margin: 0; color: var(--cynthia-pearl); }
    .tv-meta { font-family: var(--cynthia-font-accent); font-variant-numeric: tabular-nums; font-size: 12px; color: var(--cynthia-text-secondary); margin: 2px 0 0; }
    .guide-box {
      padding: 10px 12px;
      border-radius: 12px;
      background: var(--cynthia-warning-bg);
      border: 1px solid rgba(250, 204, 21, 0.30);
      font-size: 12px;
      line-height: 1.5;
      color: var(--cynthia-warning-text);
    }
    .guide-box ol { margin: 6px 0 0 18px; padding: 0; }
    .toggle-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      font-size: 12px;
      color: var(--cynthia-text-secondary);
    }
    .progress-wrap {
      display: flex;
      flex-direction: column;
      gap: 6px;
      padding: 10px 12px;
      border-radius: 12px;
      background: var(--cynthia-bg-canvas);
      border: 1px solid var(--cynthia-border-subtle);
    }
    .progress-wrap.is-error {
      background: var(--cynthia-danger-bg);
      border-color: var(--cynthia-danger-border);
    }
    .progress-bar-track {
      height: 7px;
      border-radius: 999px;
      background: var(--cynthia-surface-2);
      overflow: hidden;
    }
    .progress-bar-fill {
      height: 100%;
      width: 0%;
      background: var(--cynthia-periwinkle);
      transition: width 160ms ease;
    }
    .progress-bar-fill.ok { background: var(--cynthia-online-dot); }
    .progress-bar-fill.err { background: var(--cynthia-danger-text); }
    .progress-msg { font-size: 12px; color: var(--cynthia-pearl); line-height: 1.45; }
    .progress-wrap.is-error .progress-msg { color: var(--cynthia-danger-text); }
    .notice {
      padding: 10px 12px;
      border-radius: 11px;
      font-size: 12px;
      line-height: 1.45;
      display: none;
    }
    .notice.show { display: block; }
    .notice.ok { background: var(--cynthia-online-bg); border: 1px solid rgba(34, 197, 94, 0.34); color: var(--cynthia-online-text); }
    .notice.err { background: var(--cynthia-danger-bg); border: 1px solid var(--cynthia-danger-border); color: var(--cynthia-danger-text); }
    .notice.warn { background: var(--cynthia-warning-bg); border: 1px solid rgba(250, 204, 21, 0.34); color: var(--cynthia-warning-text); }
    .muted { color: var(--cynthia-text-muted); font-size: 12px; }
    .hidden { display: none !important; }
    code { font-family: var(--cynthia-font-accent); font-variant-numeric: tabular-nums; font-size: 11.5px; color: var(--cynthia-periwinkle); background: rgba(169, 184, 255, 0.10); padding: 1px 6px; border-radius: 5px; }
  </style>
</head>
<body>
  <main class="shell">
    <header class="topbar">
      <div class="brand">
        <div class="brand-mark" aria-hidden="true">
          <svg class="cynthia-emblem" viewBox="0 0 32 32" width="28" height="28" fill="none" aria-hidden="true">
            <defs>
              <linearGradient id="cynthia-crescent-grad-admin" x1="4" y1="4" x2="26" y2="28" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stop-color="#EEF1FA" />
                <stop offset="45%" stop-color="#A9B8FF" />
                <stop offset="100%" stop-color="#7C6AE6" />
              </linearGradient>
            </defs>
            <path d="M25.5 9.2A12.2 12.2 0 1 1 9.4 5.6" stroke="#7C6AE6" stroke-width="1.5" stroke-linecap="round" opacity="0.65" />
            <path d="M20.8 25.4A10.2 10.2 0 1 1 20.8 6.6A8.1 8.1 0 1 0 20.8 25.4Z" fill="url(#cynthia-crescent-grad-admin)" />
            <path d="M15.2 11.7C15.2 11.0 16.0 10.6 16.6 11.0L23.4 15.3C24.0 15.6 24.0 16.4 23.4 16.7L16.6 21.0C16.0 21.4 15.2 21.0 15.2 20.3V11.7Z" fill="#EEF1FA" />
          </svg>
        </div>
        <div>
          <h1><span class="cynthia-wordmark">CYNTHIA</span><span class="brand-subtitle-tag">Cynthia Bridge &mdash; TV Deployer</span></h1>
          <p>${safeHost} &middot; Local Admin Console (:${port})</p>
        </div>
      </div>
      <div class="loopback-pill">
        <span class="dot"></span>
        <span>Loopback Only (127.0.0.1) &middot; CSRF Protected</span>
      </div>
    </header>

    <div class="grid">
      <!-- 1. Host & Bridge Status Card -->
      <section class="card card-half" aria-labelledby="status-heading">
        <div class="card-head">
          <div>
            <h2 id="status-heading">Host &amp; Bridge Status</h2>
            <p class="card-sub">Live Vibepollo health, PC LAN IP, and unsigned .wgt readiness</p>
          </div>
          <button id="refresh-status-btn" class="btn btn-sm" type="button">Refresh</button>
        </div>

        <div class="stat-list">
          <div class="stat-row">
            <span class="stat-label">Vibepollo Host (:47990)</span>
            <span id="vibepollo-pill" class="pill"><span class="dot"></span>Checking&hellip;</span>
          </div>
          <div class="stat-row">
            <span class="stat-label">CynthiaTizen.wgt Payload</span>
            <div class="row" style="gap: 8px;">
              <span id="wgt-pill" class="pill"><span class="dot"></span>Checking&hellip;</span>
              <button id="check-wgt-update-btn" class="btn btn-sm" type="button">Check Update</button>
              <button id="apply-wgt-update-btn" class="btn btn-primary btn-sm hidden" type="button">Download &amp; Verify</button>
            </div>
          </div>
          <div id="wgt-update-notice" class="notice"></div>
          <div class="stat-row">
            <span class="stat-label">CynthiaWebOS.ipk Payload</span>
            <span id="ipk-pill" class="pill"><span class="dot"></span>Checking&hellip;</span>
          </div>
          <div class="stat-row">
            <span class="stat-label">Samsung Certificates</span>
            <span id="cert-pill" class="pill"><span class="dot"></span>Checking&hellip;</span>
          </div>
          <div class="stat-row">
            <span class="stat-label">Host Auto-Pair Token</span>
            <span id="token-pill" class="pill"><span class="dot"></span>Checking&hellip;</span>
          </div>
        </div>

        <div class="field" style="margin-top: 14px;">
          <label for="lan-ip-select">PC LAN IPv4 Address (for TV Developer Mode &amp; Auto-Pair)</label>
          <select id="lan-ip-select"></select>
        </div>

        <div id="autopair-creds-box" class="hidden" style="margin-top: 10px; padding: 12px; border-radius: 12px; background: #0E1226; border: 1px solid var(--cynthia-border-subtle);">
          <div class="muted" style="margin-bottom: 8px;">No pre-saved <code>bridge-token.json</code> found. Enter Vibepollo local admin credentials (used in-memory only, never saved) or a scoped API token for Auto-Pair:</div>
          <div class="row">
            <div class="grow"><input id="vp-user" type="text" placeholder="Vibepollo Username" autocomplete="username" /></div>
            <div class="grow"><input id="vp-pass" type="password" placeholder="Vibepollo Password" autocomplete="current-password" /></div>
          </div>
          <div style="margin-top: 8px;">
            <input id="vp-token" type="password" placeholder="Or paste a scoped Vibepollo Bearer API token" autocomplete="off" />
          </div>
        </div>
      </section>

      <!-- 2. Samsung Certificate Wizard Card -->
      <section class="card card-half" aria-labelledby="cert-heading">
        <div class="card-head">
          <div>
            <h2 id="cert-heading">Samsung Certificate Wizard</h2>
            <p class="card-sub">Author cert stays permanent for in-place TV upgrades; Distributor tracks TV DUIDs</p>
          </div>
        </div>

        <div id="cert-summary-box" class="stat-row" style="margin-bottom: 12px;">
          <div>
            <div style="font-weight: 600;" id="cert-summary-title">Not configured</div>
            <div class="muted" id="cert-summary-sub">Sign in with Samsung Account or import existing Tizen Studio certs</div>
            <div id="duid-chips" class="duid-chips"></div>
          </div>
        </div>

        <div class="tabs" role="tablist">
          <button type="button" class="tab active" data-cert-tab="oauth">Samsung OAuth</button>
          <button type="button" class="tab" data-cert-tab="import">Import .p12 / PEM</button>
        </div>

        <!-- OAuth Tab -->
        <div id="cert-tab-oauth">
          <div class="row" style="margin-bottom: 10px;">
            <button id="open-oauth-btn" class="btn btn-sm" type="button">1. Open Samsung Sign-In</button>
            <span class="muted">Sign in, then paste the access token &amp; user ID below.</span>
          </div>
          <div class="row">
            <div class="grow field">
              <label for="oauth-token">Samsung OAuth Access Token</label>
              <input id="oauth-token" type="password" placeholder="Paste access_token" autocomplete="off" />
            </div>
            <div class="grow field">
              <label for="oauth-userid">Samsung User ID</label>
              <input id="oauth-userid" type="text" placeholder="user_id" autocomplete="off" />
            </div>
          </div>
          <div class="field">
            <label for="oauth-duids">Samsung TV DUIDs (comma-separated, merged with existing)</label>
            <input id="oauth-duids" type="text" placeholder="e.g. ABCD123456789" autocomplete="off" />
          </div>
          <button id="oauth-issue-btn" class="btn btn-primary" type="button">Issue / Update Distributor Cert</button>
        </div>

        <!-- Import Tab -->
        <div id="cert-tab-import" class="hidden">
          <div class="field">
            <label for="import-mode">Import Format</label>
            <select id="import-mode">
              <option value="p12">Tizen Studio PKCS#12 (.p12 files)</option>
              <option value="pem">PEM Private Key &amp; Certificate Text</option>
            </select>
          </div>

          <div id="import-p12-fields">
            <div class="row">
              <div class="grow field">
                <label for="author-p12-file">Author .p12 (optional if already set)</label>
                <input id="author-p12-file" type="file" accept=".p12,.pfx" />
              </div>
              <div class="grow field">
                <label for="author-p12-pass">Author Password</label>
                <input id="author-p12-pass" type="password" autocomplete="off" />
              </div>
            </div>
            <div class="row">
              <div class="grow field">
                <label for="dist-p12-file">Distributor .p12</label>
                <input id="dist-p12-file" type="file" accept=".p12,.pfx" />
              </div>
              <div class="grow field">
                <label for="dist-p12-pass">Distributor Password</label>
                <input id="dist-p12-pass" type="password" autocomplete="off" />
              </div>
            </div>
          </div>

          <div id="import-pem-fields" class="hidden">
            <div class="field">
              <label for="author-key-pem">Author Private Key PEM (optional if already set)</label>
              <textarea id="author-key-pem" placeholder="-----BEGIN PRIVATE KEY-----"></textarea>
            </div>
            <div class="field">
              <label for="author-cert-pem">Author Certificate PEM</label>
              <textarea id="author-cert-pem" placeholder="-----BEGIN CERTIFICATE-----"></textarea>
            </div>
            <div class="field">
              <label for="dist-key-pem">Distributor Private Key PEM</label>
              <textarea id="dist-key-pem" placeholder="-----BEGIN PRIVATE KEY-----"></textarea>
            </div>
            <div class="field">
              <label for="dist-cert-pem">Distributor Certificate PEM</label>
              <textarea id="dist-cert-pem" placeholder="-----BEGIN CERTIFICATE-----"></textarea>
            </div>
          </div>

          <div class="field">
            <label for="import-duids">Known TV DUIDs (optional, comma-separated)</label>
            <input id="import-duids" type="text" placeholder="Auto-read from cert SAN if present" />
          </div>
          <button id="import-certs-btn" class="btn btn-primary" type="button">Import Certificates</button>
        </div>

        <div id="cert-notice" class="notice" style="margin-top: 12px;"></div>
      </section>

      <!-- 3. Discovered Samsung TVs Card -->
      <section class="card" aria-labelledby="tvs-heading">
        <div class="card-head">
          <div>
            <h2 id="tvs-heading">Samsung TVs on Your Network</h2>
            <p class="card-sub">Scan LAN or add a TV by IPv4 to sign, auto-pair, and install Cynthia in one click</p>
          </div>
          <div class="row">
            <button id="scan-tvs-btn" class="btn btn-primary" type="button">Scan LAN</button>
          </div>
        </div>

        <div class="row">
          <div class="grow">
            <input id="manual-tv-ip" type="text" placeholder="Add Samsung TV manually by IP (e.g. 10.0.0.55)" />
          </div>
          <button id="probe-tv-btn" class="btn" type="button">Add TV by IP</button>
        </div>

        <div id="tv-notice" class="notice" style="margin-top: 12px;"></div>
        <div id="tv-list" class="tv-list"></div>
      </section>

      <!-- 4. LG webOS TVs & Smart Monitors Card -->
      <section class="card" aria-labelledby="webos-tvs-heading">
        <div class="card-head">
          <div>
            <h2 id="webos-tvs-heading">LG webOS TVs &amp; Smart Monitors</h2>
            <p class="card-sub">Scan LAN or add an LG webOS 6&ndash;26 TV / Smart Monitor by IP to Auto-Pair Developer Mode and deploy <code>.ipk</code> in one click</p>
          </div>
          <div class="row">
            <button id="scan-webos-btn" class="btn btn-primary" type="button">Scan LAN (LG webOS)</button>
          </div>
        </div>

        <div class="row">
          <div class="grow">
            <input id="manual-webos-ip" type="text" placeholder="Add LG webOS TV manually by IP (e.g. 10.0.0.72)" />
          </div>
          <button id="probe-webos-btn" class="btn" type="button">Add LG TV by IP</button>
        </div>

        <div id="webos-notice" class="notice" style="margin-top: 12px;"></div>
        <div id="webos-list" class="tv-list"></div>
      </section>
    </div>
  </main>

  <script>
    (function () {
      var CSRF = ${csrfJson};
      var state = {
        status: null,
        tvs: [],
        webosTvs: [],
        selectedLanIp: "",
      };

      var els = {
        vibepolloPill: document.getElementById("vibepollo-pill"),
        wgtPill: document.getElementById("wgt-pill"),
        ipkPill: document.getElementById("ipk-pill"),
        checkWgtBtn: document.getElementById("check-wgt-update-btn"),
        applyWgtBtn: document.getElementById("apply-wgt-update-btn"),
        wgtUpdateNotice: document.getElementById("wgt-update-notice"),
        certPill: document.getElementById("cert-pill"),
        tokenPill: document.getElementById("token-pill"),
        lanIpSelect: document.getElementById("lan-ip-select"),
        autoPairCredsBox: document.getElementById("autopair-creds-box"),
        vpUser: document.getElementById("vp-user"),
        vpPass: document.getElementById("vp-pass"),
        vpToken: document.getElementById("vp-token"),
        certSummaryTitle: document.getElementById("cert-summary-title"),
        certSummarySub: document.getElementById("cert-summary-sub"),
        duidChips: document.getElementById("duid-chips"),
        certNotice: document.getElementById("cert-notice"),
        tvNotice: document.getElementById("tv-notice"),
        tvList: document.getElementById("tv-list"),
        scanBtn: document.getElementById("scan-tvs-btn"),
        probeBtn: document.getElementById("probe-tv-btn"),
        manualIp: document.getElementById("manual-tv-ip"),
        webosNotice: document.getElementById("webos-notice"),
        webosList: document.getElementById("webos-list"),
        scanWebOsBtn: document.getElementById("scan-webos-btn"),
        probeWebOsBtn: document.getElementById("probe-webos-btn"),
        manualWebOsIp: document.getElementById("manual-webos-ip"),
        oauthDuids: document.getElementById("oauth-duids"),
      };

      function adminHeaders(extra) {
        var h = Object.assign({ "Accept": "application/json", "X-Cynthia-CSRF": CSRF }, extra || {});
        return h;
      }

      function showNotice(el, kind, msg) {
        if (!msg) { el.className = "notice"; el.textContent = ""; return; }
        el.className = "notice show " + kind;
        el.textContent = msg;
      }

      function setPill(el, kind, text) {
        el.className = "pill " + kind;
        el.innerHTML = '<span class="dot"></span><span></span>';
        el.querySelector("span:last-child").textContent = text;
      }

      function escapeHtmlStr(s) {
        return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
      }

      function parseDuids(raw) {
        return String(raw || "").split(/[\\s,;]+/).map(function (s) { return s.trim(); }).filter(Boolean);
      }

      function renderStatus(data) {
        state.status = data;
        if (data.vibepollo && data.vibepollo.reachable) {
          setPill(els.vibepolloPill, "ok", "Online (:" + data.vibepollo.port + ")");
        } else {
          setPill(els.vibepolloPill, "err", "Unreachable (" + ((data.vibepollo && data.vibepollo.reason) || "offline") + ")");
        }

        if (data.wgt && data.wgt.available) {
          var kb = Math.round((data.wgt.byteLength || 0) / 1024);
          setPill(els.wgtPill, "ok", "v" + data.wgt.version + " (" + kb + " KB)");
        } else {
          setPill(els.wgtPill, "err", "Missing CynthiaTizen.wgt");
        }

        if (els.ipkPill) {
          if (data.ipk && data.ipk.available) {
            var ipkKb = Math.round((data.ipk.byteLength || 0) / 1024);
            setPill(els.ipkPill, "ok", "v" + data.ipk.version + " (" + ipkKb + " KB)");
          } else {
            setPill(els.ipkPill, "warn", "Not Built (pnpm build:ipk)");
          }
        }

        var c = data.certificates || {};
        var duids = Array.isArray(c.knownDuids) ? c.knownDuids : [];
        if (c.ready) {
          setPill(els.certPill, "ok", "Ready (" + duids.length + " DUID" + (duids.length === 1 ? "" : "s") + ")");
          els.certSummaryTitle.textContent = "Author & Distributor Ready";
          els.certSummarySub.textContent = (c.distributor && c.distributor.validTo)
            ? "Distributor valid until " + c.distributor.validTo
            : "Certificates cached in secure store";
        } else if (c.hasAuthor) {
          setPill(els.certPill, "warn", "Distributor Needed");
          els.certSummaryTitle.textContent = "Author Ready — Distributor Required";
          els.certSummarySub.textContent = "Issue or import a Distributor cert for your TV DUIDs";
        } else {
          setPill(els.certPill, "warn", "Setup Needed");
          els.certSummaryTitle.textContent = "No Certificates Configured";
          els.certSummarySub.textContent = "Complete Samsung OAuth or import existing Tizen .p12 / PEM files";
        }

        els.duidChips.innerHTML = "";
        duids.forEach(function (d) {
          var span = document.createElement("span");
          span.className = "chip";
          span.textContent = d;
          els.duidChips.appendChild(span);
        });

        if (data.hasSavedHostToken) {
          setPill(els.tokenPill, "ok", "Saved Token Ready");
          els.autoPairCredsBox.classList.add("hidden");
        } else {
          setPill(els.tokenPill, "warn", "Credentials Needed for Auto-Pair");
          els.autoPairCredsBox.classList.remove("hidden");
        }

        var ips = Array.isArray(data.hostLanIps) ? data.hostLanIps : [];
        var prev = els.lanIpSelect.value || state.selectedLanIp;
        els.lanIpSelect.innerHTML = "";
        if (ips.length === 0) {
          var opt = document.createElement("option");
          opt.value = "127.0.0.1";
          opt.textContent = "127.0.0.1 (no RFC1918 LAN IP detected)";
          els.lanIpSelect.appendChild(opt);
        } else {
          ips.forEach(function (item) {
            var opt = document.createElement("option");
            opt.value = item.address;
            opt.textContent = item.address + (item.name ? " (" + item.name + ")" : "");
            els.lanIpSelect.appendChild(opt);
          });
        }
        if (prev && Array.prototype.some.call(els.lanIpSelect.options, function (o) { return o.value === prev; })) {
          els.lanIpSelect.value = prev;
        }
        state.selectedLanIp = els.lanIpSelect.value || "127.0.0.1";
        renderTvs();
        renderWebOsTvs();
      }

      function refreshStatus() {
        return fetch(${JSON.stringify(ADMIN_STATUS_PATH)}, { headers: adminHeaders() })
          .then(function (r) { return r.json(); })
          .then(function (data) { if (data && data.ok) renderStatus(data); })
          .catch(function () {});
      }

      function upsertTvInList(tv) {
        var idx = state.tvs.findIndex(function (t) { return t.ip === tv.ip; });
        if (idx >= 0) state.tvs[idx] = tv;
        else state.tvs.push(tv);
        renderTvs();
      }

      function renderTvs() {
        els.tvList.innerHTML = "";
        if (state.tvs.length === 0) {
          els.tvList.innerHTML = '<div class="muted">Click <strong>Scan LAN</strong> to discover Samsung TVs, or enter a TV IP above.</div>';
          return;
        }
        var pcIp = state.selectedLanIp || "<PC_LAN_IP>";
        state.tvs.forEach(function (tv) {
          var card = document.createElement("div");
          card.className = "tv-card";
          var ready = Boolean(tv.sdbPortOpen && !tv.diagnostic);
          var badgeHtml = ready
            ? '<span class="pill ok"><span class="dot"></span>Developer Mode Ready</span>'
            : '<span class="pill warn"><span class="dot"></span>Action Needed</span>';

          var guideHtml = "";
          if (!ready) {
            guideHtml =
              '<div class="guide-box"><strong>' + escapeHtmlStr(tv.diagnostic || "Developer Mode setup needed") + '</strong>' +
              '<ol>' +
              '<li>Open <strong>Apps</strong> on your TV and press <code>1 2 3 4 5</code> on your remote</li>' +
              '<li>Turn <strong>Developer Mode ON</strong> and set Host PC IP to <code>' + escapeHtmlStr(pcIp) + '</code></li>' +
              '<li><strong>Hold the TV Power button for 5s</strong> (or unplug 10s) to cold-reboot</li>' +
              '</ol></div>';
          }

          var safeId = tv.ip.replace(/[^0-9a-zA-Z]/g, "_");
          card.innerHTML =
            '<div class="row" style="justify-content:space-between;align-items:flex-start;">' +
              '<div>' +
                '<p class="tv-title">' + escapeHtmlStr(tv.friendlyName || tv.modelName) + '</p>' +
                '<p class="tv-meta">' + escapeHtmlStr(tv.modelName) + ' &middot; ' + escapeHtmlStr(tv.ip) + (tv.tizenVersion ? ' &middot; ' + escapeHtmlStr(tv.tizenVersion) : '') + '</p>' +
              '</div>' +
              badgeHtml +
            '</div>' +
            guideHtml +
            '<label class="toggle-row">' +
              '<span>Auto-Pair this PC (<code>http://' + escapeHtmlStr(pcIp) + ':${port}</code>)</span>' +
              '<input type="checkbox" id="autopair-' + safeId + '" checked />' +
            '</label>' +
            '<div class="row">' +
              '<button type="button" class="btn btn-primary grow" id="deploy-btn-' + safeId + '"' + (tv.sdbPortOpen ? '' : ' disabled') + '>Install / Update Cynthia</button>' +
            '</div>' +
            '<div id="prog-' + safeId + '" class="progress-wrap hidden">' +
              '<div id="prog-track-' + safeId + '" class="progress-bar-track"><div id="prog-bar-' + safeId + '" class="progress-bar-fill"></div></div>' +
              '<div id="prog-msg-' + safeId + '" class="progress-msg" role="alert">Starting&hellip;</div>' +
              '<button type="button" id="duid-fix-' + safeId + '" class="btn btn-sm hidden">Add TV DUID to Distributor Cert</button>' +
            '</div>';

          els.tvList.appendChild(card);

          var deployBtn = document.getElementById("deploy-btn-" + safeId);
          deployBtn.addEventListener("click", function () {
            startDeploy(tv, safeId);
          });
        });
      }

      function clearAutoPairCredentialHighlight() {
        if (els.autoPairCredsBox) els.autoPairCredsBox.classList.remove("creds-box-highlight");
        if (els.vpUser) els.vpUser.classList.remove("field-highlight");
        if (els.vpPass) els.vpPass.classList.remove("field-highlight");
        if (els.vpToken) els.vpToken.classList.remove("field-highlight");
      }

      function highlightAutoPairCredentials(targetInput) {
        if (els.autoPairCredsBox) {
          els.autoPairCredsBox.classList.remove("hidden");
          els.autoPairCredsBox.classList.add("creds-box-highlight");
        }
        var focusEl = targetInput || els.vpUser;
        if (focusEl) {
          focusEl.classList.add("field-highlight");
          if (typeof focusEl.scrollIntoView === "function") {
            focusEl.scrollIntoView({ behavior: "smooth", block: "center" });
          }
          if (typeof focusEl.focus === "function") {
            focusEl.focus();
          }
        }
      }

      function isAutoPairCredentialError(errCode, msg) {
        if (errCode === "AUTO_PAIR_CREDENTIALS_REQUIRED") return true;
        return /auto-pair|bridge-token\\.json|vibepollo admin credentials|scoped api token/i.test(String(msg || ""));
      }

      function showDeployCardError(progBox, progTrack, progBar, progMsg, deployBtn, msg, errCode) {
        progBox.classList.remove("hidden");
        progBox.classList.add("is-error");
        if (progTrack) progTrack.classList.add("hidden");
        progBar.className = "progress-bar-fill err";
        progBar.style.width = "0%";
        progMsg.textContent = msg || "Deploy failed";
        deployBtn.disabled = false;
        if (isAutoPairCredentialError(errCode, msg)) {
          highlightAutoPairCredentials(els.vpUser);
        }
      }

      function startDeploy(tv, safeId) {
        var autoPairEl = document.getElementById("autopair-" + safeId);
        var deployBtn = document.getElementById("deploy-btn-" + safeId);
        var progBox = document.getElementById("prog-" + safeId);
        var progTrack = document.getElementById("prog-track-" + safeId);
        var progBar = document.getElementById("prog-bar-" + safeId);
        var progMsg = document.getElementById("prog-msg-" + safeId);
        var duidFixBtn = document.getElementById("duid-fix-" + safeId);

        var body = {
          tvIp: tv.ip,
          lanIp: els.lanIpSelect.value || state.selectedLanIp,
          autoPair: Boolean(autoPairEl && autoPairEl.checked),
        };
        var needsHostCreds = Boolean(body.autoPair && state.status && !state.status.hasSavedHostToken);
        var pastedToken = els.vpToken ? els.vpToken.value.trim() : "";
        var enteredUser = els.vpUser ? els.vpUser.value.trim() : "";
        var enteredPass = els.vpPass ? els.vpPass.value : "";

        if (body.autoPair && !(state.status && state.status.hasSavedHostToken)) {
          if (pastedToken) {
            body.authMode = "token";
            body.apiToken = pastedToken;
          } else if (enteredUser && enteredPass) {
            body.authMode = "credentials";
            body.username = enteredUser;
            body.password = enteredPass;
          } else if (needsHostCreds) {
            duidFixBtn.classList.add("hidden");
            var missingMsg = enteredUser && !enteredPass
              ? "Auto-Pair requires your Vibepollo Password (or a pasted Bearer API token) — enter it under Host & Bridge Status or uncheck Auto-Pair."
              : "Auto-Pair requires a saved host token (bridge-token.json), Vibepollo admin credentials, or a scoped API token. Enter your Vibepollo credentials under Host & Bridge Status or uncheck Auto-Pair.";
            showDeployCardError(
              progBox,
              progTrack,
              progBar,
              progMsg,
              deployBtn,
              missingMsg,
              "AUTO_PAIR_CREDENTIALS_REQUIRED"
            );
            if (enteredUser && !enteredPass) {
              clearAutoPairCredentialHighlight();
              highlightAutoPairCredentials(els.vpPass);
            }
            return;
          }
        }

        clearAutoPairCredentialHighlight();
        deployBtn.disabled = true;
        progBox.classList.remove("hidden");
        progBox.classList.remove("is-error");
        if (progTrack) progTrack.classList.remove("hidden");
        duidFixBtn.classList.add("hidden");
        progBar.className = "progress-bar-fill";
        progBar.style.width = "5%";
        progMsg.textContent = "Starting deploy to " + tv.ip + "…";

        fetch(${JSON.stringify(ADMIN_DEPLOY_PATH)}, {
          method: "POST",
          headers: adminHeaders({ "Content-Type": "application/json", "Accept": "text/event-stream" }),
          body: JSON.stringify(body),
        })
          .then(function (res) {
            var contentType = (res.headers && typeof res.headers.get === "function" && res.headers.get("content-type")) || "";
            var isEventStream = contentType.toLowerCase().indexOf("text/event-stream") !== -1;

            if (!res.ok || !isEventStream) {
              return res.text().then(function (rawText) {
                var payload = null;
                try {
                  payload = rawText ? JSON.parse(rawText) : null;
                } catch (_parseErr) {}

                if (res.ok && payload && payload.ok === true) {
                  progBar.className = "progress-bar-fill ok";
                  progBar.style.width = "100%";
                  progMsg.textContent = payload.message || "Deploy completed.";
                  deployBtn.disabled = false;
                  refreshStatus();
                  return;
                }

                var errMsg = payload
                  ? (payload.error || "Deploy failed")
                  : ((rawText && rawText.trim()) || "Deploy failed");
                var err = new Error(errMsg);
                if (payload && payload.errorCode) err.errorCode = payload.errorCode;
                throw err;
              });
            }

            var sawTerminalEvent = false;
            function processSseBlock(blk) {
              var lines = blk.split("\\n");
              var dataLine = lines.find(function (l) { return l.indexOf("data:") === 0; });
              if (!dataLine) return;
              try {
                var ev = JSON.parse(dataLine.slice(5).trim());
                if (ev && (ev.phase === "complete" || ev.phase === "error")) {
                  sawTerminalEvent = true;
                }
                handleDeployEvent(ev, progBox, progTrack, progBar, progMsg, duidFixBtn, deployBtn);
              } catch (_e) {}
            }

            if (!res.body || !res.body.getReader) {
              return res.text().then(function (fullText) {
                fullText.split("\\n\\n").forEach(processSseBlock);
                if (!sawTerminalEvent) {
                  throw new Error("Deploy failed");
                }
              });
            }

            var reader = res.body.getReader();
            var decoder = new TextDecoder();
            var buf = "";

            function pump() {
              return reader.read().then(function (chunk) {
                if (chunk.done) {
                  if (buf.trim()) {
                    buf.split("\\n\\n").forEach(processSseBlock);
                  }
                  if (!sawTerminalEvent) {
                    throw new Error("Deploy stream ended unexpectedly before completion.");
                  }
                  return;
                }
                buf += decoder.decode(chunk.value, { stream: true });
                var blocks = buf.split("\\n\\n");
                buf = blocks.pop() || "";
                blocks.forEach(processSseBlock);
                return pump();
              });
            }
            return pump();
          })
          .catch(function (err) {
            var errMsg = (err && err.message) ? String(err.message) : "Deploy failed";
            var errCode = err && err.errorCode ? String(err.errorCode) : "";
            showDeployCardError(progBox, progTrack, progBar, progMsg, deployBtn, errMsg, errCode);
          });
      }

      function handleDeployEvent(ev, progBox, progTrack, progBar, progMsg, duidFixBtn, deployBtn) {
        if (!ev) return;
        progMsg.textContent = ev.message || ev.phase;
        if (typeof ev.percent === "number") {
          progBar.style.width = Math.max(5, Math.min(100, ev.percent)) + "%";
        }
        if (ev.phase === "complete") {
          progBox.classList.remove("is-error");
          if (progTrack) progTrack.classList.remove("hidden");
          progBar.className = "progress-bar-fill ok";
          progBar.style.width = "100%";
          deployBtn.disabled = false;
          refreshStatus();
        } else if (ev.phase === "error") {
          showDeployCardError(
            progBox,
            progTrack,
            progBar,
            progMsg,
            deployBtn,
            ev.message || "Deploy failed",
            ev.errorCode || ""
          );
          if (ev.errorCode === "NEEDS_DISTRIBUTOR_DUID_UPDATE" && ev.duid) {
            duidFixBtn.classList.remove("hidden");
            duidFixBtn.textContent = "Add DUID " + ev.duid + " to Distributor Cert";
            duidFixBtn.onclick = function () {
              var existing = parseDuids(els.oauthDuids.value);
              if (existing.indexOf(ev.duid) === -1) existing.push(ev.duid);
              els.oauthDuids.value = existing.join(", ");
              showNotice(els.certNotice, "warn", "Added TV DUID " + ev.duid + " below. Sign in with Samsung OAuth (or import an updated Distributor cert) — your Author cert will stay untouched.");
              els.oauthDuids.focus();
            };
          }
        }
      }

      // Wire Cert Tabs
      var tabBtns = document.querySelectorAll("[data-cert-tab]");
      for (var i = 0; i < tabBtns.length; i += 1) {
        (function (btn) {
          btn.addEventListener("click", function () {
            var which = btn.getAttribute("data-cert-tab");
            for (var j = 0; j < tabBtns.length; j += 1) {
              tabBtns[j].classList.toggle("active", tabBtns[j] === btn);
            }
            document.getElementById("cert-tab-oauth").classList.toggle("hidden", which !== "oauth");
            document.getElementById("cert-tab-import").classList.toggle("hidden", which !== "import");
          });
        })(tabBtns[i]);
      }

      document.getElementById("import-mode").addEventListener("change", function (e) {
        var isPem = e.target.value === "pem";
        document.getElementById("import-p12-fields").classList.toggle("hidden", isPem);
        document.getElementById("import-pem-fields").classList.toggle("hidden", !isPem);
      });

      document.getElementById("open-oauth-btn").addEventListener("click", function () {
        fetch(${JSON.stringify(ADMIN_CERTS_OAUTH_URL_PATH)}, { headers: adminHeaders() })
          .then(function (r) { return r.json(); })
          .then(function (d) {
            if (d && d.url) window.open(d.url, "_blank", "noopener,noreferrer");
          });
      });

      document.getElementById("oauth-issue-btn").addEventListener("click", function () {
        var accessToken = document.getElementById("oauth-token").value.trim();
        var userId = document.getElementById("oauth-userid").value.trim();
        var duids = parseDuids(els.oauthDuids.value);
        showNotice(els.certNotice, "warn", "Issuing certificates with Samsung VD API…");
        fetch(${JSON.stringify(ADMIN_CERTS_OAUTH_ISSUE_PATH)}, {
          method: "POST",
          headers: adminHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({ accessToken: accessToken, userId: userId, duids: duids }),
        })
          .then(function (r) { return r.json(); })
          .then(function (d) {
            if (d && d.ok) {
              document.getElementById("oauth-token").value = "";
              showNotice(els.certNotice, "ok", "Samsung certificates updated successfully.");
              refreshStatus();
            } else {
              showNotice(els.certNotice, "err", (d && d.error) || "Certificate issuance failed.");
            }
          })
          .catch(function (err) {
            showNotice(els.certNotice, "err", String((err && err.message) || err));
          });
      });

      function readFileAsBase64(inputEl) {
        return new Promise(function (resolve, reject) {
          var f = inputEl && inputEl.files && inputEl.files[0];
          if (!f) { resolve(""); return; }
          var reader = new FileReader();
          reader.onload = function () {
            var res = String(reader.result || "");
            var idx = res.indexOf(",");
            resolve(idx >= 0 ? res.slice(idx + 1) : res);
          };
          reader.onerror = reject;
          reader.readAsDataURL(f);
        });
      }

      document.getElementById("import-certs-btn").addEventListener("click", function () {
        var mode = document.getElementById("import-mode").value;
        var knownDuids = parseDuids(document.getElementById("import-duids").value);
        showNotice(els.certNotice, "warn", "Importing certificates…");

        var buildPayload = mode === "pem"
          ? Promise.resolve({
              mode: "pem",
              authorKeyPem: document.getElementById("author-key-pem").value,
              authorCertPem: document.getElementById("author-cert-pem").value,
              distributorKeyPem: document.getElementById("dist-key-pem").value,
              distributorCertPem: document.getElementById("dist-cert-pem").value,
              knownDuids: knownDuids,
            })
          : Promise.all([
              readFileAsBase64(document.getElementById("author-p12-file")),
              readFileAsBase64(document.getElementById("dist-p12-file")),
            ]).then(function (files) {
              return {
                mode: "p12",
                authorP12Base64: files[0],
                authorPassword: document.getElementById("author-p12-pass").value,
                distributorP12Base64: files[1],
                distributorPassword: document.getElementById("dist-p12-pass").value,
                knownDuids: knownDuids,
              };
            });

        buildPayload
          .then(function (payload) {
            return fetch(${JSON.stringify(ADMIN_CERTS_IMPORT_PATH)}, {
              method: "POST",
              headers: adminHeaders({ "Content-Type": "application/json" }),
              body: JSON.stringify(payload),
            });
          })
          .then(function (r) { return r.json(); })
          .then(function (d) {
            if (d && d.ok) {
              document.getElementById("author-p12-pass").value = "";
              document.getElementById("dist-p12-pass").value = "";
              showNotice(els.certNotice, "ok", "Certificates imported and saved securely.");
              refreshStatus();
            } else {
              showNotice(els.certNotice, "err", (d && d.error) || "Certificate import failed.");
            }
          })
          .catch(function (err) {
            showNotice(els.certNotice, "err", String((err && err.message) || err));
          });
      });

      els.lanIpSelect.addEventListener("change", function () {
        state.selectedLanIp = els.lanIpSelect.value;
        renderTvs();
        renderWebOsTvs();
      });

      document.getElementById("refresh-status-btn").addEventListener("click", refreshStatus);

      if (els.checkWgtBtn) {
        els.checkWgtBtn.addEventListener("click", function () {
          els.checkWgtBtn.disabled = true;
          els.applyWgtBtn.classList.add("hidden");
          showNotice(els.wgtUpdateNotice, "warn", "Checking GitHub Releases for newer CynthiaTizen.wgt…");
          fetch(${JSON.stringify(ADMIN_WGT_CHECK_UPDATE_PATH)}, {
            method: "POST",
            headers: adminHeaders({ "Content-Type": "application/json" }),
            body: JSON.stringify({}),
          })
            .then(function (r) { return r.json(); })
            .then(function (d) {
              if (!d || !d.ok) {
                showNotice(els.wgtUpdateNotice, "err", (d && d.error) || "Update check failed.");
                return;
              }
              if (d.updateAvailable) {
                showNotice(els.wgtUpdateNotice, "ok", "Update available: v" + d.latestVersion + " (current: " + (d.currentVersion ? "v" + d.currentVersion : "none") + ").");
                els.applyWgtBtn.classList.remove("hidden");
              } else {
                showNotice(els.wgtUpdateNotice, "ok", "CynthiaTizen.wgt is up to date (latest: v" + d.latestVersion + ").");
              }
            })
            .catch(function (err) {
              showNotice(els.wgtUpdateNotice, "err", String((err && err.message) || err));
            })
            .finally(function () {
              els.checkWgtBtn.disabled = false;
            });
        });
      }

      if (els.applyWgtBtn) {
        els.applyWgtBtn.addEventListener("click", function () {
          els.applyWgtBtn.disabled = true;
          showNotice(els.wgtUpdateNotice, "warn", "Downloading CynthiaTizen.wgt & verifying SHA-256 checksum…");
          fetch(${JSON.stringify(ADMIN_WGT_APPLY_UPDATE_PATH)}, {
            method: "POST",
            headers: adminHeaders({ "Content-Type": "application/json" }),
            body: JSON.stringify({}),
          })
            .then(function (r) { return r.json(); })
            .then(function (d) {
              if (d && d.ok) {
                showNotice(els.wgtUpdateNotice, "ok", "Updated CynthiaTizen.wgt to v" + d.version + " (SHA-256 verified: " + String(d.sha256 || "").slice(0, 12) + "…).");
                els.applyWgtBtn.classList.add("hidden");
                refreshStatus();
              } else {
                showNotice(els.wgtUpdateNotice, "err", (d && d.error) || "Verified download failed.");
              }
            })
            .catch(function (err) {
              showNotice(els.wgtUpdateNotice, "err", String((err && err.message) || err));
            })
            .finally(function () {
              els.applyWgtBtn.disabled = false;
            });
        });
      }

      els.scanBtn.addEventListener("click", function () {
        els.scanBtn.disabled = true;
        els.scanBtn.textContent = "Scanning LAN…";
        showNotice(els.tvNotice, "warn", "Scanning local subnet for Samsung TVs (:8001 & :26101)…");
        fetch(${JSON.stringify(ADMIN_TVS_SCAN_PATH)}, {
          method: "POST",
          headers: adminHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({}),
        })
          .then(function (r) { return r.json(); })
          .then(function (d) {
            if (d && d.ok) {
              state.tvs = Array.isArray(d.tvs) ? d.tvs : [];
              renderTvs();
              showNotice(els.tvNotice, state.tvs.length > 0 ? "ok" : "warn",
                state.tvs.length > 0
                  ? "Found " + state.tvs.length + " Samsung TV" + (state.tvs.length === 1 ? "" : "s") + "."
                  : "No Samsung TVs discovered on the local /24 subnet. Make sure the TV is awake or add it by IP above."
              );
            } else {
              showNotice(els.tvNotice, "err", (d && d.error) || "TV scan failed.");
            }
          })
          .catch(function (err) {
            showNotice(els.tvNotice, "err", String((err && err.message) || err));
          })
          .finally(function () {
            els.scanBtn.disabled = false;
            els.scanBtn.textContent = "Scan LAN";
          });
      });

      els.probeBtn.addEventListener("click", function () {
        var ip = els.manualIp.value.trim();
        if (!ip) return;
        els.probeBtn.disabled = true;
        showNotice(els.tvNotice, "warn", "Probing " + ip + "…");
        fetch(${JSON.stringify(ADMIN_TVS_PROBE_PATH)}, {
          method: "POST",
          headers: adminHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({ ip: ip }),
        })
          .then(function (r) { return r.json(); })
          .then(function (d) {
            if (d && d.ok && d.tv) {
              upsertTvInList(d.tv);
              showNotice(els.tvNotice, "ok", "Added " + (d.tv.friendlyName || d.tv.ip) + ".");
            } else {
              showNotice(els.tvNotice, "err", (d && d.error) || "No Samsung TV responded at " + ip + ".");
            }
          })
          .catch(function (err) {
            showNotice(els.tvNotice, "err", String((err && err.message) || err));
          })
          .finally(function () {
            els.probeBtn.disabled = false;
          });
      });

      function upsertWebOsTvInList(tv) {
        var idx = state.webosTvs.findIndex(function (t) { return t.ip === tv.ip; });
        if (idx >= 0) state.webosTvs[idx] = tv;
        else state.webosTvs.push(tv);
        renderWebOsTvs();
      }

      function renderWebOsTvs() {
        if (!els.webosList) return;
        els.webosList.innerHTML = "";
        if (state.webosTvs.length === 0) {
          els.webosList.innerHTML = '<div class="muted">Click <strong>Scan LAN (LG webOS)</strong> to discover LG Developer Mode TVs/Monitors, or enter an LG TV IP above.</div>';
          return;
        }
        var pcIp = state.selectedLanIp || "<PC_LAN_IP>";
        state.webosTvs.forEach(function (tv) {
          var card = document.createElement("div");
          card.className = "tv-card";
          var ready = Boolean(tv.sshPortOpen && (tv.paired || tv.keyServerOpen));
          var badgeHtml = tv.paired && tv.sshPortOpen
            ? '<span class="pill ok"><span class="dot"></span>Paired &amp; Ready</span>'
            : ready
              ? '<span class="pill ok"><span class="dot"></span>Key Server Ready</span>'
              : '<span class="pill warn"><span class="dot"></span>Action Needed</span>';

          var guideHtml = "";
          if (!ready) {
            guideHtml =
              '<div class="guide-box"><strong>' + escapeHtmlStr(tv.diagnostic || "LG Developer Mode setup needed") + '</strong>' +
              '<ol>' +
              '<li>Open the <strong>Developer Mode</strong> app on your LG TV / Smart Monitor</li>' +
              '<li>Turn <strong>Dev Mode Status ON</strong> and <strong>Key Server ON</strong></li>' +
              '<li>Enter the 6-character <strong>Passphrase</strong> shown on screen below</li>' +
              '</ol></div>';
          }

          var safeId = tv.ip.replace(/[^0-9a-zA-Z]/g, "_");
          var passPlaceholder = tv.paired
            ? "Already paired (optional — re-enter to rotate key)"
            : "6-character Developer Mode Passphrase";

          card.innerHTML =
            '<div class="row" style="justify-content:space-between;align-items:flex-start;">' +
              '<div>' +
                '<p class="tv-title">' + escapeHtmlStr(tv.friendlyName || ("LG webOS TV (" + tv.ip + ")")) + '</p>' +
                '<p class="tv-meta">' + escapeHtmlStr(tv.ip) + ' &middot; SSH :9922 ' + (tv.sshPortOpen ? 'Open' : 'Closed') + ' &middot; Key Server :9991 ' + (tv.keyServerOpen ? 'Open' : 'Closed') + '</p>' +
              '</div>' +
              badgeHtml +
            '</div>' +
            guideHtml +
            '<div class="field" style="margin-bottom:4px;">' +
              '<label for="webos-pass-' + safeId + '">LG Developer Mode Passphrase</label>' +
              '<input type="password" id="webos-pass-' + safeId + '" placeholder="' + escapeHtmlStr(passPlaceholder) + '" autocomplete="off" />' +
            '</div>' +
            '<label class="toggle-row">' +
              '<span>Auto-Pair this PC (<code>http://' + escapeHtmlStr(pcIp) + ':${port}</code>)</span>' +
              '<input type="checkbox" id="webos-autopair-' + safeId + '" checked />' +
            '</label>' +
            '<label class="toggle-row">' +
              '<span>Launch Cynthia after install</span>' +
              '<input type="checkbox" id="webos-launch-' + safeId + '" checked />' +
            '</label>' +
            '<div class="row">' +
              '<button type="button" class="btn btn-primary grow" id="webos-deploy-btn-' + safeId + '"' + (tv.sshPortOpen ? '' : ' disabled') + '>' + (tv.paired ? 'Install / Update Cynthia (.ipk)' : 'Auto-Pair &amp; Install Cynthia (.ipk)') + '</button>' +
            '</div>' +
            '<div id="webos-prog-' + safeId + '" class="progress-wrap hidden">' +
              '<div id="webos-prog-track-' + safeId + '" class="progress-bar-track"><div id="webos-prog-bar-' + safeId + '" class="progress-bar-fill"></div></div>' +
              '<div id="webos-prog-msg-' + safeId + '" class="progress-msg" role="alert">Starting&hellip;</div>' +
            '</div>';

          els.webosList.appendChild(card);

          var deployBtn = document.getElementById("webos-deploy-btn-" + safeId);
          deployBtn.addEventListener("click", function () {
            startWebOsDeploy(tv, safeId);
          });
        });
      }

      function startWebOsDeploy(tv, safeId) {
        var passEl = document.getElementById("webos-pass-" + safeId);
        var autoPairEl = document.getElementById("webos-autopair-" + safeId);
        var launchEl = document.getElementById("webos-launch-" + safeId);
        var deployBtn = document.getElementById("webos-deploy-btn-" + safeId);
        var progBox = document.getElementById("webos-prog-" + safeId);
        var progTrack = document.getElementById("webos-prog-track-" + safeId);
        var progBar = document.getElementById("webos-prog-bar-" + safeId);
        var progMsg = document.getElementById("webos-prog-msg-" + safeId);

        var passphrase = passEl ? passEl.value.trim() : "";
        if (!tv.paired && !passphrase) {
          showDeployCardError(
            progBox,
            progTrack,
            progBar,
            progMsg,
            deployBtn,
            "Enter the 6-character LG Developer Mode Passphrase to Auto-Pair this TV.",
            "WEBOS_PASSPHRASE_REQUIRED"
          );
          if (passEl) passEl.focus();
          return;
        }

        var body = {
          tvIp: tv.ip,
          lanIp: els.lanIpSelect.value || state.selectedLanIp,
          passphrase: passphrase,
          autoPair: Boolean(autoPairEl && autoPairEl.checked),
          launchAfterInstall: Boolean(launchEl && launchEl.checked),
        };

        var needsHostCreds = Boolean(body.autoPair && state.status && !state.status.hasSavedHostToken);
        var pastedToken = els.vpToken ? els.vpToken.value.trim() : "";
        var enteredUser = els.vpUser ? els.vpUser.value.trim() : "";
        var enteredPass = els.vpPass ? els.vpPass.value : "";

        if (body.autoPair && !(state.status && state.status.hasSavedHostToken)) {
          if (pastedToken) {
            body.authMode = "token";
            body.apiToken = pastedToken;
          } else if (enteredUser && enteredPass) {
            body.authMode = "credentials";
            body.username = enteredUser;
            body.password = enteredPass;
          } else if (needsHostCreds) {
            showDeployCardError(
              progBox,
              progTrack,
              progBar,
              progMsg,
              deployBtn,
              "Auto-Pair requires a saved host token (bridge-token.json), Vibepollo admin credentials, or a scoped API token. Enter credentials under Host & Bridge Status or uncheck Auto-Pair.",
              "AUTO_PAIR_CREDENTIALS_REQUIRED"
            );
            return;
          }
        }

        clearAutoPairCredentialHighlight();
        deployBtn.disabled = true;
        progBox.classList.remove("hidden");
        progBox.classList.remove("is-error");
        if (progTrack) progTrack.classList.remove("hidden");
        progBar.className = "progress-bar-fill";
        progBar.style.width = "6%";
        progMsg.textContent = "Starting LG webOS deploy to " + tv.ip + "…";

        fetch(${JSON.stringify(ADMIN_WEBOS_DEPLOY_PATH)}, {
          method: "POST",
          headers: adminHeaders({ "Content-Type": "application/json", "Accept": "text/event-stream" }),
          body: JSON.stringify(body),
        })
          .then(function (res) {
            var contentType = (res.headers && typeof res.headers.get === "function" && res.headers.get("content-type")) || "";
            var isEventStream = contentType.toLowerCase().indexOf("text/event-stream") !== -1;

            if (!res.ok || !isEventStream) {
              return res.text().then(function (rawText) {
                var payload = null;
                try { payload = rawText ? JSON.parse(rawText) : null; } catch (_e) {}
                var errMsg = payload ? (payload.error || "LG webOS deploy failed") : ((rawText && rawText.trim()) || "LG webOS deploy failed");
                var err = new Error(errMsg);
                if (payload && payload.errorCode) err.errorCode = payload.errorCode;
                throw err;
              });
            }

            var sawTerminalEvent = false;
            function processBlock(blk) {
              var lines = blk.split("\\n");
              var dataLine = lines.find(function (l) { return l.indexOf("data:") === 0; });
              if (!dataLine) return;
              try {
                var ev = JSON.parse(dataLine.slice(5).trim());
                if (ev && (ev.phase === "complete" || ev.phase === "error")) sawTerminalEvent = true;
                progMsg.textContent = ev.message || ev.phase;
                if (typeof ev.percent === "number") {
                  progBar.style.width = Math.max(5, Math.min(100, ev.percent)) + "%";
                }
                if (ev.phase === "complete") {
                  progBox.classList.remove("is-error");
                  if (progTrack) progTrack.classList.remove("hidden");
                  progBar.className = "progress-bar-fill ok";
                  progBar.style.width = "100%";
                  deployBtn.disabled = false;
                  if (passEl) passEl.value = "";
                  tv.paired = true;
                  refreshStatus();
                } else if (ev.phase === "error") {
                  showDeployCardError(progBox, progTrack, progBar, progMsg, deployBtn, ev.message || "Deploy failed", ev.errorCode || "");
                }
              } catch (_e) {}
            }

            if (!res.body || !res.body.getReader) {
              return res.text().then(function (fullText) {
                fullText.split("\\n\\n").forEach(processBlock);
                if (!sawTerminalEvent) throw new Error("LG webOS deploy stream ended unexpectedly.");
              });
            }

            var reader = res.body.getReader();
            var decoder = new TextDecoder();
            var buf = "";
            function pump() {
              return reader.read().then(function (chunk) {
                if (chunk.done) {
                  if (buf.trim()) buf.split("\\n\\n").forEach(processBlock);
                  if (!sawTerminalEvent) throw new Error("LG webOS deploy stream ended unexpectedly.");
                  return;
                }
                buf += decoder.decode(chunk.value, { stream: true });
                var blocks = buf.split("\\n\\n");
                buf = blocks.pop() || "";
                blocks.forEach(processBlock);
                return pump();
              });
            }
            return pump();
          })
          .catch(function (err) {
            showDeployCardError(
              progBox,
              progTrack,
              progBar,
              progMsg,
              deployBtn,
              (err && err.message) ? String(err.message) : "LG webOS deploy failed",
              (err && err.errorCode) ? String(err.errorCode) : ""
            );
          });
      }

      if (els.scanWebOsBtn) {
        els.scanWebOsBtn.addEventListener("click", function () {
          els.scanWebOsBtn.disabled = true;
          els.scanWebOsBtn.textContent = "Scanning LAN…";
          showNotice(els.webosNotice, "warn", "Scanning local subnet for LG webOS Developer Mode (:9922 & :9991)…");
          fetch(${JSON.stringify(ADMIN_WEBOS_SCAN_PATH)}, {
            method: "POST",
            headers: adminHeaders({ "Content-Type": "application/json" }),
            body: JSON.stringify({}),
          })
            .then(function (r) { return r.json(); })
            .then(function (d) {
              if (d && d.ok) {
                state.webosTvs = Array.isArray(d.tvs) ? d.tvs : [];
                renderWebOsTvs();
                showNotice(
                  els.webosNotice,
                  state.webosTvs.length > 0 ? "ok" : "warn",
                  state.webosTvs.length > 0
                    ? "Found " + state.webosTvs.length + " LG webOS TV" + (state.webosTvs.length === 1 ? "" : "s") + "."
                    : "No LG webOS Developer Mode TVs found on local /24. Turn Developer Mode ON or add by IP above."
                );
              } else {
                showNotice(els.webosNotice, "err", (d && d.error) || "LG webOS scan failed.");
              }
            })
            .catch(function (err) {
              showNotice(els.webosNotice, "err", String((err && err.message) || err));
            })
            .finally(function () {
              els.scanWebOsBtn.disabled = false;
              els.scanWebOsBtn.textContent = "Scan LAN (LG webOS)";
            });
        });
      }

      if (els.probeWebOsBtn) {
        els.probeWebOsBtn.addEventListener("click", function () {
          var ip = els.manualWebOsIp ? els.manualWebOsIp.value.trim() : "";
          if (!ip) return;
          els.probeWebOsBtn.disabled = true;
          showNotice(els.webosNotice, "warn", "Probing LG webOS Developer Mode at " + ip + "…");
          fetch(${JSON.stringify(ADMIN_WEBOS_PROBE_PATH)}, {
            method: "POST",
            headers: adminHeaders({ "Content-Type": "application/json" }),
            body: JSON.stringify({ ip: ip }),
          })
            .then(function (r) { return r.json(); })
            .then(function (d) {
              if (d && d.ok && d.tv) {
                upsertWebOsTvInList(d.tv);
                showNotice(els.webosNotice, "ok", "Added " + (d.tv.friendlyName || d.tv.ip) + ".");
              } else {
                showNotice(els.webosNotice, "err", (d && d.error) || "Could not probe " + ip + ".");
              }
            })
            .catch(function (err) {
              showNotice(els.webosNotice, "err", String((err && err.message) || err));
            })
            .finally(function () {
              els.probeWebOsBtn.disabled = false;
            });
        });
      }

      if (els.vpUser) els.vpUser.addEventListener("input", clearAutoPairCredentialHighlight);
      if (els.vpPass) els.vpPass.addEventListener("input", clearAutoPairCredentialHighlight);
      if (els.vpToken) els.vpToken.addEventListener("input", clearAutoPairCredentialHighlight);

      refreshStatus();
    })();
  </script>
</body>
</html>`;
}

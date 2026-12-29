---
name: lan-bridge
description: Network boundary, secret hygiene, RFC 8628 pairing security, and standalone Windows distribution rules for @voidlink/lan-bridge.
trigger: glob
globs:
  - "apps/lan-bridge/**"
  - "bridge*/**"
  - "scripts/*bridge*"
---

# Vibepollo LAN Bridge Security & Packaging Rules (`@voidlink/lan-bridge`)

Every edit inside `apps/lan-bridge/**` (and any bridge scripts/installers) MUST uphold strict LAN-only security boundaries and zero-dependency Windows portability.

## 1. Strict Local/Private Network Allowlist
* Restrict **all** reverse-proxy routes, WebSocket upgrades, `/vibepollo-bridge/ping`, and `/vibepollo-bridge/pair/*` endpoints strictly to trusted local client source IPs:
  * Loopback (`127.0.0.0/8`, `::1`, `::ffff:127.0.0.0/104`)
  * RFC1918 Private LAN (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, including IPv4-mapped IPv6 `::ffff:...`)
  * Tailscale CGNAT (`100.64.0.0/10`)
* Reject any non-allowlisted remote client IP with HTTP `403 Forbidden` before proxying or touching pairing state.
* Relax TLS certificate verification (`rejectUnauthorized: false`) **only** when the upstream `VIBEPOLLO_TARGET` resolves to local loopback (`127.0.0.1`, `localhost`, `::1`).
* Keep the Windows Defender Firewall rule (`install-windows-lan-bridge.ps1`) restricted strictly to `Private` profile and `LocalSubnet` / RFC1918 / Tailscale (`100.64.0.0/10`) remote addresses.

## 2. Zero Secret Leakage
* **NEVER** log raw Vibepollo `Authorization: Bearer ...` tokens, `apiToken` payloads, session cookies, or Vibepollo admin passwords to `stdout`, `stderr`, or disk.
* **NEVER** commit tokens, credentials, `.env` files, or host-specific certificates into git-tracked files.

## 3. RFC 8628 Pairing Session Hardening (`/vibepollo-bridge/pair/*`)
* Store active pairing sessions **strictly in memory** (`Map`)—never persist pending pairing secrets or issued tokens to disk.
* Enforce a **300-second TTL** on every pairing session with periodic/lazy expiration cleanup.
* Strictly separate the high-entropy **256-bit `deviceCode`** (`crypto.randomBytes(32).toString("base64url")`, held only by the polling TV) from the short **4-digit `userCode` / PIN** (shown on screen and entered/scanned on the approving device).
* Enforce a **5-attempt lockout** per pairing session on PIN verification/approval failures, invalidating the session immediately on lockout.
* Enforce **single-use atomic deletion**: the moment a client claims an approved token via `/pair/poll`, delete the session entry immediately so the token can never be replayed or read twice.

## 4. Standalone Zero-Dependency Windows Distribution
* Keep runtime code in `apps/lan-bridge/vibepollo-lan-bridge.mjs` dependent **exclusively** on built-in Node.js modules (`node:http`, `node:https`, `node:net`, `node:os`, `node:tls`, `node:crypto`). Reference `@voidlink/core` types via TypeScript/JSDoc so `pnpm typecheck` verifies protocol parity without adding runtime `node_modules` requirements on Windows.
* Keep `pnpm --filter @voidlink/lan-bridge build` emitting a self-contained `apps/lan-bridge/dist/` folder (`vibepollo-lan-bridge.mjs`, `install-windows-lan-bridge.ps1`, `uninstall-windows-lan-bridge.ps1`) that can be copied straight to the Windows PC without cloning the monorepo.

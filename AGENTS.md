# AGENTS.md — VoidLink Monorepo Operations Blueprint

> **Single Source of Truth:** Root `AGENTS.md` (with `CLAUDE.md` symlinked to `AGENTS.md`) governs all agents and subagents operating in [`ejferg/voidlink`](https://github.com/ejferg/voidlink).
> Historical Phase 1–2 bootstrap notes (including optional C++ `host-vibepollo/` rebase details) are archived at [docs/archive/AGENTS-phase1-bootstrap.md](./docs/archive/AGENTS-phase1-bootstrap.md).

---

## 1. Mission, Repository & Attribution
**VoidLink** (`ejferg/voidlink`, **GPL-3.0-only**) is an open-source, low-latency WebRTC PC game-streaming ecosystem tailored for **Nonary/Vibepollo** Windows gaming hosts and **Samsung Tizen 6.5–10 Smart TVs** (validated at 4K60 on physical Living Room Ethernet and Bedroom Wi-Fi TVs).

**Upstream GPL-3.0 Credits:**
Moonlight, Sunshine, Apollo, Nonary/Vibepollo, VoidLink (`The-Fried-Fish` / `TrueZhuangJia`), `tsoas/moonlight-webrtc-tizen`, and `OpenstreamCo/Monlight-Tizen-WebRtc-Client`.

---

## 2. Shipped Monorepo Architecture (`pnpm` Workspaces)

```text
voidlink/
├── AGENTS.md                           # Operations blueprint (CLAUDE.md -> AGENTS.md)
├── pnpm-workspace.yaml                 # Declares apps/* and packages/*
├── tsconfig.base.json                  # Shared strict TS baseline
├── package.json                        # Root orchestrator scripts
├── .agents/
│   ├── rules/
│   │   ├── tizen-client.md             # Scoped to apps/tizen/** & client/**
│   │   └── lan-bridge.md               # Scoped to apps/lan-bridge/** & scripts/*bridge*
│   └── agents/
│       ├── github-pm.md                # GitHub Issues & ejferg Project v2 manager
│       └── git-guardian.md             # Typechecked Conventional Commits & release hygiene
├── packages/
│   └── core/                           # @voidlink/core — pure shared TS contracts & helpers
│       └── src/
│           ├── types.ts                # Host, App, StreamConfig, Resolution (720p/1080p/1440p/4K), Codec
│           ├── sdp.ts                  # Pure WebRTC SDP bitrate floor (min/start/max) & H.264 L5.1 helpers
│           ├── lan.ts                  # Pure RFC1918 subnet validation & interleaved pre-scan helpers
│           └── pairing.ts              # RFC 8628 QR / 4-digit PIN pairing schemas (/vibepollo-bridge/pair/*)
├── apps/
│   ├── tizen/                          # @voidlink/tizen — Samsung Tizen 6.5–10 .wgt WebRTC client
│   │   ├── tizen/                      # config.xml (required_version="6.5") & 512x512 square icon.png
│   │   ├── src/                        # One UI Tizen 2026 × VoidLink TV UI, SDP/input/transport layers
│   │   ├── scripts/build-wgt.sh        # Strict chrome80 Vite bundle + .wgt packager -> apps/tizen/VoidLinkTizen.wgt
│   │   └── vite.config.ts              # chrome80 JS/CSS target, @voidlink/core alias, dev proxy
│   └── lan-bridge/                     # @voidlink/lan-bridge — Windows 24/7 HTTP-to-HTTPS bridge
│       ├── vibepollo-lan-bridge.mjs    # Zero-dep Node bridge (:47991 -> https://127.0.0.1:47990) + /ping + /pair
│       ├── install-windows-lan-bridge.ps1    # Silent Scheduled Task + Private LAN/Tailscale Firewall rule
│       ├── uninstall-windows-lan-bridge.ps1  # Clean uninstaller
│       └── scripts/build-dist.mjs      # Emits self-contained Windows folder at apps/lan-bridge/dist/
├── scripts/
│   ├── deploy-tvs.sh                   # Multi-TV deploy entry point (delegates to deploy-wgt.sh)
│   └── deploy-wgt.sh                   # Auto-detects active Tizen profile ('O'), sdb devices, signs & pushes .wgt
└── docs/
    └── archive/AGENTS-phase1-bootstrap.md
```

### Active Shipped Capabilities
* **`@voidlink/tizen` (`apps/tizen`):** Native Vibepollo WebRTC (`:47990` / LAN `:47991`) + secondary WS `8000` adapter; `720p`, `1080p`, `1440p (2K)`, and `4K` @ 60fps; H.264 default hardware fast-path on Tizen with `x-google-min/start/max-bitrate` SDP floor (70%/85%/100%) and H.264 Level 5.1 safeguard; 10-foot 4-wedge Radial Menu, Quick Drawer, and PC Shortcut Toolbox; Razer Wolverine V3 Pro 8K 2.4GHz USB dongle remapper & collision guard; root Home Back/`B` Exit confirmation modal; `?tizen=1` local Mac emulation mode; 1 Hz `getStats()` Telemetry HUD.
* **`@voidlink/lan-bridge` (`apps/lan-bridge`):** Zero-dependency Node.js reverse proxy (`http://<LAN_IP>:47991` → `https://127.0.0.1:47990`) with WebSocket tunneling, CORS headers, `/vibepollo-bridge/ping` discovery, RFC 8628 local QR/4-digit PIN pairing surface, and silent Windows Task Scheduler + Private LAN/Tailscale firewall installer.
* **`@voidlink/core` (`packages/core`):** Environment-agnostic TypeScript domain contracts, resolution/bitrate presets, pure SDP munging helpers, RFC1918 subnet utilities, and pairing schemas consumed directly by Vite and Node/TS without build races.
* **Multi-TV Deployment (`scripts/deploy-tvs.sh`):** Auto-resolves `apps/tizen/VoidLinkTizen.wgt`, detects the active (`O`) Tizen certificate profile, reconnects `sdb devices` (`KNOWN_TV_IPS`), re-signs the `.wgt`, and installs onto Living Room + Bedroom TVs in one command.

### Future / Backlog Targets (Not Yet Active)
* `apps/android-tv` — Android TV / Google TV client sharing `@voidlink/core`.
* `apps/android` — Mobile Android client sharing `@voidlink/core`.
* `host-vibepollo/` *(optional)* — Direct C++ live mid-stream bitrate / IDR patch stack & GitHub Actions Windows build (see archived Phase 2 notes).

---

## 3. Daily Developer Commands (Run From Repo Root)

```bash
pnpm install        # Link workspaces & verify lockfile
pnpm dev            # Launch @voidlink/tizen Vite dev server (?tizen=1 for TV emulation, VIBEPOLLO_URL for proxy)
pnpm dev:bridge     # Run @voidlink/lan-bridge locally on :47991
pnpm typecheck      # Strict TypeScript check across core, tizen, and lan-bridge
pnpm build          # Build @voidlink/core, @voidlink/tizen, and standalone Windows apps/lan-bridge/dist
pnpm build:wgt      # Build chrome80 bundle and package apps/tizen/VoidLinkTizen.wgt
pnpm deploy:tv      # Auto-discover TVs via sdb, sign .wgt, and install (bash scripts/deploy-tvs.sh)
pnpm ship:tv        # Full build:wgt + deploy:tv pipeline
```

---

## 4. Scoped Package Rules (`.agents/rules/`)
Always respect the path-scoped rules whenever editing matching files:
* **[.agents/rules/tizen-client.md](./.agents/rules/tizen-client.md)** (`apps/tizen/**`, `client/**`) — Strict `chrome80` JS/CSS target, zero `:focus-visible` selector grouping, zero `outline` / crisp rounded rollover focus states, 60fps `html.is-tizen` compositor fast-path, hardware Back/`B` handling, and `.wgt` root layout.
* **[.agents/rules/lan-bridge.md](./.agents/rules/lan-bridge.md)** (`apps/lan-bridge/**`, `bridge*/**`, `scripts/*bridge*`) — Strict loopback / RFC1918 / Tailscale IP allowlisting, zero token/password logging or commits, in-memory 300s TTL pairing sessions with lockout & single-use claim, and self-contained Windows `dist/` packaging.

---

## 5. Branch-Per-Issue Git Workflow Rule
* **Never commit feature, bugfix, or chore work directly to `main`.**
* Before writing code for any GitHub Issue `#<id>`, invoke `git-guardian` to create or switch to a dedicated branch off an up-to-date `main` using:
  * `feature/<id>-<short-kebab-desc>` for `type:feature` (e.g., `feature/2-pairing-contracts`)
  * `fix/<id>-<short-kebab-desc>` for `type:bug` (e.g., `fix/7-remote-back-key`)
  * `chore/<id>-<short-kebab-desc>` for `type:chore` (e.g., `chore/1-pnpm-workspaces`)
* Keep `<short-kebab-desc>` concise (**2–4 lowercase words, max ~25 chars**) so branches stay immediately readable in `git branch` and GitHub PRs.
* Every issue progresses through `Backlog` → `Ready` → `In progress` (branch active) → `In review` (PR opened) → `Done` (merged to `main` / verified on TVs).

---

## 6. Subagent Delegation Map (`.agents/agents/`)
The main orchestrator writes application code and coordinates specialist subagents for planning, GitHub tracking, and Git release hygiene:

| Subagent | Spec File | When to Invoke | Guardrails |
| :--- | :--- | :--- | :--- |
| **`github-pm`** | [.agents/agents/github-pm.md](./.agents/agents/github-pm.md) | Creating/triaging GitHub Issues in `ejferg/voidlink` (with `Suggested Branch:`), managing `target:*` / `type:*` labels, adding items or moving statuses (`Backlog` → `Ready` → `In progress` → `In review` → `Done`) on Project `#1` (`FergMovinCode`) via `gh` CLI. | **Read-only on code** (`apps/**`, `packages/**`). Never edits source files. |
| **`git-guardian`** | [.agents/agents/git-guardian.md](./.agents/agents/git-guardian.md) | **Start of issue:** cut `<prefix>/<id>-<short-slug>` off `main`. **End of issue:** run `pnpm typecheck` / `pnpm build:wgt` / `bash -n` gates, make atomic package-scoped Conventional Commits (`Refs #` / `Closes #`), open PRs or merge into `main` per user direction, and tag `v1.x.0` after physical TV verification. | Never commits feature/fix/chore work directly to `main`; never commits failing builds, secrets, `.wgt` certs, or tokens; never runs `git reset --hard` or `git push --force`; never stages concurrently with active writers. |

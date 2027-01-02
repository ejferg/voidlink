# AGENTS.md — Cynthia Monorepo Operations Blueprint

> **Single Source of Truth:** Root `AGENTS.md` (with `CLAUDE.md` symlinked to `AGENTS.md`) governs all agents and subagents operating in [`cynthia-play/cynthia`](https://github.com/cynthia-play/cynthia).
> Historical Phase 1–2 bootstrap notes (including optional C++ `host-vibepollo/` rebase details) are archived at [docs/archive/AGENTS-phase1-bootstrap.md](./docs/archive/AGENTS-phase1-bootstrap.md).

---

## 1. Mission, Repository & Attribution
**Cynthia** (`cynthia-play/cynthia`, **GPL-3.0-only**) is an open-source, low-latency WebRTC PC game-streaming ecosystem tailored for **Nonary/Vibepollo** Windows gaming hosts across **Samsung Tizen 6.5–10 Smart TVs**, **LG webOS 6–26 TVs** (`io.github.cynthiaplay.cynthia`), **Web / PWA**, and **Android TV** (`apps/android`).

**Upstream GPL-3.0 Credits:**
Moonlight, Sunshine, Apollo, Nonary/Vibepollo, VoidLink (`The-Fried-Fish` / `TrueZhuangJia`), `tsoas/moonlight-webrtc-tizen`, and `OpenstreamCo/Monlight-Tizen-WebRtc-Client`.

---

## 2. Shipped Monorepo Architecture (`pnpm` Workspaces)

```text
cynthia/
├── AGENTS.md                           # Operations blueprint (CLAUDE.md -> AGENTS.md)
├── pnpm-workspace.yaml                 # Declares apps/* and packages/*
├── tsconfig.base.json                  # Shared strict TS baseline
├── package.json                        # Root orchestrator scripts
├── .agents/
│   ├── rules/
│   │   ├── tizen-client.md             # Scoped to apps/tizen/** & client/**
│   │   ├── bridge.md                   # Scoped to apps/bridge/** & scripts/*bridge*
│   │   └── android.md                  # Scoped to apps/android/**
│   └── agents/
│       ├── github-pm.md                # GitHub Issues & cynthia-play Project v2 manager
│       └── git-guardian.md             # Typechecked Conventional Commits & release hygiene
├── packages/
│   ├── core/                           # @cynthia/core — pure shared TS contracts & helpers
│   │   └── src/
│   │       ├── types.ts                # Host, App, StreamConfig, Resolution (720p/1080p/1440p/4K), Codec
│   │       ├── sdp.ts                  # Pure WebRTC SDP bitrate floor (min/start/max) & H.264 L5.1 helpers
│   │       ├── lan.ts                  # Pure RFC1918 subnet validation & interleaved pre-scan helpers
│   │       └── pairing.ts              # RFC 8628 QR / 4-digit PIN pairing schemas (/vibepollo-bridge/pair/*)
│   └── client-ui/                      # @cynthia/client-ui — shared 10-foot UI & WebRTC client engine
├── apps/
│   ├── tizen/                          # @cynthia/tizen — Samsung Tizen 6.5–10 .wgt WebRTC client
│   │   ├── tizen/                      # config.xml (CynthiaPly.Cynthia, required_version="6.5") & 512x512 icon.png
│   │   ├── src/                        # One UI Tizen 2026 × Cynthia TV thin shell
│   │   ├── scripts/build-wgt.sh        # Strict chrome80 Vite bundle + .wgt packager -> apps/tizen/CynthiaTizen.wgt
│   │   └── vite.config.ts              # chrome80 JS/CSS target, @cynthia/* aliases, dev proxy
│   ├── webos/                          # @cynthia/webos — LG webOS 6–26 .ipk client (io.github.cynthiaplay.cynthia)
│   ├── web/                            # @cynthia/web — Standalone browser / PWA client (and Bridge /play)
│   ├── android/                        # Native Kotlin Android TV client (:core-client, :ui-tv, :app-tv)
│   └── bridge/                         # @cynthia/bridge — Windows 24/7 HTTP-to-HTTPS bridge & TV Deployer
│       ├── vibepollo-lan-bridge.mjs    # Zero-dep Node bridge (:47991 -> https://127.0.0.1:47990) + /ping + /pair
│       ├── install-windows-lan-bridge.ps1    # Silent Windows Service + Private LAN/Tailscale Firewall rule
│       ├── uninstall-windows-lan-bridge.ps1  # Clean uninstaller
│       └── scripts/build-dist.mjs      # Emits self-contained Windows folder at apps/bridge/dist/
├── scripts/
│   ├── deploy-tvs.sh                   # Multi-TV deploy entry point (delegates to deploy-wgt.sh)
│   └── deploy-wgt.sh                   # Auto-detects active Tizen profile ('O'), sdb devices, signs & pushes .wgt
└── docs/
    └── archive/AGENTS-phase1-bootstrap.md
```

### Active Shipped Capabilities
* **`@cynthia/tizen` (`apps/tizen`):** Native Vibepollo WebRTC (`:47990` / LAN `:47991`) + secondary WS `8000` adapter; `720p`, `1080p`, `1440p (2K)`, and `4K` @ 60fps; H.264 default hardware fast-path on Tizen with `x-google-min/start/max-bitrate` SDP floor (70%/85%/100%) and H.264 Level 5.1 safeguard; 10-foot 4-wedge Radial Menu, Quick Drawer, and PC Shortcut Toolbox; Razer Wolverine V3 Pro 8K 2.4GHz USB dongle remapper & collision guard; root Home Back/`B` Exit confirmation modal; `?tizen=1` local Mac emulation mode; 1 Hz `getStats()` Telemetry HUD.
* **`@cynthia/webos` (`apps/webos`):** LG webOS 6–26 `.ipk` client (`io.github.cynthiaplay.cynthia`) sharing `@cynthia/client-ui` with strict `chrome79` compatibility, Back (`461`) handling, Magic Remote cursor support, and Luna LAN subnet discovery.
* **`@cynthia/web` (`apps/web`):** Standalone browser / PWA WebRTC client consuming `@cynthia/client-ui` (also bundled into Bridge `/play`).
* **`@cynthia/bridge` (`apps/bridge`):** Zero-dependency Node.js reverse proxy (`http://<LAN_IP>:47991` → `https://127.0.0.1:47990`) with WebSocket tunneling, CORS headers, `/vibepollo-bridge/ping` discovery, RFC 8628 local QR/4-digit PIN pairing surface, loopback `/admin` TV Deployer, and silent Windows Service + Private LAN/Tailscale firewall installer.
* **`@cynthia/core` (`packages/core`):** Environment-agnostic TypeScript domain contracts, resolution/bitrate presets, pure SDP munging helpers, RFC1918 subnet utilities, and pairing schemas consumed directly by Vite and Node/TS without build races.
* **Multi-TV Deployment (`scripts/deploy-tvs.sh`):** Auto-resolves `apps/tizen/CynthiaTizen.wgt`, detects the active (`O`) Tizen certificate profile, reconnects `sdb devices` (`KNOWN_TV_IPS`), re-signs the `.wgt`, and installs onto Living Room + Bedroom TVs in one command.

### Future / Backlog Targets (Not Yet Active)
* `apps/android` (`:ui-mobile` / `:app-mobile`) — Mobile Android client sharing `:core-client`.
* `host-vibepollo/` *(optional)* — Direct C++ live mid-stream bitrate / IDR patch stack & GitHub Actions Windows build (see archived Phase 2 notes).

---

## 3. Daily Developer Commands (Run From Repo Root)

```bash
pnpm install        # Link workspaces & verify lockfile
pnpm dev            # Launch @cynthia/tizen Vite dev server (?tizen=1 for TV emulation, VIBEPOLLO_URL for proxy)
pnpm dev:bridge     # Run @cynthia/bridge locally on :47991
pnpm typecheck      # Strict TypeScript check across core, client-ui, tizen, webos, web, and bridge
pnpm build          # Build @cynthia/core, @cynthia/client-ui, @cynthia/tizen, @cynthia/webos, @cynthia/web, and apps/bridge/dist
pnpm build:wgt      # Build chrome80 bundle and package apps/tizen/CynthiaTizen.wgt
pnpm build:ipk      # Build chrome79 bundle and package LG webOS .ipk (io.github.cynthiaplay.cynthia)
pnpm deploy:tv      # Auto-discover TVs via sdb, sign .wgt, and install (bash scripts/deploy-tvs.sh)
pnpm ship:tv        # Full build:wgt + deploy:tv pipeline
```

---

## 4. Scoped Package Rules (`.agents/rules/`)
Always respect the path-scoped rules whenever editing matching files:
* **[.agents/rules/tizen-client.md](./.agents/rules/tizen-client.md)** (`apps/tizen/**`, `client/**`) — Strict `chrome80` JS/CSS target, zero `:focus-visible` selector grouping, zero `outline` / crisp rounded rollover focus states, 60fps `html.is-tizen` compositor fast-path, hardware Back/`B` handling, and `.wgt` root layout.
* **[.agents/rules/bridge.md](./.agents/rules/bridge.md)** (`apps/bridge/**`, `bridge*/**`, `scripts/*bridge*`) — Strict loopback / RFC1918 / Tailscale IP allowlisting, zero token/password logging or commits, in-memory 300s TTL pairing sessions with lockout & single-use claim, and self-contained Windows `dist/` packaging.

---

## 5. Branch-Per-Issue & Epic Integration Branch Workflow Rule
* **Never commit unreviewed feature, bugfix, or chore work directly to `main` or to a shared `epic/<id>-<slug>` integration branch.**
* Before writing code for any GitHub Issue `#<id>`, invoke `git-guardian` with the issue's **`Base Branch:`** (`main` by default, or `epic/<epic-id>-<slug>` for epic sub-issues) to create or switch to a dedicated branch using:
  * `epic/<id>-<short-kebab-desc>` for `type:epic` parent initiatives (shared integration branch cut off `main`, e.g., `epic/40-shared-client-ui`)
  * `feature/<id>-<short-kebab-desc>` for `type:feature` (e.g., `feature/2-pairing-contracts`)
  * `fix/<id>-<short-kebab-desc>` for `type:bug` (e.g., `fix/7-remote-back-key`)
  * `chore/<id>-<short-kebab-desc>` for `type:chore` (e.g., `chore/1-pnpm-workspaces`)
* Keep `<short-kebab-desc>` concise (**2–4 lowercase words, max ~25 chars**) so branches stay immediately readable in `git branch` and GitHub PRs.
* Every issue progresses through `Backlog` → `Ready` → `In progress` (branch active) → `In review` (PR opened) → `Done` (merged to its target integration branch / verified on TVs).

### Epic Integration Branch Workflow (Orchestrator Handoff)
For multi-issue initiatives (e.g., shared `@cynthia/client-ui`, `@cynthia/webos`, or `@cynthia/web` rollouts) that should land together without destabilizing `main`:
1. **Plan & Author (`github-pm`):** Create a parent `type:epic` issue (`Base Branch: main`, `Suggested Branch: epic/<epic-id>-<slug>`) and child sub-issues, each explicitly declaring **`Base Branch: epic/<epic-id>-<slug>`**, **`Parent Epic: Part of #<epic-id>`**, and **`Suggested Branch: <prefix>/<sub-id>-<slug>`**.
2. **Initialize Epic Branch (`git-guardian`):** Cut `epic/<epic-id>-<slug>` off an up-to-date `main` and push it to `origin` so child branches and PRs have a remote base; `github-pm` moves the parent epic to **`In progress`**.
3. **Execute Sub-Issues (Orchestrator delegates `Base Branch:` between `github-pm` and `git-guardian`):**
   * Always forward the issue's **`Base Branch:`** from `github-pm` to `git-guardian` at both `start` and `finish`.
   * At **`start`**, `git-guardian` syncs `<base-branch>` (`epic/<epic-id>-<slug>`) and cuts `<prefix>/<sub-id>-<slug>` off it.
   * At **`finish`**, `git-guardian` runs verification gates, pushes `<prefix>/<sub-id>-<slug>`, and opens a PR with `gh pr create --base "epic/<epic-id>-<slug>"` using **`Refs #<sub-id>`** (not `Closes #<sub-id>`).
   * Once a sub-PR merges into `epic/<epic-id>-<slug>`, `github-pm` comments on the sub-issue with the merged PR link and moves the sub-issue to **`Done`** on Project `#1` (`Cynthia's Playroom`).
4. **Sync `main` Hotfixes (`git-guardian`):** Bring `main` hotfixes into an active `epic/<epic-id>-<slug>` strictly via **forward-merge** (`git merge origin/main`) — never rebase or force-push a shared epic branch.
5. **Graduate Epic to `main` (`git-guardian` & `github-pm`):** Once all child sub-issues are merged into `epic/<epic-id>-<slug>` and verified end-to-end, `git-guardian` opens the graduation PR (`--base main`, body `Closes #<epic-id>`). `github-pm` moves the parent epic to **`In review`** and then **`Done`** after merge into `main` (and physical device verification when applicable).

---

## 6. Subagent Delegation Map (`.agents/agents/`)
The main orchestrator writes application code and coordinates specialist subagents for planning, GitHub tracking, and Git release hygiene:

| Subagent | Spec File | When to Invoke | Guardrails |
| :--- | :--- | :--- | :--- |
| **`github-pm`** | [.agents/agents/github-pm.md](./.agents/agents/github-pm.md) | Creating/triaging GitHub Issues in `cynthia-play/cynthia` (with `Base Branch:`, `Parent Epic:`, and `Suggested Branch:`), managing `target:*` / `type:*` labels (including `target:webos`, `target:web`, `target:client-ui`, `type:epic`), tracking Epic Integration Branch sub-issue merges, and updating statuses (`Backlog` → `Ready` → `In progress` → `In review` → `Done`) on Project `#1` (`Cynthia's Playroom`) via `gh` CLI. | **Read-only on code** (`apps/**`, `packages/**`). Never edits source files. |
| **`git-guardian`** | [.agents/agents/git-guardian.md](./.agents/agents/git-guardian.md) | **Start of issue:** read `Base Branch:`, initialize/push `epic/<id>-<slug>` for epics or cut `<prefix>/<id>-<short-slug>` off `<base-branch>`. **During epics:** forward-merge `origin/main` into active `epic/*` branches. **End of issue:** run `pnpm typecheck` / `pnpm build:wgt` / `bash -n` gates, make atomic package-scoped Conventional Commits, open PRs against `<base-branch>` (`Refs #` for epic bases, `Closes #` for `main`), and tag `v1.x.0` after physical TV verification. | Never commits unreviewed feature/fix/chore work directly to `main` or `epic/*`; never rebases shared `epic/*` branches; never commits failing builds, secrets, `.wgt` certs, or tokens; never runs `git reset --hard` or `git push --force`; never stages concurrently with active writers. |

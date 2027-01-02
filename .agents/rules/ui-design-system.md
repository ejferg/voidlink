---
trigger: glob
globs: "packages/client-ui/**, apps/tizen/**, apps/webos/**, apps/web/**, apps/bridge/**, apps/android/**, **/*.css, **/*.tsx, **/*.html"
description: "Cynthia UI design tokens (#0D1021 / #A9B8FF / #7C6AE6 / #EEF1FA), 10-foot TV contrast rules, self-hosted fonts, inline Crescent-Play SVG emblem, and Chromium 79/80 Tizen/webOS CSS restrictions across ALL screens and surfaces."
---

# Cynthia UI Design System & Agent Guardrails

This specification is the single source of truth for **every user-facing screen, view, modal, drawer, overlay, toast, empty/error state, and web page** across the **Cynthia** monorepo:

* **`packages/client-ui`** (All shared 10-foot living-room TV & browser streaming views, dialogs,wizards, overlays, HUDs, and sub-menus)
* **`apps/tizen`** & **`apps/webos`** (Samsung Tizen 6.5–10 & LG webOS 6–26 Smart TV shells, boot/splash states, and packaging assets)
* **`apps/web`** (Standalone browser / PWA `/play` client shells and routes)
* **`apps/bridge`** (All served web UI routes, pairing/approval pages, admin/deployer dashboards, and status pages)
* **`apps/android`** (Native Android TV UI tokens and theme resources where applicable)

> **Scope Rule:** Any component or screen mentioned as an example below is **illustrative, NOT exhaustive**. Every existing and future UI surface across the entire repository MUST adhere to these tokens, contrast rules, and Smart TV hardware constraints—zero legacy blue/teal/charcoal colors or legacy brand marks may remain anywhere.

## 1. Brand Aesthetic & Core Principles

* **Celestial Living-Room Calm:** Soft nocturnal deep-space surfaces (`Deep Orbit`), luminous periwinkle/iris accents (`Lunar Periwinkle` & `Nebula Iris`), and crisp `Moonlight Pearl` typography designed for 10-foot OLED viewing in a dark living room as well as desktop/mobile browsers.
* **Preserve Spatial Navigation & Geometry:** Never break deterministic D-pad focus movement, spatial navigation focus IDs, or existing layout geometry when updating styles.
* **Zero Compositor Lag:** Never sacrifice hardware WebRTC decode smoothness for decorative CSS effects (strictly no `backdrop-filter`).

## 2. CSS Design Tokens (Single Source of Truth)

Define and consume these CSS custom properties centrally in `packages/client-ui` (and mirror the exact token palette across `apps/bridge` HTML/CSS templates and `apps/android` theme definitions):

```css
:root {
  /* Canvas & Satin Surfaces (Opaque / Alpha-safe, NO backdrop-filter) */
  --cynthia-bg-canvas: #0D1021;
  --cynthia-bg-ambient: radial-gradient(circle at 14% 8%, #181F42 0%, #0D1021 60%);
  --cynthia-surface-1: #131830;
  --cynthia-surface-2: #1A2140;
  --cynthia-surface-overlay: rgba(13, 16, 33, 0.94);
  --cynthia-border-subtle: rgba(169, 184, 255, 0.14);
  --cynthia-border-strong: rgba(169, 184, 255, 0.28);

  /* Brand Accents & 10-Foot Contrast Pairing */
  --cynthia-periwinkle: #A9B8FF;       /* Sliders, telemetry values, keycap badges, micro-tags, halos */
  --cynthia-iris: #7C6AE6;             /* Filled active segmented pills, active nav tabs, primary buttons, active wedges */
  --cynthia-iris-hover: #8B7BF0;
  --cynthia-pearl: #EEF1FA;            /* Primary text & 2px focus ring outline */
  --cynthia-text-secondary: #B4BEE0;
  --cynthia-text-muted: #7E88B0;

  /* D-Pad / Spatial / Keyboard Focus Ring */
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
```

### Mandatory 10-Foot & Cross-Device Contrast Rules

1. **NEVER place light `#EEF1FA` text directly on pastel `#A9B8FF` (`--cynthia-periwinkle`) fills.** It washes out from 10 feet away on OLED panels.
2. **All Filled Active Controls & Primary CTAs:** Use `--cynthia-iris` (`#7C6AE6`) background with `--cynthia-pearl` (`#EEF1FA`) text for any active segmented pill, selected navigation tab, active radial/menu selection, toggle switch `ON` track, and primary CTA button across every view and dialog.
3. **Pastel Periwinkle Fills (Optional Secondary Accent):** If `--cynthia-periwinkle` (`#A9B8FF`) is ever used as a solid badge or button fill, pair it strictly with dark `#0D1021` text.
4. **Periwinkle Highlights on Dark Surfaces:** Use `--cynthia-periwinkle` (`#A9B8FF`) on dark `--cynthia-surface-*` backgrounds for active slider tracks/thumbs, numeric readouts, section overlines, keyboard/controller shortcut badges, inline code/URLs, spinners/progress bars, and micro-tags.

## 3. Typography & Local Font Bundling

* **Offline / `file://` Safe Fonts Only:** Bundle subsetted `.woff2` files for `Outfit` (600, 700), `DM Sans` (400, 500, 600), and `Space Grotesk` (500, 700) locally using relative `./` `@font-face` paths. Do **not** rely on external Google Fonts `<link>` CDN tags so air-gapped LAN Smart TVs and local Bridge pages render immediately on cold boot.
* **Universal Role Assignment:**
  * `--cynthia-font-heading` (`Outfit`): All page headings, dialog/drawer headers, section titles, empty-state titles, and active overlay headers.
  * `--cynthia-font-body` (`DM Sans`): All body copy, form labels, input fields, helper descriptions, button labels, list items, and toast/error messages.
  * `--cynthia-font-accent` (`Space Grotesk` with `font-variant-numeric: tabular-nums`): All telemetry/stats HUDs, numeric slider values, PIN/pairing codes, timers, IP/port/protocol labels, keycap/gamepad button chips, and version badges.

## 4. Official Inline Crescent-Play SVG Emblem

Replace **all** legacy brand swirls, placeholder logos, or generic header icons across every navigation bar, breadcrumb pill, radial/overlay hub, boot/loading indicator, and Bridge web header with this lightweight inline SVG emblem.

> **Important:** Scope or parameterize `id="cynthia-crescent-grad"` (e.g., via `useId()` or unique prefix) whenever multiple SVG emblems can mount simultaneously in the same DOM document.

```html
<svg class="cynthia-emblem" viewBox="0 0 32 32" width="20" height="20" fill="none" aria-hidden="true">
  <defs>
    <linearGradient id="cynthia-crescent-grad" x1="4" y1="4" x2="26" y2="28" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#EEF1FA" />
      <stop offset="45%" stop-color="#A9B8FF" />
      <stop offset="100%" stop-color="#7C6AE6" />
    </linearGradient>
  </defs>
  <!-- Outer subtle orbital arc -->
  <path d="M25.5 9.2A12.2 12.2 0 1 1 9.4 5.6" stroke="#7C6AE6" stroke-width="1.5" stroke-linecap="round" opacity="0.65" />
  <!-- Waxing lunar crescent C -->
  <path d="M20.8 25.4A10.2 10.2 0 1 1 20.8 6.6A8.1 8.1 0 1 0 20.8 25.4Z" fill="url(#cynthia-crescent-grad)" />
  <!-- Frosted Moonlight Pearl play prism -->
  <path d="M15.2 11.7C15.2 11.0 16.0 10.6 16.6 11.0L23.4 15.3C24.0 15.6 24.0 16.4 23.4 16.7L16.6 21.0C16.0 21.4 15.2 21.0 15.2 20.3V11.7Z" fill="#EEF1FA" />
</svg>
```

## 5. Universal Component Standards

* **Focus States Everywhere:** Every focusable interactive element across the entire UI (cards, posters, list rows, buttons, inputs, pills, sliders, switches, soft-keyboard keys, and dialog actions) must clearly display `--cynthia-focus-border` (`2px solid #EEF1FA`) paired with `--cynthia-focus-glow` when focused.
* **Fallback Artwork & Placeholder Gradients:** Wherever cover art, host icons, or media thumbnails are absent or loading, render cohesive celestial satin gradients built from `#0D1021`, `#192044`, `#312A6E`, and subtle `#7C6AE6` radial highlights—never mismatched neon cyan/magenta, legacy electric blue, or flat neutral grey blocks.
* **Semantic & Destructive Actions:** Use `--cynthia-danger-bg` (`#351728`), `--cynthia-danger-border`, and `--cynthia-danger-text` (`#FF8FA3`) consistently for all destructive, quit, disconnect, delete, or error-recovery actions across all views and confirmation prompts.
* **Platform Launcher Icons & Splash Screens:**
  * `apps/webos/icon.png` (`80x80`) and `apps/webos/largeIcon.png` (`130x130`) must remain **24-bit opaque RGB PNGs** (`#0D1021` Deep Orbit background, no alpha channel) per LG webOS packaging requirements.
  * Launcher icons on Tizen, webOS, Android TV, and Web must use the **wordmark-free** Crescent-Play emblem.

## 6. Smart TV Hardware & Chromium 79/80 Compatibility Gates (STRICT)

Samsung Tizen 6.5+ and LG webOS 6+ run older embedded Chromium engines (`chrome79`–`chrome85`) over hardware video planes. Violating any rule below breaks layout rendering or degrades 4K60 frame pacing:

1. **NO `backdrop-filter` or `-webkit-backdrop-filter`:** Never use blur filters on any surface. Use high-opacity satin fills (`--cynthia-surface-overlay`: `rgba(13, 16, 33, 0.94)`).
2. **NO Unsupported Modern CSS:** Do not use `inset:` (use explicit `top`/`right`/`bottom`/`left`), `:has()`, `aspect-ratio`, `color-mix()`, `oklch()`, or unflattened native CSS nesting.
3. **NO Native `<select>` Dropdowns:** Embedded Smart TV WebViews render broken or unnavigable OS popups for `<select>`. Always use D-pad accessible custom controls.
4. **Hidden Overlays During Active Stream:** Every closed in-stream overlay, drawer, modal, or HUD MUST resolve to `display: none !important` (not `opacity: 0` or `visibility: hidden`) during active gameplay so the TV's hardware video decoder plane remains completely unobstructed.

## 7. Pre-PR Verification Checklist for UI Changes

1. Run `pnpm typecheck`, `pnpm build`, `pnpm build:wgt`, and `pnpm build:ipk`.
2. Audit compiled bundles to confirm **zero** legacy electric-blue/teal hex codes or forbidden CSS properties remain:
   ```bash
   rg "backdrop-filter|color-mix|oklch|:has\(|aspect-ratio|\binset\s*:" apps/tizen/dist apps/webos/dist
   ```
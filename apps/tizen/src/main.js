// Cynthia-Tizen thin shell entry point (Vite target: chrome80 for Samsung Tizen 6.5–10)
import { applyTizenModeClass } from "./ui/tizen-env.js";

// Flag Samsung Tizen TV (or local Mac ?tizen=1 emulation) synchronously before first paint.
applyTizenModeClass();

import "@cynthia/client-ui/styles.css";

// Retain Chrome 80+ safe Tizen durable storage backend.
import "./legacy/durable-storage.js";

import { mountCynthiaApp } from "@cynthia/client-ui";
import { createTizenPlatformAdapter } from "./tizen-adapter.js";

const tizenAdapter = createTizenPlatformAdapter();

function boot() {
  mountCynthiaApp(tizenAdapter);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot);
} else {
  boot();
}

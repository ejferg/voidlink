// VoidLink-Tizen thin shell entry point (Vite target: chrome80 for Samsung Tizen 6.5–10)
import { applyTizenModeClass } from "./ui/tizen-env.js";

// Flag Samsung Tizen TV (or local Mac ?tizen=1 emulation) synchronously before first paint.
applyTizenModeClass();

import "@voidlink/client-ui/styles.css";

// Retain Chrome 80+ safe Tizen durable storage backend.
import "./legacy/durable-storage.js";

import { mountVoidLinkApp } from "@voidlink/client-ui";
import { createTizenPlatformAdapter } from "./tizen-adapter.js";

const tizenAdapter = createTizenPlatformAdapter();

function boot() {
  mountVoidLinkApp(tizenAdapter);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot);
} else {
  boot();
}

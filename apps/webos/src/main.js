// Cynthia-webOS thin shell entry point (Vite target: chrome79 for LG webOS 6–26)
import { applyWebOsModeClass } from "./webos-env.js";

// Flag LG webOS TV / Smart Monitor (or local Mac ?webos=1 emulation) synchronously before first paint.
applyWebOsModeClass();

import "@cynthia/client-ui/styles.css";

import { mountCynthiaApp } from "@cynthia/client-ui";
import { createWebOsPlatformAdapter } from "./webos-adapter.js";

const webOsAdapter = createWebOsPlatformAdapter();

function boot() {
  mountCynthiaApp(webOsAdapter);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot);
} else {
  boot();
}

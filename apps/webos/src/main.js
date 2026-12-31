// VoidLink-webOS thin shell entry point (Vite target: chrome79 for LG webOS 6–26)
import { applyWebOsModeClass } from "./webos-env.js";

// Flag LG webOS TV / Smart Monitor (or local Mac ?webos=1 emulation) synchronously before first paint.
applyWebOsModeClass();

import "@voidlink/client-ui/styles.css";

import { mountVoidLinkApp } from "@voidlink/client-ui";
import { createWebOsPlatformAdapter } from "./webos-adapter.js";

const webOsAdapter = createWebOsPlatformAdapter();

function boot() {
  mountVoidLinkApp(webOsAdapter);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot);
} else {
  boot();
}

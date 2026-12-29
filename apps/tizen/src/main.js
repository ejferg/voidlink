// VoidLink-Tizen entry point (Vite target: chrome80 for Samsung Tizen 6.5–10)
import { applyTizenModeClass } from "./ui/tizen-env.js";

// Flag Samsung Tizen TV (or local Mac ?tizen=1 emulation) synchronously before first paint.
applyTizenModeClass();

import "./voidlink-ui/styles.css";

// Retain Chrome 80+ safe Tizen storage & HMAC-SHA256 helpers from base client.
import "./legacy/durable-storage.js";
import "./legacy/gateway-auth.js";

// VoidLink-Tizen modular application (Vibepollo Native primary + WS 8000 secondary).
import "./app.js";

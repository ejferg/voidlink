// VoidLink-Tizen entry point (Vite target: chrome85 for Samsung Tizen 6.5–10)
import "./legacy/ui.css";

// Base Monlight-Tizen-WebRtc-Client modules in strict dependency order.
// Milestones 2 & 3 will progressively migrate transport, WebRTC, input, and UI
// into ./transport/, ./webrtc/, ./input/, and ./voidlink-ui/.
import "./legacy/gamepad-input.js";
import "./legacy/gamepad-ui-navigation.js";
import "./legacy/frame-interpolation.js";
import "./legacy/stall-watchdog.js";
import "./legacy/low-latency.js";
import "./legacy/network-link.js";
import "./legacy/stream-latency.js";
import "./legacy/durable-storage.js";
import "./legacy/preferences.js";
import "./legacy/wake-on-lan.js";
import "./legacy/gateway-auth.js";
import "./legacy/gateway-store.js";
import "./legacy/gateway-ipv4.js";
import "./legacy/application-artwork.js";
import "./legacy/update-check.js";
import "./legacy/frame-rate-support.js";
import "./legacy/ui.js";
import "./legacy/app.js";

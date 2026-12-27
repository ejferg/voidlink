// VoidLink-Tizen entry point (Vite target: chrome85 for Samsung Tizen 6.5–10)
import "./legacy/ui.css";
import "./voidlink-ui/styles.css";

// Retain Chrome 85–safe Tizen storage & HMAC-SHA256 helpers from base client.
import "./legacy/durable-storage.js";
import "./legacy/gateway-auth.js";

// VoidLink-Tizen modular application (Vibepollo Native primary + WS 8000 secondary).
import "./app.js";

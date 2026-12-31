/**
 * Shared PlatformAdapter Contract for VoidLink WebRTC Clients
 * (Samsung Tizen, LG webOS, Browser / PWA, and future TV platforms).
 *
 * Strictly Chrome 79/80+ (ES2020) safe with zero platform globals required at import time.
 */

import type { VideoCodec } from "@voidlink/core";

export type ClientPlatformId = "tizen" | "webos" | "web" | "android-tv";

export interface PlatformStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface PlatformStorageKeys {
  hosts: string;
  prefs: string;
  gamepadProfiles: string;
  coverCacheDb: string;
}

export interface PlatformAdapter {
  /** Platform identifier (e.g., "tizen", "webos", "web"). */
  readonly id: ClientPlatformId;

  /** Display application name (e.g., "VoidLink-Tizen", "VoidLink-webOS", "VoidLink"). */
  readonly appName: string;

  /** Console log prefix (e.g., "[VoidLink-Tizen]"). */
  readonly logPrefix: string;

  /** Design system label displayed in the About settings panel. */
  readonly designSystemLabel: string;

  /** Helper copy displayed under Frame Rate in Video settings. */
  readonly fpsHintText: string;

  /** Optional storage key overrides for hosts, settings, gamepad profiles, and cover cache. */
  readonly storageKeys: PlatformStorageKeys;

  /**
   * True when running on a constrained 10-foot Smart TV WebView (or desktop TV emulation).
   * Activates `html.is-tv` hardware compositor fast-path, H.264 default codec, and TV decoder guards.
   */
  isTvMode(): boolean;

  /**
   * True specifically on Samsung Tizen WebView (or `?tizen=1` Mac emulation).
   * Preserves `html.is-tizen` CSS fast-path and Tizen-specific WebRTC capability guards.
   */
  isTizenWebView(): boolean;

  /**
   * Applies root document classes (e.g., `html.is-tv`, `html.is-tizen`, `html.is-webos`)
   * synchronously before first paint.
   */
  applyEnvironmentClasses(): boolean;

  /**
   * Registers platform hardware remote keys or pointer listeners on app startup.
   * May return an optional teardown callback.
   */
  registerHardwareKeys(): void | (() => void);

  /**
   * Returns true if a DOM KeyboardEvent represents the platform's Back / Return key
   * (e.g., Tizen `10009` / `XF86Back`, webOS `461`, desktop `Escape`).
   */
  isBackKeyEvent(event: KeyboardEvent | { key?: string; keyCode?: number } | null | undefined): boolean;

  /**
   * Exits the application using native TV APIs when available.
   * Returns `true` if a native exit was invoked, or `false` to fall back to browser tab close / toast.
   */
  exitApp(): boolean;

  /**
   * Returns the preferred key-value storage backend (e.g., Tizen DurableStorage / localStorage).
   */
  getStorage(): PlatformStorage | null;

  /**
   * Synchronous local RFC1918 `/24` subnet detection (e.g., Tizen `webapis.network`).
   */
  detectLocalSubnetSync(): string;

  /**
   * Asynchronous local RFC1918 `/24` subnet detection fallback (e.g., Tizen `systeminfo`, webOS Luna).
   */
  detectLocalSubnetAsync(timeoutMs?: number): Promise<string>;

  /**
   * Human-readable client device name sent during RFC 8628 QR/PIN pairing.
   */
  getDeviceName(): string;

  /**
   * Default preferred video codec before host capability intersection.
   */
  getDefaultCodec(): VideoCodec;

  /**
   * Optional subscription for TV pointer/cursor visibility toggles (e.g., LG Magic Remote `cursorStateChange`).
   * Returns an unsubscribe function.
   */
  onCursorStateChange(listener: (visible: boolean) => void): () => void;
}

export type PlatformAdapterOverrides = Partial<Omit<PlatformAdapter, "storageKeys">> & {
  storageKeys?: Partial<PlatformStorageKeys>;
};

export const DEFAULT_STORAGE_KEYS: Readonly<PlatformStorageKeys> = Object.freeze({
  hosts: "voidlink_tizen_hosts_v1",
  prefs: "voidlink_tizen_settings_v1",
  gamepadProfiles: "voidlink.tizen.gamepad-profiles.v1",
  coverCacheDb: "voidlink-tizen-cover-cache",
});

export function isDefaultBackKeyEvent(
  event: KeyboardEvent | { key?: string; keyCode?: number } | null | undefined
): boolean {
  if (!event) return false;
  return (
    event.keyCode === 10009 ||
    event.keyCode === 461 ||
    event.keyCode === 27 ||
    event.key === "Escape" ||
    event.key === "XF86Back" ||
    event.key === "GoBack" ||
    event.key === "BrowserBack"
  );
}

/**
 * Builds a complete `PlatformAdapter` by filling any omitted hooks with safe
 * cross-platform defaults.
 */
export function createDefaultPlatformAdapter(
  overrides?: PlatformAdapterOverrides
): PlatformAdapter {
  const ov = overrides || {};
  const id: ClientPlatformId = ov.id || "web";
  const appName = ov.appName || "VoidLink";
  const logPrefix = ov.logPrefix || "[" + appName + "]";
  const designSystemLabel = ov.designSystemLabel || "One UI TV × VoidLink";
  const fpsHintText =
    ov.fpsHintText ||
    "Stream refresh cadence (60 FPS recommended on Smart TVs for lowest WebRTC latency)";

  const storageKeys: PlatformStorageKeys = {
    hosts: (ov.storageKeys && ov.storageKeys.hosts) || DEFAULT_STORAGE_KEYS.hosts,
    prefs: (ov.storageKeys && ov.storageKeys.prefs) || DEFAULT_STORAGE_KEYS.prefs,
    gamepadProfiles:
      (ov.storageKeys && ov.storageKeys.gamepadProfiles) || DEFAULT_STORAGE_KEYS.gamepadProfiles,
    coverCacheDb:
      (ov.storageKeys && ov.storageKeys.coverCacheDb) || DEFAULT_STORAGE_KEYS.coverCacheDb,
  };

  const isTizenWebView =
    typeof ov.isTizenWebView === "function" ? ov.isTizenWebView : () => false;

  const isTvMode =
    typeof ov.isTvMode === "function" ? ov.isTvMode : () => isTizenWebView();

  const applyEnvironmentClasses =
    typeof ov.applyEnvironmentClasses === "function"
      ? ov.applyEnvironmentClasses
      : () => {
          const tvActive = Boolean(isTvMode());
          const tizenActive = Boolean(isTizenWebView());
          if (typeof document !== "undefined" && document.documentElement) {
            document.documentElement.classList.toggle("is-tv", tvActive);
            document.documentElement.classList.toggle("is-tizen", tizenActive);
          }
          return tvActive;
        };

  return {
    id,
    appName,
    logPrefix,
    designSystemLabel,
    fpsHintText,
    storageKeys,
    isTvMode,
    isTizenWebView,
    applyEnvironmentClasses,
    registerHardwareKeys:
      typeof ov.registerHardwareKeys === "function" ? ov.registerHardwareKeys : () => {},
    isBackKeyEvent:
      typeof ov.isBackKeyEvent === "function" ? ov.isBackKeyEvent : isDefaultBackKeyEvent,
    exitApp: typeof ov.exitApp === "function" ? ov.exitApp : () => false,
    getStorage:
      typeof ov.getStorage === "function"
        ? ov.getStorage
        : () => (typeof window !== "undefined" ? window.localStorage : null),
    detectLocalSubnetSync:
      typeof ov.detectLocalSubnetSync === "function" ? ov.detectLocalSubnetSync : () => "",
    detectLocalSubnetAsync:
      typeof ov.detectLocalSubnetAsync === "function"
        ? ov.detectLocalSubnetAsync
        : () => Promise.resolve(""),
    getDeviceName:
      typeof ov.getDeviceName === "function"
        ? ov.getDeviceName
        : () => (isTvMode() ? appName + " TV" : "VoidLink Web Client"),
    getDefaultCodec:
      typeof ov.getDefaultCodec === "function"
        ? ov.getDefaultCodec
        : () => (isTvMode() ? "h264" : "hevc"),
    onCursorStateChange:
      typeof ov.onCursorStateChange === "function"
        ? ov.onCursorStateChange
        : () => () => {},
  };
}

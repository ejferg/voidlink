/**
 * @voidlink/client-ui — Shared 10-foot UI, WebRTC streaming engine, input/gamepad
 * remapping, LAN bridge discovery, and PlatformAdapter contract.
 */

export {
  DEFAULT_STORAGE_KEYS,
  createDefaultPlatformAdapter,
  isDefaultBackKeyEvent,
} from "./platform/index.js";
export type {
  ClientPlatformId,
  PlatformAdapter,
  PlatformAdapterOverrides,
  PlatformStorage,
  PlatformStorageKeys,
} from "./platform/index.js";

export { mountVoidLinkApp } from "./app.js";

export {
  BACKENDS,
  applyBootstrapHost,
  buildCandidateSubnets,
  createCoverCache,
  createHostStore,
  createTransport,
  createVibepolloNativeTransport,
  createWsGatewayTransport,
  extractSubnetFromString,
  loadBootstrapHostFromUrl,
  normalizeHostProfile,
  scanLanForVibepolloBridge,
} from "./transport/index.js";

export {
  PLAYOUT_DELAY_URI,
  applyVideoBitrateFloor,
  createPeerConnectionInstance,
  createStatsMonitor,
  declinePlayoutDelay,
  enforceHevcMainTier,
  ensureH264LevelForResolution,
  getSupportedWebRtcVideoCodecs,
  getVideoRtpCapabilities,
  hasPlayoutDelayExtension,
  minimizeReceiverDelay,
  parseFmtpParam,
  probeLocalVideoCapabilities,
  selectPreferredVideoCodecs,
  separateAudioSync,
} from "./webrtc/index.js";

export {
  LAYOUT_PRESETS,
  LIMELIGHT_BUTTONS,
  LOGICAL_BUTTONS,
  ROW_TOLERANCE_PX,
  WS_GAMEPAD_BUTTONS,
  activeScopeRoot,
  applyDeadzoneRange,
  buildVisualRows,
  clearGamepadFocusClass,
  clonePreset,
  computeStickMouseVelocity,
  createGamepadEngine,
  createGamepadProfileStore,
  createRemoteCollisionGuard,
  createUiGamepadNavigator,
  detectControllerType,
  detectDefaultPresetForId,
  findNextFocusInRows,
  focusElementWithRing,
  isTizenBackEvent,
  isVisibleFocusable,
  moveSpatialFocus,
  normalizeProfile,
  registerTizenRemoteKeys,
} from "./input/index.js";

export {
  PC_SHORTCUTS,
  createGamepadVisualOverlay,
  createPcToolbox,
  createPickerController,
  createQrPairModal,
  createRadialMenu,
  createRemapperModal,
  createVoidLinkToolbox,
  encodeQrMatrix,
  ensureAppShellMounted,
  renderAppShellMarkup,
  renderQrSvg,
  selectRadialSectorFromVector,
  updatePickerTriggerLabel,
} from "./voidlink-ui/index.js";

export { hydrateDataIcons, renderIcon } from "./ui/icons.js";
export { createSettingsNavigator } from "./ui/settings-nav.js";

package com.voidlink.core.webrtc

/**
 * Shared WebRTC engine invariants for VoidLink for Android (`:core-client`).
 */
object WebRtcDefaults {
    /**
     * Required for `PeerConnectionFactory.Options.networkIgnoreMask` so Android
     * VPN/TUN adapters (`tun0` / Tailscale `100.64.0.0/10`) gather direct WireGuard
     * UDP host candidates without DERP relay fallback.
     */
    const val NETWORK_IGNORE_MASK_NONE: Int = 0

    /** Single ordered, zero-retransmit DataChannel label expected by Vibepollo. */
    const val VIBEPOLLO_INPUT_CHANNEL: String = "input"
}

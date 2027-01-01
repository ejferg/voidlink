package com.voidlink.core.webrtc

import java.util.concurrent.atomic.AtomicLong

sealed interface InstantIdrResult {
    data object Sent : InstantIdrResult
    data class Throttled(val retryAfterMs: Long) : InstantIdrResult
    data object ChannelNotOpen : InstantIdrResult
}

/**
 * 1-click Instant IDR (`{"type":"latency_resync"}`) controller over Vibepollo's `"input"`
 * DataChannel with a cooldown guard preventing WAN button-mashing storms.
 */
class InstantIdrController(
    private val minIntervalMs: Long = DEFAULT_MIN_INTERVAL_MS,
    private val clockMs: () -> Long = { System.currentTimeMillis() },
) {
    companion object {
        const val LATENCY_RESYNC_PAYLOAD: String = """{"type":"latency_resync"}"""
        const val DEFAULT_MIN_INTERVAL_MS: Long = 500L
    }

    private val lastSentAtMs = AtomicLong(0L)

    fun trigger(sendJson: (String) -> Boolean): InstantIdrResult {
        val now = clockMs()
        val prev = lastSentAtMs.get()
        val elapsed = now - prev
        if (prev > 0L && elapsed in 0 until minIntervalMs) {
            return InstantIdrResult.Throttled(minIntervalMs - elapsed)
        }
        val sent = sendJson(LATENCY_RESYNC_PAYLOAD)
        if (!sent) {
            return InstantIdrResult.ChannelNotOpen
        }
        lastSentAtMs.set(now)
        return InstantIdrResult.Sent
    }

    fun reset() {
        lastSentAtMs.set(0L)
    }
}

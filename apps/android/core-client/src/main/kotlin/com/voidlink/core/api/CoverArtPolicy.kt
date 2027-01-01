package com.voidlink.core.api

import okhttp3.OkHttpClient

/**
 * Low-RAM cover-art memory & authentication policy shared between `:core-client` and UI
 * modules (`:ui-tv` / future `:ui-mobile`), protecting 2 GB 32-bit Shield Cylinder devices
 * (`<120 MB` release RSS budget).
 */
object CoverArtPolicy {
    /** Downsampled 2:3 TV poster cap (`RGB_565` = ~300 KB/poster vs ~600 KB in `ARGB_8888`). */
    const val POSTER_TARGET_WIDTH_PX: Int = 320
    const val POSTER_TARGET_HEIGHT_PX: Int = 480

    const val LOW_RAM_DEVICE_THRESHOLD_MB: Long = 2_400L
    const val LOW_RAM_MEMORY_CACHE_BYTES: Long = 16L * 1024L * 1024L // 16 MiB
    const val STANDARD_MEMORY_CACHE_BYTES: Long = 24L * 1024L * 1024L // 24 MiB
    const val COVER_DISK_CACHE_BYTES: Long = 32L * 1024L * 1024L // 32 MiB

    fun calculateMemoryCacheBytes(totalDeviceRamMb: Long): Long =
        if (totalDeviceRamMb <= LOW_RAM_DEVICE_THRESHOLD_MB) {
            LOW_RAM_MEMORY_CACHE_BYTES
        } else {
            STANDARD_MEMORY_CACHE_BYTES
        }

    /**
     * Wraps a TOFU-pinned `:47990` [OkHttpClient] so cover-art requests attach the host's
     * `Authorization: Bearer` header without leaking tokens into URLs or logs.
     */
    fun withBearerAuth(
        pinnedClient: OkHttpClient,
        apiTokenProvider: () -> String,
    ): OkHttpClient = pinnedClient.newBuilder()
        .addInterceptor { chain ->
            val token = apiTokenProvider().trim()
            val req = if (token.isNotEmpty()) {
                chain.request().newBuilder()
                    .header("Authorization", "Bearer $token")
                    .build()
            } else {
                chain.request()
            }
            chain.proceed(req)
        }
        .build()
}

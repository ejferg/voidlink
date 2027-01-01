package com.voidlink.uitv.media

import android.app.ActivityManager
import android.content.Context
import android.graphics.Bitmap
import coil3.ImageLoader
import coil3.disk.DiskCache
import coil3.memory.MemoryCache
import coil3.network.okhttp.OkHttpNetworkFetcherFactory
import coil3.request.ImageRequest
import coil3.request.allowHardware
import coil3.request.bitmapConfig
import coil3.size.Precision
import com.voidlink.core.api.CoverArtPolicy
import okhttp3.OkHttpClient
import okio.Path.Companion.toOkioPath
import java.io.File

/**
 * Low-RAM Coil 3 cover-art loader for VoidLink TV (`:ui-tv`).
 *
 * - Fetches authenticated covers directly from `:47990` via the TOFU-pinned OkHttp client.
 * - Decodes downsampled `RGB_565` bitmaps (`320x480` cap) with a strict `16–24 MiB` memory
 *   cache cap for 2 GB 32-bit NVIDIA Shield Cylinder devices.
 * - Provides [evictMemoryCacheForStreaming] to release all poster bitmaps when active
 *   4K60 streaming starts.
 */
class VoidLinkCoverImageLoader(
    context: Context,
    authenticatedTofuClient: OkHttpClient,
) {
    private val appContext: Context = context.applicationContext

    val imageLoader: ImageLoader = buildImageLoader(appContext, authenticatedTofuClient)

    fun buildPosterRequest(coverUrl: String): ImageRequest =
        ImageRequest.Builder(appContext)
            .data(coverUrl)
            .bitmapConfig(Bitmap.Config.RGB_565)
            .allowHardware(false)
            .size(CoverArtPolicy.POSTER_TARGET_WIDTH_PX, CoverArtPolicy.POSTER_TARGET_HEIGHT_PX)
            .precision(Precision.INEXACT)
            .build()

    /** Evicts all in-memory poster bitmaps when active streaming begins (`<120 MB` RSS guardrail). */
    fun evictMemoryCacheForStreaming() {
        imageLoader.memoryCache?.clear()
    }

    fun shutdown() {
        imageLoader.shutdown()
    }

    companion object {
        private fun buildImageLoader(
            context: Context,
            authenticatedTofuClient: OkHttpClient,
        ): ImageLoader {
            val totalRamMb = detectTotalRamMb(context)
            val memCacheBytes = CoverArtPolicy.calculateMemoryCacheBytes(totalRamMb)
            val cacheDir = File(context.cacheDir, "voidlink_covers")

            return ImageLoader.Builder(context)
                .components {
                    add(OkHttpNetworkFetcherFactory(callFactory = { authenticatedTofuClient }))
                }
                .memoryCache {
                    MemoryCache.Builder()
                        .maxSizeBytes(memCacheBytes)
                        .build()
                }
                .diskCache {
                    DiskCache.Builder()
                        .directory(cacheDir.toOkioPath())
                        .maxSizeBytes(CoverArtPolicy.COVER_DISK_CACHE_BYTES)
                        .build()
                }
                .build()
        }

        private fun detectTotalRamMb(context: Context): Long {
            val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
                ?: return CoverArtPolicy.LOW_RAM_DEVICE_THRESHOLD_MB
            val info = ActivityManager.MemoryInfo()
            am.getMemoryInfo(info)
            return info.totalMem / (1024L * 1024L)
        }
    }
}

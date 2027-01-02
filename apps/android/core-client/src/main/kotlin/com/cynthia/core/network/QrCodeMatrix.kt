package com.cynthia.core.network

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/**
 * Zero-dependency ISO/IEC 18004 Byte-mode QR Code Matrix Encoder
 * (Versions 1–10, Error Correction Level M, all 8 masks + 4-rule penalty).
 *
 * Mirrors `packages/client-ui/src/cynthia-ui/qr-svg.js` for `:core-client`
 * without pulling in third-party barcode dependencies.
 */
class QrCodeMatrix(
    val version: Int,
    val size: Int,
    val mask: Int,
    private val modules: Array<BooleanArray>,
) {
    fun isDark(x: Int, y: Int): Boolean =
        y in 0 until size && x in 0 until size && modules[y][x]

    companion object {
        // [version, totalCodewords, ecPerBlock, g1Blocks, g1DataCw, g2Blocks, g2DataCw]
        private val EC_M_TABLE = arrayOf(
            intArrayOf(),
            intArrayOf(1, 26, 10, 1, 16, 0, 0),
            intArrayOf(2, 44, 16, 1, 28, 0, 0),
            intArrayOf(3, 70, 26, 1, 44, 0, 0),
            intArrayOf(4, 100, 18, 2, 32, 0, 0),
            intArrayOf(5, 134, 24, 2, 43, 0, 0),
            intArrayOf(6, 172, 16, 4, 27, 0, 0),
            intArrayOf(7, 196, 18, 4, 31, 0, 0),
            intArrayOf(8, 242, 22, 2, 38, 2, 39),
            intArrayOf(9, 292, 22, 3, 36, 2, 37),
            intArrayOf(10, 346, 26, 4, 43, 1, 44),
        )

        private val ALIGNMENT_POSITIONS = arrayOf(
            intArrayOf(),
            intArrayOf(),
            intArrayOf(6, 18),
            intArrayOf(6, 22),
            intArrayOf(6, 26),
            intArrayOf(6, 30),
            intArrayOf(6, 34),
            intArrayOf(6, 22, 38),
            intArrayOf(6, 24, 42),
            intArrayOf(6, 26, 46),
            intArrayOf(6, 28, 50),
        )

        private val GF_EXP = IntArray(512)
        private val GF_LOG = IntArray(256)

        init {
            var x = 1
            for (i in 0 until 255) {
                GF_EXP[i] = x
                GF_LOG[x] = i
                x = x shl 1
                if ((x and 0x100) != 0) {
                    x = x xor 0x11D
                }
            }
            for (i in 255 until 512) {
                GF_EXP[i] = GF_EXP[i - 255]
            }
        }

        fun encode(text: String): QrCodeMatrix {
            val bytes = text.toByteArray(Charsets.UTF_8)
            val version = selectVersionForBytes(bytes.size)
            val size = version * 4 + 17
            val dataCw = encodeDataCodewords(bytes, version)
            val interleaved = interleaveBlocks(dataCw, version)

            val modules = Array(size) { BooleanArray(size) }
            val isFunc = Array(size) { BooleanArray(size) }
            placeFunctionPatterns(modules, isFunc, size, version)
            placeDataCodewords(modules, isFunc, size, interleaved)

            var bestMask = 0
            var bestPenalty = Int.MAX_VALUE
            for (mask in 0 until 8) {
                applyMask(modules, isFunc, size, mask)
                drawFormatInfo(modules, isFunc, size, mask)
                val penalty = computePenaltyScore(modules, size)
                if (penalty < bestPenalty) {
                    bestPenalty = penalty
                    bestMask = mask
                }
                applyMask(modules, isFunc, size, mask)
            }

            applyMask(modules, isFunc, size, bestMask)
            drawFormatInfo(modules, isFunc, size, bestMask)
            return QrCodeMatrix(version = version, size = size, mask = bestMask, modules = modules)
        }

        private fun gfMul(a: Int, b: Int): Int =
            if (a == 0 || b == 0) 0 else GF_EXP[GF_LOG[a] + GF_LOG[b]]

        private fun rsGeneratorPoly(degree: Int): IntArray {
            var poly = intArrayOf(1)
            for (i in 0 until degree) {
                val next = IntArray(poly.size + 1)
                val factor = GF_EXP[i]
                for (j in poly.indices) {
                    next[j] = next[j] xor poly[j]
                    next[j + 1] = next[j + 1] xor gfMul(poly[j], factor)
                }
                poly = next
            }
            return poly
        }

        private fun rsComputeRemainder(data: IntArray, ecLen: Int): IntArray {
            val gen = rsGeneratorPoly(ecLen)
            val rem = IntArray(ecLen)
            for (b in data) {
                val factor = (b and 0xFF) xor rem[0]
                for (j in 0 until ecLen - 1) {
                    rem[j] = rem[j + 1]
                }
                rem[ecLen - 1] = 0
                if (factor != 0) {
                    for (j in 0 until ecLen) {
                        rem[j] = rem[j] xor gfMul(gen[j + 1], factor)
                    }
                }
            }
            return rem
        }

        private fun selectVersionForBytes(byteLen: Int): Int {
            for (v in 1..10) {
                val entry = EC_M_TABLE[v]
                val dataCw = entry[3] * entry[4] + entry[5] * entry[6]
                val countBits = if (v >= 10) 16 else 8
                val totalBits = 4 + countBits + byteLen * 8
                if (totalBits <= dataCw * 8) return v
            }
            throw IllegalArgumentException("QR payload exceeds Version 10-M capacity ($byteLen bytes).")
        }

        private fun encodeDataCodewords(bytes: ByteArray, version: Int): IntArray {
            val entry = EC_M_TABLE[version]
            val dataCwCap = entry[3] * entry[4] + entry[5] * entry[6]
            val bits = ArrayList<Int>(dataCwCap * 8)

            fun pushBits(value: Int, len: Int) {
                for (i in (len - 1) downTo 0) {
                    bits.add((value ushr i) and 1)
                }
            }

            pushBits(0x4, 4) // Byte mode
            pushBits(bytes.size, if (version >= 10) 16 else 8)
            for (b in bytes) {
                pushBits(b.toInt() and 0xFF, 8)
            }

            val capBits = dataCwCap * 8
            pushBits(0, min(4, capBits - bits.size))
            while (bits.size % 8 != 0) bits.add(0)

            val codewords = ArrayList<Int>(dataCwCap)
            var i = 0
            while (i < bits.size) {
                var cw = 0
                for (j in 0 until 8) {
                    cw = (cw shl 1) or bits[i + j]
                }
                codewords.add(cw)
                i += 8
            }

            var padToggle = 0
            while (codewords.size < dataCwCap) {
                codewords.add(if (padToggle == 0) 0xEC else 0x11)
                padToggle = padToggle xor 1
            }
            return codewords.toIntArray()
        }

        private fun interleaveBlocks(dataCodewords: IntArray, version: Int): IntArray {
            val entry = EC_M_TABLE[version]
            val ecPerBlock = entry[2]
            val g1Blocks = entry[3]
            val g1DataCw = entry[4]
            val g2Blocks = entry[5]
            val g2DataCw = entry[6]

            val dataBlocks = ArrayList<IntArray>(g1Blocks + g2Blocks)
            val ecBlocks = ArrayList<IntArray>(g1Blocks + g2Blocks)
            var offset = 0

            for (i in 0 until g1Blocks) {
                val block = dataCodewords.copyOfRange(offset, offset + g1DataCw)
                offset += g1DataCw
                dataBlocks.add(block)
                ecBlocks.add(rsComputeRemainder(block, ecPerBlock))
            }
            for (i in 0 until g2Blocks) {
                val block = dataCodewords.copyOfRange(offset, offset + g2DataCw)
                offset += g2DataCw
                dataBlocks.add(block)
                ecBlocks.add(rsComputeRemainder(block, ecPerBlock))
            }

            val maxDataLen = max(g1DataCw, g2DataCw)
            val result = ArrayList<Int>(entry[1])
            for (i in 0 until maxDataLen) {
                for (block in dataBlocks) {
                    if (i < block.size) result.add(block[i])
                }
            }
            for (i in 0 until ecPerBlock) {
                for (ec in ecBlocks) {
                    result.add(ec[i])
                }
            }
            return result.toIntArray()
        }

        private fun bchFormatBits(ecLevelBits: Int, maskPattern: Int): Int {
            val data = (ecLevelBits shl 3) or (maskPattern and 7)
            var rem = data shl 10
            for (i in 14 downTo 10) {
                if (((rem ushr i) and 1) != 0) {
                    rem = rem xor (0x537 shl (i - 10))
                }
            }
            return ((data shl 10) or rem) xor 0x5412
        }

        private fun bchVersionBits(version: Int): Int {
            var rem = version shl 12
            for (i in 17 downTo 12) {
                if (((rem ushr i) and 1) != 0) {
                    rem = rem xor (0x1F25 shl (i - 12))
                }
            }
            return (version shl 12) or rem
        }

        private fun setFunc(
            modules: Array<BooleanArray>,
            isFunc: Array<BooleanArray>,
            size: Int,
            x: Int,
            y: Int,
            dark: Boolean,
        ) {
            if (x !in 0 until size || y !in 0 until size) return
            modules[y][x] = dark
            isFunc[y][x] = true
        }

        private fun drawFinder(
            modules: Array<BooleanArray>,
            isFunc: Array<BooleanArray>,
            size: Int,
            cx: Int,
            cy: Int,
        ) {
            for (dy in -4..4) {
                for (dx in -4..4) {
                    val dist = max(abs(dx), abs(dy))
                    setFunc(modules, isFunc, size, cx + dx, cy + dy, dist != 2 && dist != 4)
                }
            }
        }

        private fun drawAlignment(
            modules: Array<BooleanArray>,
            isFunc: Array<BooleanArray>,
            size: Int,
            cx: Int,
            cy: Int,
        ) {
            for (dy in -2..2) {
                for (dx in -2..2) {
                    val dist = max(abs(dx), abs(dy))
                    setFunc(modules, isFunc, size, cx + dx, cy + dy, dist != 1)
                }
            }
        }

        private fun drawFormatInfo(
            modules: Array<BooleanArray>,
            isFunc: Array<BooleanArray>,
            size: Int,
            maskPattern: Int,
        ) {
            val bits = bchFormatBits(0, maskPattern) // EC Level M = 0b00
            for (i in 0..5) setFunc(modules, isFunc, size, 8, i, ((bits ushr i) and 1) != 0)
            setFunc(modules, isFunc, size, 8, 7, ((bits ushr 6) and 1) != 0)
            setFunc(modules, isFunc, size, 8, 8, ((bits ushr 7) and 1) != 0)
            setFunc(modules, isFunc, size, 7, 8, ((bits ushr 8) and 1) != 0)
            for (i in 9 until 15) setFunc(modules, isFunc, size, 14 - i, 8, ((bits ushr i) and 1) != 0)

            for (i in 0 until 8) setFunc(modules, isFunc, size, size - 1 - i, 8, ((bits ushr i) and 1) != 0)
            for (i in 8 until 15) setFunc(modules, isFunc, size, 8, size - 15 + i, ((bits ushr i) and 1) != 0)
            setFunc(modules, isFunc, size, 8, size - 8, true)
        }

        private fun drawVersionInfo(
            modules: Array<BooleanArray>,
            isFunc: Array<BooleanArray>,
            size: Int,
            version: Int,
        ) {
            if (version < 7) return
            val bits = bchVersionBits(version)
            for (i in 0 until 18) {
                val dark = ((bits ushr i) and 1) != 0
                val a = size - 11 + (i % 3)
                val b = i / 3
                setFunc(modules, isFunc, size, a, b, dark)
                setFunc(modules, isFunc, size, b, a, dark)
            }
        }

        private fun placeFunctionPatterns(
            modules: Array<BooleanArray>,
            isFunc: Array<BooleanArray>,
            size: Int,
            version: Int,
        ) {
            for (i in 0 until size) {
                setFunc(modules, isFunc, size, 6, i, i % 2 == 0)
                setFunc(modules, isFunc, size, i, 6, i % 2 == 0)
            }
            drawFinder(modules, isFunc, size, 3, 3)
            drawFinder(modules, isFunc, size, size - 4, 3)
            drawFinder(modules, isFunc, size, 3, size - 4)

            val pos = ALIGNMENT_POSITIONS[version]
            for (i in pos.indices) {
                for (j in pos.indices) {
                    val isCorner = (i == 0 && j == 0) ||
                        (i == 0 && j == pos.lastIndex) ||
                        (i == pos.lastIndex && j == 0)
                    if (!isCorner) {
                        drawAlignment(modules, isFunc, size, pos[i], pos[j])
                    }
                }
            }
            drawFormatInfo(modules, isFunc, size, 0)
            drawVersionInfo(modules, isFunc, size, version)
        }

        private fun placeDataCodewords(
            modules: Array<BooleanArray>,
            isFunc: Array<BooleanArray>,
            size: Int,
            codewords: IntArray,
        ) {
            var bitIdx = 0
            val totalBits = codewords.size * 8
            var right = size - 1
            while (right >= 1) {
                if (right == 6) right = 5
                val upward = ((right + 1) and 2) == 0
                for (vert in 0 until size) {
                    val y = if (upward) size - 1 - vert else vert
                    for (j in 0..1) {
                        val x = right - j
                        if (!isFunc[y][x] && bitIdx < totalBits) {
                            val bit = ((codewords[bitIdx ushr 3] ushr (7 - (bitIdx and 7))) and 1) != 0
                            modules[y][x] = bit
                            bitIdx += 1
                        }
                    }
                }
                right -= 2
            }
        }

        private fun maskBit(maskPattern: Int, x: Int, y: Int): Boolean = when (maskPattern) {
            0 -> (x + y) % 2 == 0
            1 -> y % 2 == 0
            2 -> x % 3 == 0
            3 -> (x + y) % 3 == 0
            4 -> ((y / 2) + (x / 3)) % 2 == 0
            5 -> ((x * y) % 2) + ((x * y) % 3) == 0
            6 -> ((((x * y) % 2) + ((x * y) % 3)) % 2) == 0
            else -> ((((x + y) % 2) + ((x * y) % 3)) % 2) == 0
        }

        private fun applyMask(
            modules: Array<BooleanArray>,
            isFunc: Array<BooleanArray>,
            size: Int,
            maskPattern: Int,
        ) {
            for (y in 0 until size) {
                for (x in 0 until size) {
                    if (!isFunc[y][x] && maskBit(maskPattern, x, y)) {
                        modules[y][x] = !modules[y][x]
                    }
                }
            }
        }

        private fun computePenaltyScore(modules: Array<BooleanArray>, size: Int): Int {
            var score = 0
            // Rule 1
            for (y in 0 until size) {
                var runColor = modules[y][0]
                var runLen = 1
                for (x in 1 until size) {
                    if (modules[y][x] == runColor) {
                        runLen += 1
                    } else {
                        if (runLen >= 5) score += 3 + (runLen - 5)
                        runColor = modules[y][x]
                        runLen = 1
                    }
                }
                if (runLen >= 5) score += 3 + (runLen - 5)
            }
            for (x in 0 until size) {
                var runColor = modules[0][x]
                var runLen = 1
                for (y in 1 until size) {
                    if (modules[y][x] == runColor) {
                        runLen += 1
                    } else {
                        if (runLen >= 5) score += 3 + (runLen - 5)
                        runColor = modules[y][x]
                        runLen = 1
                    }
                }
                if (runLen >= 5) score += 3 + (runLen - 5)
            }
            // Rule 2
            for (y in 0 until size - 1) {
                for (x in 0 until size - 1) {
                    val c = modules[y][x]
                    if (c == modules[y][x + 1] && c == modules[y + 1][x] && c == modules[y + 1][x + 1]) {
                        score += 3
                    }
                }
            }
            // Rule 3
            fun checkPattern(arr: BooleanArray): Int {
                var hits = 0
                for (i in 0..arr.size - 11) {
                    val a = arr[i] && !arr[i + 1] && arr[i + 2] && arr[i + 3] &&
                        arr[i + 4] && !arr[i + 5] && arr[i + 6] &&
                        !arr[i + 7] && !arr[i + 8] && !arr[i + 9] && !arr[i + 10]
                    val b = !arr[i] && !arr[i + 1] && !arr[i + 2] && !arr[i + 3] &&
                        arr[i + 4] && !arr[i + 5] && arr[i + 6] && arr[i + 7] &&
                        arr[i + 8] && !arr[i + 9] && arr[i + 10]
                    if (a || b) hits += 1
                }
                return hits * 40
            }
            val colBuf = BooleanArray(size)
            for (y in 0 until size) score += checkPattern(modules[y])
            for (x in 0 until size) {
                for (y in 0 until size) colBuf[y] = modules[y][x]
                score += checkPattern(colBuf)
            }
            // Rule 4
            var darkCount = 0
            for (y in 0 until size) {
                for (x in 0 until size) {
                    if (modules[y][x]) darkCount += 1
                }
            }
            val total = size * size
            val k = abs(darkCount * 20 - total * 10) / total
            score += k * 10
            return score
        }
    }
}

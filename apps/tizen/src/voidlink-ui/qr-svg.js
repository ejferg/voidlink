/**
 * Zero-dependency, offline ISO/IEC 18004 Byte-mode QR Code SVG Generator
 * (Versions 1-10, Error Correction Level M, all 8 masks + 4-rule penalty).
 *
 * Strictly Chrome 80 / Tizen 6.5 safe (no ES2021+ syntax, no DOM/Canvas deps).
 */

// Error Correction Level M block tables for Versions 1..10:
// [version, totalCodewords, ecPerBlock, g1Blocks, g1DataCw, g2Blocks, g2DataCw]
const EC_M_TABLE = [
  null,
  [1, 26, 10, 1, 16, 0, 0],
  [2, 44, 16, 1, 28, 0, 0],
  [3, 70, 26, 1, 44, 0, 0],
  [4, 100, 18, 2, 32, 0, 0],
  [5, 134, 24, 2, 43, 0, 0],
  [6, 172, 16, 4, 27, 0, 0],
  [7, 196, 18, 4, 31, 0, 0],
  [8, 242, 22, 2, 38, 2, 39],
  [9, 292, 22, 3, 36, 2, 37],
  [10, 346, 26, 4, 43, 1, 44],
];

// Alignment pattern center coordinates for Versions 1..10 (ISO/IEC 18004 Table E.1)
const ALIGNMENT_POSITIONS = [
  [],
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];

// Precomputed GF(256) log/exp tables with primitive polynomial 0x11D
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(function initGaloisTables() {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) {
      x ^= 0x11d;
    }
  }
  for (let i = 255; i < 512; i += 1) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i += 1) {
    const next = new Array(poly.length + 1);
    for (let j = 0; j < next.length; j += 1) next[j] = 0;
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsComputeRemainder(data, ecLen) {
  const gen = rsGeneratorPoly(ecLen);
  const rem = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i += 1) {
    const factor = data[i] ^ rem[0];
    for (let j = 0; j < ecLen - 1; j += 1) {
      rem[j] = rem[j + 1];
    }
    rem[ecLen - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecLen; j += 1) {
        rem[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return rem;
}

function utf8Bytes(str) {
  const s = String(str || "");
  const out = [];
  for (let i = 0; i < s.length; i += 1) {
    let cp = s.charCodeAt(i);
    if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < s.length) {
      const next = s.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        cp = ((cp - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
        i += 1;
      }
    }
    if (cp < 0x80) {
      out.push(cp);
    } else if (cp < 0x800) {
      out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    } else if (cp < 0x10000) {
      out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    } else {
      out.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f)
      );
    }
  }
  return out;
}

function selectVersionForBytes(byteLen) {
  for (let v = 1; v <= 10; v += 1) {
    const entry = EC_M_TABLE[v];
    const dataCw = entry[3] * entry[4] + entry[5] * entry[6];
    const countBits = v >= 10 ? 16 : 8;
    const totalBitsNeeded = 4 + countBits + byteLen * 8;
    if (totalBitsNeeded <= dataCw * 8) {
      return v;
    }
  }
  throw new Error("QR payload exceeds Version 10-M capacity (" + String(byteLen) + " bytes).");
}

function encodeDataCodewords(bytes, version) {
  const entry = EC_M_TABLE[version];
  const dataCwCapacity = entry[3] * entry[4] + entry[5] * entry[6];
  const bits = [];

  const pushBits = function (val, len) {
    for (let i = len - 1; i >= 0; i -= 1) {
      bits.push((val >>> i) & 1);
    }
  };

  // Byte mode indicator (0100)
  pushBits(0x4, 4);
  // Character count indicator (8 bits for V1..9, 16 bits for V10)
  pushBits(bytes.length, version >= 10 ? 16 : 8);
  for (let i = 0; i < bytes.length; i += 1) {
    pushBits(bytes[i], 8);
  }

  // Terminator (up to 4 zero bits)
  const capBits = dataCwCapacity * 8;
  const termLen = Math.min(4, capBits - bits.length);
  pushBits(0, termLen);

  // Align to byte boundary
  while (bits.length % 8 !== 0) {
    bits.push(0);
  }

  const codewords = [];
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j += 1) {
      b = (b << 1) | bits[i + j];
    }
    codewords.push(b);
  }

  // Alternating pad codewords (0xEC, 0x11)
  let padToggle = 0;
  while (codewords.length < dataCwCapacity) {
    codewords.push(padToggle === 0 ? 0xec : 0x11);
    padToggle ^= 1;
  }

  return codewords;
}

function interleaveBlocks(dataCodewords, version) {
  const entry = EC_M_TABLE[version];
  const ecPerBlock = entry[2];
  const g1Blocks = entry[3];
  const g1DataCw = entry[4];
  const g2Blocks = entry[5];
  const g2DataCw = entry[6];

  const dataBlocks = [];
  const ecBlocks = [];
  let offset = 0;

  for (let i = 0; i < g1Blocks; i += 1) {
    const block = dataCodewords.slice(offset, offset + g1DataCw);
    offset += g1DataCw;
    dataBlocks.push(block);
    ecBlocks.push(rsComputeRemainder(block, ecPerBlock));
  }
  for (let i = 0; i < g2Blocks; i += 1) {
    const block = dataCodewords.slice(offset, offset + g2DataCw);
    offset += g2DataCw;
    dataBlocks.push(block);
    ecBlocks.push(rsComputeRemainder(block, ecPerBlock));
  }

  const maxDataLen = Math.max(g1DataCw, g2DataCw);
  const result = [];
  for (let i = 0; i < maxDataLen; i += 1) {
    for (let b = 0; b < dataBlocks.length; b += 1) {
      if (i < dataBlocks[b].length) {
        result.push(dataBlocks[b][i]);
      }
    }
  }
  for (let i = 0; i < ecPerBlock; i += 1) {
    for (let b = 0; b < ecBlocks.length; b += 1) {
      result.push(ecBlocks[b][i]);
    }
  }
  return result;
}

function bchFormatBits(ecLevelBits, maskPattern) {
  // EC Level M = 00 (2 bits), mask = 3 bits -> 5-bit data
  const data = (ecLevelBits << 3) | (maskPattern & 7);
  let rem = data << 10;
  for (let i = 14; i >= 10; i -= 1) {
    if ((rem >>> i) & 1) {
      rem ^= 0x537 << (i - 10);
    }
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function bchVersionBits(version) {
  let rem = version << 12;
  for (let i = 17; i >= 12; i -= 1) {
    if ((rem >>> i) & 1) {
      rem ^= 0x1f25 << (i - 12);
    }
  }
  return (version << 12) | rem;
}

function createMatrix(size) {
  const modules = new Array(size);
  const isFunction = new Array(size);
  for (let y = 0; y < size; y += 1) {
    modules[y] = new Uint8Array(size);
    isFunction[y] = new Uint8Array(size);
  }
  return { size: size, modules: modules, isFunction: isFunction };
}

function setFuncModule(m, x, y, dark) {
  if (x < 0 || y < 0 || x >= m.size || y >= m.size) return;
  m.modules[y][x] = dark ? 1 : 0;
  m.isFunction[y][x] = 1;
}

function drawFinderPattern(m, cx, cy) {
  for (let dy = -4; dy <= 4; dy += 1) {
    for (let dx = -4; dx <= 4; dx += 1) {
      const dist = Math.max(Math.abs(dx), Math.abs(dy));
      const dark = dist !== 2 && dist !== 4;
      setFuncModule(m, cx + dx, cy + dy, dark);
    }
  }
}

function drawAlignmentPattern(m, cx, cy) {
  for (let dy = -2; dy <= 2; dy += 1) {
    for (let dx = -2; dx <= 2; dx += 1) {
      const dist = Math.max(Math.abs(dx), Math.abs(dy));
      setFuncModule(m, cx + dx, cy + dy, dist !== 1);
    }
  }
}

function drawFormatInfo(m, maskPattern) {
  // EC Level M = 0b00
  const bits = bchFormatBits(0, maskPattern);
  const size = m.size;

  // Around top-left finder
  for (let i = 0; i <= 5; i += 1) setFuncModule(m, 8, i, ((bits >>> i) & 1) !== 0);
  setFuncModule(m, 8, 7, ((bits >>> 6) & 1) !== 0);
  setFuncModule(m, 8, 8, ((bits >>> 7) & 1) !== 0);
  setFuncModule(m, 7, 8, ((bits >>> 8) & 1) !== 0);
  for (let i = 9; i < 15; i += 1) setFuncModule(m, 14 - i, 8, ((bits >>> i) & 1) !== 0);

  // Along bottom-left and top-right finders
  for (let i = 0; i < 8; i += 1) setFuncModule(m, size - 1 - i, 8, ((bits >>> i) & 1) !== 0);
  for (let i = 8; i < 15; i += 1) setFuncModule(m, 8, size - 15 + i, ((bits >>> i) & 1) !== 0);
  // Fixed dark module
  setFuncModule(m, 8, size - 8, true);
}

function drawVersionInfo(m, version) {
  if (version < 7) return;
  const bits = bchVersionBits(version);
  const size = m.size;
  for (let i = 0; i < 18; i += 1) {
    const dark = ((bits >>> i) & 1) !== 0;
    const a = size - 11 + (i % 3);
    const b = Math.floor(i / 3);
    setFuncModule(m, a, b, dark);
    setFuncModule(m, b, a, dark);
  }
}

function placeFunctionPatterns(m, version) {
  const size = m.size;

  // Timing patterns
  for (let i = 0; i < size; i += 1) {
    setFuncModule(m, 6, i, i % 2 === 0);
    setFuncModule(m, i, 6, i % 2 === 0);
  }

  // 3 Finder patterns + separators
  drawFinderPattern(m, 3, 3);
  drawFinderPattern(m, size - 4, 3);
  drawFinderPattern(m, 3, size - 4);

  // Alignment patterns (skip corners occupied by finders)
  const pos = ALIGNMENT_POSITIONS[version];
  for (let i = 0; i < pos.length; i += 1) {
    for (let j = 0; j < pos.length; j += 1) {
      const isCorner =
        (i === 0 && j === 0) ||
        (i === 0 && j === pos.length - 1) ||
        (i === pos.length - 1 && j === 0);
      if (!isCorner) {
        drawAlignmentPattern(m, pos[i], pos[j]);
      }
    }
  }

  // Reserve format & version info regions
  drawFormatInfo(m, 0);
  drawVersionInfo(m, version);
}

function placeDataCodewords(m, codewords) {
  const size = m.size;
  let bitIdx = 0;
  const totalBits = codewords.length * 8;

  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert += 1) {
      for (let j = 0; j < 2; j += 1) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (!m.isFunction[y][x] && bitIdx < totalBits) {
          const bit = (codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
          m.modules[y][x] = bit;
          bitIdx += 1;
        }
      }
    }
  }
}

function maskBit(maskPattern, x, y) {
  if (maskPattern === 0) return (x + y) % 2 === 0;
  if (maskPattern === 1) return y % 2 === 0;
  if (maskPattern === 2) return x % 3 === 0;
  if (maskPattern === 3) return (x + y) % 3 === 0;
  if (maskPattern === 4) return (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0;
  if (maskPattern === 5) return ((x * y) % 2) + ((x * y) % 3) === 0;
  if (maskPattern === 6) return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
  return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
}

function applyMask(m, maskPattern) {
  for (let y = 0; y < m.size; y += 1) {
    for (let x = 0; x < m.size; x += 1) {
      if (!m.isFunction[y][x] && maskBit(maskPattern, x, y)) {
        m.modules[y][x] ^= 1;
      }
    }
  }
}

function computePenaltyScore(m) {
  const size = m.size;
  let score = 0;

  // Rule 1: Adjacent modules in row/col with same color (5+ -> 3 + extra)
  for (let y = 0; y < size; y += 1) {
    let runColor = m.modules[y][0];
    let runLen = 1;
    for (let x = 1; x < size; x += 1) {
      if (m.modules[y][x] === runColor) {
        runLen += 1;
      } else {
        if (runLen >= 5) score += 3 + (runLen - 5);
        runColor = m.modules[y][x];
        runLen = 1;
      }
    }
    if (runLen >= 5) score += 3 + (runLen - 5);
  }
  for (let x = 0; x < size; x += 1) {
    let runColor = m.modules[0][x];
    let runLen = 1;
    for (let y = 1; y < size; y += 1) {
      if (m.modules[y][x] === runColor) {
        runLen += 1;
      } else {
        if (runLen >= 5) score += 3 + (runLen - 5);
        runColor = m.modules[y][x];
        runLen = 1;
      }
    }
    if (runLen >= 5) score += 3 + (runLen - 5);
  }

  // Rule 2: 2x2 blocks of same color (+3 each)
  for (let y = 0; y < size - 1; y += 1) {
    for (let x = 0; x < size - 1; x += 1) {
      const c = m.modules[y][x];
      if (c === m.modules[y][x + 1] && c === m.modules[y + 1][x] && c === m.modules[y + 1][x + 1]) {
        score += 3;
      }
    }
  }

  // Rule 3: Finder-like 1:1:3:1:1 patterns with 4 light modules on either side (+40)
  const checkPattern = function (arr) {
    let hits = 0;
    for (let i = 0; i <= arr.length - 11; i += 1) {
      const a =
        arr[i] === 1 && arr[i + 1] === 0 && arr[i + 2] === 1 && arr[i + 3] === 1 &&
        arr[i + 4] === 1 && arr[i + 5] === 0 && arr[i + 6] === 1 &&
        arr[i + 7] === 0 && arr[i + 8] === 0 && arr[i + 9] === 0 && arr[i + 10] === 0;
      const b =
        arr[i] === 0 && arr[i + 1] === 0 && arr[i + 2] === 0 && arr[i + 3] === 0 &&
        arr[i + 4] === 1 && arr[i + 5] === 0 && arr[i + 6] === 1 && arr[i + 7] === 1 &&
        arr[i + 8] === 1 && arr[i + 9] === 0 && arr[i + 10] === 1;
      if (a || b) hits += 1;
    }
    return hits * 40;
  };
  const colBuf = new Uint8Array(size);
  for (let y = 0; y < size; y += 1) {
    score += checkPattern(m.modules[y]);
  }
  for (let x = 0; x < size; x += 1) {
    for (let y = 0; y < size; y += 1) colBuf[y] = m.modules[y][x];
    score += checkPattern(colBuf);
  }

  // Rule 4: Balance of dark vs light modules
  let darkCount = 0;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      darkCount += m.modules[y][x];
    }
  }
  const total = size * size;
  const k = Math.floor(Math.abs(darkCount * 20 - total * 10) / total);
  score += k * 10;
  return score;
}

/**
 * Encodes a UTF-8 string into an ISO/IEC 18004 QR Code matrix (EC Level M).
 * @param {string} text
 * @returns {{ version: number; size: number; mask: number; modules: Uint8Array[] }}
 */
export function encodeQrMatrix(text) {
  const bytes = utf8Bytes(text);
  const version = selectVersionForBytes(bytes.length);
  const size = version * 4 + 17;
  const dataCw = encodeDataCodewords(bytes, version);
  const interleaved = interleaveBlocks(dataCw, version);

  const m = createMatrix(size);
  placeFunctionPatterns(m, version);
  placeDataCodewords(m, interleaved);

  let bestMask = 0;
  let bestPenalty = Infinity;
  for (let mask = 0; mask < 8; mask += 1) {
    applyMask(m, mask);
    drawFormatInfo(m, mask);
    const penalty = computePenaltyScore(m);
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestMask = mask;
    }
    // Revert mask before testing next
    applyMask(m, mask);
  }

  applyMask(m, bestMask);
  drawFormatInfo(m, bestMask);
  return { version: version, size: size, mask: bestMask, modules: m.modules };
}

/**
 * Renders a crisp, single-`<path>` inline SVG QR code with a 4-module quiet zone.
 * @param {string} text
 * @param {{ quietZone?: number; fg?: string; bg?: string; sizePx?: number; label?: string }} [options]
 * @returns {string}
 */
export function renderQrSvg(text, options) {
  const opts = options || {};
  const quiet = typeof opts.quietZone === "number" ? opts.quietZone : 4;
  const fg = opts.fg || "#0B0D12";
  const bg = opts.bg || "#FFFFFF";
  const sizePx = typeof opts.sizePx === "number" ? opts.sizePx : 232;
  const label = opts.label || "Pairing QR code";

  const qr = encodeQrMatrix(text);
  const viewSize = qr.size + quiet * 2;
  const pathParts = [];

  for (let y = 0; y < qr.size; y += 1) {
    const row = qr.modules[y];
    let x = 0;
    while (x < qr.size) {
      if (row[x] === 1) {
        const startX = x;
        while (x < qr.size && row[x] === 1) {
          x += 1;
        }
        const runLen = x - startX;
        pathParts.push(
          "M" +
            String(startX + quiet) +
            " " +
            String(y + quiet) +
            "h" +
            String(runLen) +
            "v1h-" +
            String(runLen) +
            "z"
        );
      } else {
        x += 1;
      }
    }
  }

  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' +
    String(viewSize) +
    " " +
    String(viewSize) +
    '" width="' +
    String(sizePx) +
    '" height="' +
    String(sizePx) +
    '" shape-rendering="crispEdges" role="img" aria-label="' +
    String(label).replace(/"/g, "&quot;") +
    '">' +
    '<rect width="' +
    String(viewSize) +
    '" height="' +
    String(viewSize) +
    '" fill="' +
    bg +
    '"/>' +
    '<path d="' +
    pathParts.join("") +
    '" fill="' +
    fg +
    '"/>' +
    "</svg>"
  );
}

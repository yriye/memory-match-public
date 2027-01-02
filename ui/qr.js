/**
 * 纯 JS 二维码编码器（零 DOM、零依赖）：字节模式（UTF-8）、纠错等级 M、自动版本 1–20
 * （最多 666 字节）、标准 8 掩码评分、格式/版本信息与 4 模块安静区。
 * 算法与数据表结构参考 ISO/IEC 18004 与 Project Nayuki QR Code generator（MIT License）：
 * Copyright © 2022 Project Nayuki. Permission is hereby granted, free of charge, to any
 * person obtaining a copy of this software and associated documentation files (the
 * "Software"), to deal in the Software without restriction, including without limitation
 * the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is furnished to do
 * so, subject to the following conditions: The above copyright notice and this permission
 * notice shall be included in all copies or substantial portions of the Software.
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED,
 * INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A
 * PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT
 * HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF
 * CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE
 * OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 */

export const QR_QUIET_ZONE = 4;
export const QR_MIN_VERSION = 1;
export const QR_MAX_VERSION = 20;
export const QR_ECC_LEVEL = 'M';
export const QR_MAX_BYTES = 666;

/** 纠错等级 M 的每块纠错码字数与块数（索引 0 占位）。 */
const ECC_CODEWORDS_PER_BLOCK_M = Object.freeze([
  -1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26,
]);
const NUM_BLOCKS_M = Object.freeze([
  -1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16,
]);

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) GF_EXP[i] = GF_EXP[i - 255];
})();

const generatorCache = new Map();

/** @param {string} reason */
function fail(reason) {
  return Object.freeze({ ok: false, reason });
}

/** @param {number} a @param {number} b */
function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

/** @param {number} degree */
function rsGenerator(degree) {
  const cached = generatorCache.get(degree);
  if (cached) return cached;
  let gen = [1];
  let root = 1;
  for (let i = 0; i < degree; i += 1) {
    const next = new Array(gen.length + 1).fill(0);
    for (let j = 0; j < gen.length; j += 1) {
      next[j] ^= gen[j];
      next[j + 1] ^= gfMul(gen[j], root);
    }
    gen = next;
    root = gfMul(root, 2);
  }
  generatorCache.set(degree, gen);
  return gen;
}

/**
 * @param {number[]} data
 * @param {number} eccLen
 * @returns {number[]}
 */
function rsRemainder(data, eccLen) {
  const gen = rsGenerator(eccLen);
  const msg = new Uint8Array(data.length + eccLen);
  msg.set(data);
  for (let i = 0; i < data.length; i += 1) {
    const factor = msg[i];
    if (factor === 0) continue;
    for (let j = 1; j <= eccLen; j += 1) msg[i + j] ^= gfMul(gen[j], factor);
  }
  return Array.from(msg.slice(data.length));
}

/** @param {number} version */
function numRawDataModules(version) {
  let result = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const numAlign = Math.floor(version / 7) + 2;
    result -= (25 * numAlign - 10) * numAlign - 55;
    if (version >= 7) result -= 36;
  }
  return result;
}

/** @param {number} version */
function dataCodewordsFor(version) {
  return Math.floor(numRawDataModules(version) / 8)
    - ECC_CODEWORDS_PER_BLOCK_M[version] * NUM_BLOCKS_M[version];
}

/** @param {number} version @returns {number[]} */
function alignmentPositions(version) {
  if (version === 1) return [];
  const numAlign = Math.floor(version / 7) + 2;
  const step = Math.ceil((version * 4 + 4) / (numAlign * 2 - 2)) * 2;
  const size = version * 4 + 17;
  const result = [6];
  for (let pos = size - 7; result.length < numAlign; pos -= step) result.splice(1, 0, pos);
  return result;
}

/** @param {number} x @param {number} i */
function getBit(x, i) {
  return ((x >>> i) & 1) !== 0;
}

/** @param {number} mask @param {number} x @param {number} y */
function maskBit(mask, x, y) {
  switch (mask) {
    case 0: return (x + y) % 2 === 0;
    case 1: return y % 2 === 0;
    case 2: return x % 3 === 0;
    case 3: return (x + y) % 3 === 0;
    case 4: return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
    case 5: return ((x * y) % 2) + ((x * y) % 3) === 0;
    case 6: return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
    case 7: return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
    default: return false;
  }
}

/**
 * 生成最终二维码矩阵（已应用最优掩码与格式/版本信息，不含安静区）。
 * @param {number} version
 * @param {number[]} codewords
 */
function buildMatrix(version, codewords) {
  const size = version * 4 + 17;
  const modules = Array.from({ length: size }, () => new Array(size).fill(false));
  const isFunction = Array.from({ length: size }, () => new Array(size).fill(false));

  /** @param {number} x @param {number} y @param {boolean} dark */
  const setFn = (x, y, dark) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    modules[y][x] = Boolean(dark);
    isFunction[y][x] = true;
  };

  // 时序图案
  for (let i = 0; i < size; i += 1) {
    setFn(6, i, i % 2 === 0);
    setFn(i, 6, i % 2 === 0);
  }

  // 定位图案（含分隔符）
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy += 1) {
      for (let dx = -4; dx <= 4; dx += 1) {
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        setFn(cx + dx, cy + dy, dist !== 2 && dist !== 4);
      }
    }
  }

  // 校正图案
  const align = alignmentPositions(version);
  const numAlign = align.length;
  for (let i = 0; i < numAlign; i += 1) {
    for (let j = 0; j < numAlign; j += 1) {
      if ((i === 0 && j === 0) || (i === 0 && j === numAlign - 1) || (i === numAlign - 1 && j === 0)) continue;
      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) {
          setFn(align[i] + dx, align[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }
      }
    }
  }

  /** @param {number} mask */
  const drawFormatBits = (mask) => {
    // 纠错等级 M 的格式位为 0
    const data = mask;
    let rem = data;
    for (let i = 0; i < 10; i += 1) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const bits = ((data << 10) | rem) ^ 0x5412;
    for (let i = 0; i <= 5; i += 1) setFn(8, i, getBit(bits, i));
    setFn(8, 7, getBit(bits, 6));
    setFn(8, 8, getBit(bits, 7));
    setFn(7, 8, getBit(bits, 8));
    for (let i = 9; i < 15; i += 1) setFn(14 - i, 8, getBit(bits, i));
    for (let i = 0; i < 8; i += 1) setFn(size - 1 - i, 8, getBit(bits, i));
    for (let i = 8; i < 15; i += 1) setFn(8, size - 15 + i, getBit(bits, i));
    setFn(8, size - 8, true);
  };

  // 版本信息（版本 ≥ 7）
  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i += 1) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bits = (version << 12) | rem;
    for (let i = 0; i < 18; i += 1) {
      const bit = getBit(bits, i);
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFn(a, b, bit);
      setFn(b, a, bit);
    }
  }

  // 先占位格式信息区
  drawFormatBits(0);

  // 数据位按 zigzag 填入非功能模块
  let bitIndex = 0;
  const totalBits = codewords.length * 8;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert += 1) {
      for (let j = 0; j < 2; j += 1) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (!isFunction[y][x] && bitIndex < totalBits) {
          const byte = codewords[bitIndex >>> 3];
          modules[y][x] = ((byte >>> (7 - (bitIndex & 7))) & 1) === 1;
          bitIndex += 1;
        }
      }
    }
  }

  /** @param {number} mask */
  const applyMask = (mask) => {
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        if (!isFunction[y][x] && maskBit(mask, x, y)) modules[y][x] = !modules[y][x];
      }
    }
  };

  const getPenalty = () => {
    let result = 0;
    const runPenalty = (/** @type {boolean[]} */ line) => {
      let score = 0;
      let runLength = 1;
      for (let i = 1; i < line.length; i += 1) {
        if (line[i] === line[i - 1]) {
          runLength += 1;
        } else {
          if (runLength >= 5) score += 3 + (runLength - 5);
          runLength = 1;
        }
      }
      if (runLength >= 5) score += 3 + (runLength - 5);
      return score;
    };
    const patternPenalty = (/** @type {boolean[]} */ line) => {
      let score = 0;
      const windows = [
        [true, false, true, true, true, false, true, false, false, false, false],
        [false, false, false, false, true, false, true, true, true, false, true],
      ];
      // 符号外侧的安静区按 4 个浅色模块计入 N3 边界
      const padded = [false, false, false, false, ...line, false, false, false, false];
      for (let i = 0; i + 11 <= padded.length; i += 1) {
        for (const pattern of windows) {
          let match = true;
          for (let k = 0; k < 11; k += 1) {
            if (padded[i + k] !== pattern[k]) {
              match = false;
              break;
            }
          }
          if (match) {
            score += 40;
            break;
          }
        }
      }
      return score;
    };
    for (let y = 0; y < size; y += 1) {
      const row = modules[y];
      result += runPenalty(row);
      result += patternPenalty(row);
    }
    for (let x = 0; x < size; x += 1) {
      const col = [];
      for (let y = 0; y < size; y += 1) col.push(modules[y][x]);
      result += runPenalty(col);
      result += patternPenalty(col);
    }
    for (let y = 0; y < size - 1; y += 1) {
      for (let x = 0; x < size - 1; x += 1) {
        const c = modules[y][x];
        if (c === modules[y][x + 1] && c === modules[y + 1][x] && c === modules[y + 1][x + 1]) result += 3;
      }
    }
    let dark = 0;
    for (const row of modules) for (const cell of row) if (cell) dark += 1;
    const total = size * size;
    result += Math.floor(Math.abs((dark * 100) / total - 50) / 5) * 10;
    return result;
  };

  let bestMask = 0;
  let minPenalty = Infinity;
  for (let mask = 0; mask < 8; mask += 1) {
    applyMask(mask);
    drawFormatBits(mask);
    const penalty = getPenalty();
    if (penalty < minPenalty) {
      minPenalty = penalty;
      bestMask = mask;
    }
    applyMask(mask);
  }
  applyMask(bestMask);
  drawFormatBits(bestMask);
  return { size, mask: bestMask, matrix: modules };
}

/**
 * 生成二维码矩阵与尺寸信息；非法/空/超长输入返回 `{ ok:false, reason }`，不抛错。
 * @param {unknown} text
 * @returns {{ ok: true, version: number, size: number, mask: number, quietZone: number, matrix: boolean[][] } | { ok: false, reason: string }}
 */
export function encodeQr(text) {
  try {
    if (typeof text !== 'string') return fail('bad_text');
    if (text.length === 0) return fail('empty');
    let bytes;
    try {
      bytes = new TextEncoder().encode(text);
    } catch {
      return fail('bad_text');
    }
    if (bytes.length === 0) return fail('empty');

    let version = 0;
    for (let v = QR_MIN_VERSION; v <= QR_MAX_VERSION; v += 1) {
      const capacityBits = dataCodewordsFor(v) * 8 - 4 - (v <= 9 ? 8 : 16);
      if (bytes.length <= Math.floor(capacityBits / 8)) {
        version = v;
        break;
      }
    }
    if (version === 0) return fail('too_long');

    const dataCw = dataCodewordsFor(version);
    const capacityBits = dataCw * 8;
    /** @type {number[]} */
    const bits = [];
    const appendBits = (/** @type {number} */ value, /** @type {number} */ len) => {
      for (let i = len - 1; i >= 0; i -= 1) bits.push((value >>> i) & 1);
    };
    appendBits(0b0100, 4);
    appendBits(bytes.length, version <= 9 ? 8 : 16);
    for (const byte of bytes) appendBits(byte, 8);
    appendBits(0, Math.min(4, capacityBits - bits.length));
    while (bits.length % 8 !== 0) bits.push(0);
    const data = [];
    for (let i = 0; i < bits.length; i += 8) {
      let value = 0;
      for (let j = 0; j < 8; j += 1) value = (value << 1) | bits[i + j];
      data.push(value);
    }
    let pad = 0xec;
    while (data.length < dataCw) {
      data.push(pad);
      pad ^= 0xec ^ 0x11;
    }

    const numBlocks = NUM_BLOCKS_M[version];
    const eccLen = ECC_CODEWORDS_PER_BLOCK_M[version];
    const totalCw = dataCw + eccLen * numBlocks;
    const shortBlockLen = Math.floor(totalCw / numBlocks);
    const numShortBlocks = numBlocks - (totalCw % numBlocks);
    const blocks = [];
    let offset = 0;
    for (let b = 0; b < numBlocks; b += 1) {
      const dataLen = shortBlockLen - eccLen + (b < numShortBlocks ? 0 : 1);
      const blockData = data.slice(offset, offset + dataLen);
      offset += dataLen;
      blocks.push({ data: blockData, ecc: rsRemainder(blockData, eccLen) });
    }
    const codewords = [];
    const maxDataLen = Math.max(...blocks.map((block) => block.data.length));
    for (let i = 0; i < maxDataLen; i += 1) {
      for (const block of blocks) {
        if (i < block.data.length) codewords.push(block.data[i]);
      }
    }
    for (let i = 0; i < eccLen; i += 1) {
      for (const block of blocks) codewords.push(block.ecc[i]);
    }

    const built = buildMatrix(version, codewords);
    const matrix = built.matrix.map((row) => Object.freeze(row.map(Boolean)));
    return Object.freeze({
      ok: true,
      version,
      size: built.size,
      mask: built.mask,
      quietZone: QR_QUIET_ZONE,
      matrix: Object.freeze(matrix),
    });
  } catch {
    return fail('invalid');
  }
}

/** @param {unknown} value */
function normalizeSvgSize(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 256;
  return Math.min(4096, Math.max(32, Math.round(num)));
}

/** @param {unknown} value */
function normalizeSvgLabel(value) {
  return value === undefined || value === null || value === '' ? '二维码' : String(value);
}

/** @param {unknown} value */
function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** @param {boolean[][]} matrix @param {number} quiet */
function matrixPathData(matrix, quiet) {
  let d = '';
  for (let y = 0; y < matrix.length; y += 1) {
    const row = matrix[y];
    for (let x = 0; x < row.length; x += 1) {
      if (row[x]) d += `M${x + quiet} ${y + quiet}h1v1h-1z`;
    }
  }
  return d;
}

/** @param {{ size: number, matrix: boolean[][] }} encoded @param {number} pixelSize @param {string} label */
function svgAttributes(encoded, pixelSize, label) {
  const total = encoded.size + QR_QUIET_ZONE * 2;
  return {
    total,
    d: matrixPathData(encoded.matrix, QR_QUIET_ZONE),
    attrs: [
      ['xmlns', 'http://www.w3.org/2000/svg'],
      ['width', String(pixelSize)],
      ['height', String(pixelSize)],
      ['viewBox', `0 0 ${total} ${total}`],
      ['role', 'img'],
      ['aria-label', label],
      ['shape-rendering', 'crispEdges'],
    ],
  };
}

/**
 * 输出安全静态 SVG 字符串：白色安静区底、纯色模块路径、`role="img"` 与转义后的 `aria-label`，
 * 不嵌入输入文本、脚本或外链；失败返回结构化失败。
 * @param {unknown} text
 * @param {{ size?: number, label?: string }} [options]
 * @returns {{ ok: true, svg: string, version: number, size: number, quietZone: number, pixelSize: number } | { ok: false, reason: string }}
 */
export function qrSvg(text, options = {}) {
  const encoded = encodeQr(text);
  if (!encoded.ok) return encoded;
  const opts = options && typeof options === 'object' ? options : {};
  const pixelSize = normalizeSvgSize(opts.size);
  const label = normalizeSvgLabel(opts.label);
  const spec = svgAttributes(encoded, pixelSize, label);
  const attrs = spec.attrs
    .map(([name, value]) => `${name}="${name === 'aria-label' ? escapeXml(value) : value}"`)
    .join(' ');
  const svg = `<svg ${attrs}><rect width="${spec.total}" height="${spec.total}" fill="#ffffff"/><path fill="#000000" d="${spec.d}"/></svg>`;
  return Object.freeze({
    ok: true,
    svg,
    version: encoded.version,
    size: encoded.size,
    quietZone: QR_QUIET_ZONE,
    pixelSize,
  });
}

/**
 * 用 createElementNS 安全生成 SVG DOM（不经过 innerHTML），供 ui/invite.js 展示辅助使用。
 * @param {any} doc
 * @param {{ size: number, matrix: boolean[][] }} encoded
 * @param {number} pixelSize
 * @param {string} label
 */
export function buildQrSvgElement(doc, encoded, pixelSize, label) {
  if (!doc || typeof doc.createElementNS !== 'function' || !encoded || !Array.isArray(encoded.matrix)) return null;
  try {
    const ns = 'http://www.w3.org/2000/svg';
    const spec = svgAttributes(encoded, normalizeSvgSize(pixelSize), normalizeSvgLabel(label));
    const svg = doc.createElementNS(ns, 'svg');
    for (const [name, value] of spec.attrs) svg.setAttribute(name, value);
    const bg = doc.createElementNS(ns, 'rect');
    bg.setAttribute('width', String(spec.total));
    bg.setAttribute('height', String(spec.total));
    bg.setAttribute('fill', '#ffffff');
    const path = doc.createElementNS(ns, 'path');
    path.setAttribute('fill', '#000000');
    path.setAttribute('d', spec.d);
    svg.appendChild(bg);
    svg.appendChild(path);
    return svg;
  } catch {
    return null;
  }
}

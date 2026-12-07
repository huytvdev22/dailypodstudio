'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

// --- CRC32 lookup table for PNG encoding ---
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Decode an 8-bit non-interlaced RGB/RGBA PNG into raw RGBA bytes.
 */
function decodePng(filePath) {
  const buf = fs.readFileSync(filePath);
  const sig = buf.subarray(0, 8).toString('hex');
  if (sig !== '89504e470d0a1a0a') {
    throw new Error(`Not a valid PNG: ${filePath}`);
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idatChunks = [];

  while (offset < buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const data = buf.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;

    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
      if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6) || interlace !== 0) {
        throw new Error(`Unsupported PNG format: depth=${bitDepth}, colorType=${colorType}, interlace=${interlace}`);
      }
    } else if (type === 'IDAT') {
      idatChunks.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }

  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const rgba = Buffer.alloc(width * height * 4);
  const prevRow = Buffer.alloc(stride);
  const currRow = Buffer.alloc(stride);

  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    const filterType = raw[rowStart];

    for (let i = 0; i < stride; i++) {
      const x = raw[rowStart + 1 + i];
      const a = i >= bpp ? currRow[i - bpp] : 0;
      const b = prevRow[i];
      const c = i >= bpp ? prevRow[i - bpp] : 0;

      let val;
      if (filterType === 0) val = x;
      else if (filterType === 1) val = (x + a) & 0xff;
      else if (filterType === 2) val = (x + b) & 0xff;
      else if (filterType === 3) val = (x + ((a + b) >> 1)) & 0xff;
      else if (filterType === 4) val = (x + paethPredictor(a, b, c)) & 0xff;
      else throw new Error(`Unknown PNG filter type ${filterType} at row ${y}`);

      currRow[i] = val;
    }

    const outRow = y * width * 4;
    if (bpp === 4) {
      currRow.copy(rgba, outRow, 0, stride);
    } else {
      for (let x = 0; x < width; x++) {
        const si = x * 3;
        const di = outRow + x * 4;
        rgba[di] = currRow[si];
        rgba[di + 1] = currRow[si + 1];
        rgba[di + 2] = currRow[si + 2];
        rgba[di + 3] = 255;
      }
    }

    currRow.copy(prevRow);
  }

  return { width, height, rgba };
}

function makeChunk(type, data) {
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePngRgba(width, height, rgba) {
  const signature = Buffer.from('89504e470d0a1a0a', 'hex');

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const dstStart = y * (stride + 1);
    raw[dstStart] = 1; // Sub filter compresses uniform transparent areas well
    const srcStart = y * stride;
    for (let i = 0; i < stride; i++) {
      const left = i >= 4 ? rgba[srcStart + i - 4] : 0;
      raw[dstStart + 1 + i] = (rgba[srcStart + i] - left) & 0xff;
    }
  }

  const compressed = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function isNearWhite(rgba, pixelIdx, minLum = 232, maxChroma = 22) {
  const i = pixelIdx * 4;
  const r = rgba[i];
  const g = rgba[i + 1];
  const b = rgba[i + 2];
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  return mn >= minLum && (mx - mn) <= maxChroma;
}

/**
 * Remove white exterior background via border flood-fill, small pure-white hole cleanup,
 * anti-aliased edge feathering, and isolated speckle removal.
 */
function removeWhiteBackground(width, height, rgba, options = {}) {
  const minLum = options.minLum ?? 232;
  const maxChroma = options.maxChroma ?? 22;
  const maxHolePixels = options.maxHolePixels ?? 4500;
  const minSpecklePixels = options.minSpecklePixels ?? 600;

  const total = width * height;
  const bgMask = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const enqueueIfBg = (idx) => {
    if (bgMask[idx] === 0 && isNearWhite(rgba, idx, minLum, maxChroma)) {
      bgMask[idx] = 1;
      queue[tail++] = idx;
    }
  };

  for (let x = 0; x < width; x++) {
    enqueueIfBg(x);
    enqueueIfBg((height - 1) * width + x);
  }
  for (let y = 0; y < height; y++) {
    enqueueIfBg(y * width);
    enqueueIfBg(y * width + (width - 1));
  }

  // Seed bottom-right corner box to clean subtle gray Gemini watermark on white background margin
  for (let y = Math.max(0, height - 120); y < height; y++) {
    for (let x = Math.max(0, width - 120); x < width; x++) {
      const idx = y * width + x;
      if (bgMask[idx] === 0 && isNearWhite(rgba, idx, 185, 24)) {
        bgMask[idx] = 1;
        queue[tail++] = idx;
      }
    }
  }

  while (head < tail) {
    const idx = queue[head++];
    const x = idx % width;
    const y = (idx - x) / width;

    if (x > 0) enqueueIfBg(idx - 1);
    if (x + 1 < width) enqueueIfBg(idx + 1);
    if (y > 0) enqueueIfBg(idx - width);
    if (y + 1 < height) enqueueIfBg(idx + width);
  }

  // Clear small enclosed pure-white gaps (teapot handle, finger loops) without touching white clothes
  const visitedHole = new Uint8Array(total);
  const holeQueue = new Int32Array(total);
  let clearedHoles = 0;
  for (let idx = 0; idx < total; idx++) {
    if (bgMask[idx] || visitedHole[idx]) continue;
    if (!isNearWhite(rgba, idx, 248, 8)) continue;

    let hHead = 0;
    let hTail = 0;
    visitedHole[idx] = 1;
    holeQueue[hTail++] = idx;

    while (hHead < hTail) {
      const cur = holeQueue[hHead++];
      const x = cur % width;
      const y = (cur - x) / width;
      if (x > 0 && !bgMask[cur - 1] && !visitedHole[cur - 1] && isNearWhite(rgba, cur - 1, 244, 12)) {
        visitedHole[cur - 1] = 1; holeQueue[hTail++] = cur - 1;
      }
      if (x + 1 < width && !bgMask[cur + 1] && !visitedHole[cur + 1] && isNearWhite(rgba, cur + 1, 244, 12)) {
        visitedHole[cur + 1] = 1; holeQueue[hTail++] = cur + 1;
      }
      if (y > 0 && !bgMask[cur - width] && !visitedHole[cur - width] && isNearWhite(rgba, cur - width, 244, 12)) {
        visitedHole[cur - width] = 1; holeQueue[hTail++] = cur - width;
      }
      if (y + 1 < height && !bgMask[cur + width] && !visitedHole[cur + width] && isNearWhite(rgba, cur + width, 244, 12)) {
        visitedHole[cur + width] = 1; holeQueue[hTail++] = cur + width;
      }
    }

    if (hTail > 0 && hTail <= maxHolePixels) {
      for (let k = 0; k < hTail; k++) {
        bgMask[holeQueue[k]] = 1;
      }
      clearedHoles++;
    }
  }

  const out = Buffer.from(rgba);
  let removedPixels = 0;
  for (let idx = 0; idx < total; idx++) {
    if (bgMask[idx]) {
      const i = idx * 4;
      out[i] = 0;
      out[i + 1] = 0;
      out[i + 2] = 0;
      out[i + 3] = 0;
      removedPixels++;
    }
  }

  // Feather 1px fringe bordering transparent background to prevent white jagged halo
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const idx = y * width + x;
      if (bgMask[idx]) continue;
      const touchesBg =
        bgMask[idx - 1] || bgMask[idx + 1] ||
        bgMask[idx - width] || bgMask[idx + width] ||
        bgMask[idx - width - 1] || bgMask[idx - width + 1] ||
        bgMask[idx + width - 1] || bgMask[idx + width + 1];
      if (!touchesBg) continue;

      const i = idx * 4;
      const r = out[i];
      const g = out[i + 1];
      const b = out[i + 2];
      const lum = (r + g + b) / 3;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      if (chroma <= 24 && lum >= 165) {
        const alphaFactor = Math.max(0, Math.min(1, (242 - lum) / 85));
        if (alphaFactor <= 0.05) {
          out[i] = 0; out[i + 1] = 0; out[i + 2] = 0; out[i + 3] = 0;
        } else {
          out[i] = Math.round(r * alphaFactor);
          out[i + 1] = Math.round(g * alphaFactor);
          out[i + 2] = Math.round(b * alphaFactor);
          out[i + 3] = Math.round(255 * alphaFactor);
        }
      }
    }
  }

  // Remove tiny isolated speckles left in the exterior
  const fgVisited = new Uint8Array(total);
  const compQueue = new Int32Array(total);
  let removedSpeckles = 0;
  for (let idx = 0; idx < total; idx++) {
    if (fgVisited[idx] || out[idx * 4 + 3] === 0) continue;
    let cHead = 0;
    let cTail = 0;
    fgVisited[idx] = 1;
    compQueue[cTail++] = idx;
    while (cHead < cTail) {
      const cur = compQueue[cHead++];
      const x = cur % width;
      const y = (cur - x) / width;
      if (x > 0 && !fgVisited[cur - 1] && out[(cur - 1) * 4 + 3] > 0) { fgVisited[cur - 1] = 1; compQueue[cTail++] = cur - 1; }
      if (x + 1 < width && !fgVisited[cur + 1] && out[(cur + 1) * 4 + 3] > 0) { fgVisited[cur + 1] = 1; compQueue[cTail++] = cur + 1; }
      if (y > 0 && !fgVisited[cur - width] && out[(cur - width) * 4 + 3] > 0) { fgVisited[cur - width] = 1; compQueue[cTail++] = cur - width; }
      if (y + 1 < height && !fgVisited[cur + width] && out[(cur + width) * 4 + 3] > 0) { fgVisited[cur + width] = 1; compQueue[cTail++] = cur + width; }
    }
    if (cTail < minSpecklePixels) {
      for (let k = 0; k < cTail; k++) {
        const i = compQueue[k] * 4;
        out[i] = 0; out[i + 1] = 0; out[i + 2] = 0; out[i + 3] = 0;
      }
      removedSpeckles++;
    }
  }

  return { out, removedPixels, clearedHoles, removedSpeckles };
}

/**
 * Remove white background from a PNG file and save transparent RGBA PNG to outputPath.
 */
function removeWhiteBackgroundFile(inputPath, outputPath, options = {}) {
  const t0 = Date.now();
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const img = decodePng(inputPath);
  const res = removeWhiteBackground(img.width, img.height, img.rgba, options);
  const pngBuf = encodePngRgba(img.width, img.height, res.out);
  fs.writeFileSync(outputPath, pngBuf);
  return {
    width: img.width,
    height: img.height,
    removedPixels: res.removedPixels,
    removedPercent: Number(((res.removedPixels / (img.width * img.height)) * 100).toFixed(2)),
    clearedHoles: res.clearedHoles,
    removedSpeckles: res.removedSpeckles,
    outputPath,
    bytes: pngBuf.length,
    elapsedMs: Date.now() - t0,
  };
}

if (require.main === module) {
  const [inputPath, outputPath] = process.argv.slice(2);
  if (!inputPath || !outputPath) {
    console.error('Usage: node png-bg-remove.cjs <input.png> <output.png>');
    process.exit(1);
  }
  console.log(JSON.stringify(removeWhiteBackgroundFile(inputPath, outputPath), null, 2));
}

module.exports = {
  decodePng,
  encodePngRgba,
  removeWhiteBackground,
  removeWhiteBackgroundFile,
};

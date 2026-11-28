/**
 * Pure, zero-dependency animated GIF89a encoder for Antigravity in Chrome.
 *
 * Uses a fast deterministic 256-color global palette (6x6x6 web-safe RGB cube + 40 gray ramp)
 * and standards-compliant variable-width LZW compression so it runs smoothly inside
 * Chrome Extension Service Workers, Side Panels, and Node.js without any external dependencies.
 */

function buildGlobalPalette() {
  const palette = new Uint8Array(256 * 3);
  let idx = 0;

  // 216 colors: 6x6x6 RGB cube
  for (let r = 0; r < 6; r++) {
    for (let g = 0; g < 6; g++) {
      for (let b = 0; b < 6; b++) {
        palette[idx++] = Math.round((r * 255) / 5);
        palette[idx++] = Math.round((g * 255) / 5);
        palette[idx++] = Math.round((b * 255) / 5);
      }
    }
  }

  // 40 grayscale entries (indices 216..255)
  for (let i = 0; i < 40; i++) {
    const v = Math.round(((i + 1) * 255) / 41);
    palette[idx++] = v;
    palette[idx++] = v;
    palette[idx++] = v;
  }

  return palette;
}

const GLOBAL_PALETTE = buildGlobalPalette();

function quantizeRgbaToIndices(rgba, width, height) {
  const pixelCount = width * height;
  const indices = new Uint8Array(pixelCount);

  for (let i = 0, p = 0; i < pixelCount; i++, p += 4) {
    const r = rgba[p];
    const g = rgba[p + 1];
    const b = rgba[p + 2];

    // Check if near-grayscale for sharper UI text rendering
    const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
    const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
    if (maxC - minC <= 10 && maxC > 8 && maxC < 247) {
      const gray = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
      const gi = Math.max(0, Math.min(39, Math.round((gray * 41) / 255) - 1));
      indices[i] = 216 + gi;
    } else {
      const ri = Math.round((r * 5) / 255);
      const gi = Math.round((g * 5) / 255);
      const bi = Math.round((b * 5) / 255);
      indices[i] = ri * 36 + gi * 6 + bi;
    }
  }

  return indices;
}

function lzwEncode(indices, minCodeSize = 8) {
  const clearCode = 1 << minCodeSize;
  const eoiCode = clearCode + 1;
  const outBytes = [];

  let bitBuf = 0;
  let bitCount = 0;

  const emitCode = (code, size) => {
    bitBuf |= code << bitCount;
    bitCount += size;
    while (bitCount >= 8) {
      outBytes.push(bitBuf & 0xff);
      bitBuf >>= 8;
      bitCount -= 8;
    }
  };

  // Use flat hash table for speed (max 4096 entries)
  let dict = new Map();
  let nextCode = eoiCode + 1;
  let codeSize = minCodeSize + 1;

  const resetDict = () => {
    dict = new Map();
    nextCode = eoiCode + 1;
    codeSize = minCodeSize + 1;
  };

  emitCode(clearCode, codeSize);

  if (indices.length > 0) {
    let prefix = indices[0];

    for (let i = 1; i < indices.length; i++) {
      const k = indices[i];
      const key = (prefix << 8) | k;
      const found = dict.get(key);

      if (found !== undefined) {
        prefix = found;
      } else {
        emitCode(prefix, codeSize);

        if (nextCode < 4096) {
          dict.set(key, nextCode++);
          if (nextCode > (1 << codeSize) && codeSize < 12) {
            codeSize++;
          }
        } else {
          emitCode(clearCode, codeSize);
          resetDict();
        }
        prefix = k;
      }
    }

    emitCode(prefix, codeSize);
  }

  emitCode(eoiCode, codeSize);
  if (bitCount > 0) {
    outBytes.push(bitBuf & 0xff);
  }

  return outBytes;
}

/**
 * Encodes an array of RGBA frames into a GIF89a Uint8Array.
 *
 * @param {Array<{ rgba: Uint8ClampedArray|Uint8Array, delayMs?: number }>} frames
 * @param {number} width
 * @param {number} height
 * @returns {Uint8Array}
 */
export function encodeAnimatedGif(frames, width, height) {
  if (!frames || frames.length === 0) {
    throw new Error('Cannot encode GIF with zero frames.');
  }

  const chunks = [];
  const pushBytes = (...bytes) => chunks.push(Uint8Array.from(bytes));
  const pushU16 = (v) => chunks.push(Uint8Array.from([v & 0xff, (v >> 8) & 0xff]));

  // Header: GIF89a
  chunks.push(Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]));

  // Logical Screen Descriptor
  pushU16(width);
  pushU16(height);
  // Packed: GCT flag=1, ColorRes=7 (8-bit), Sort=0, Size of GCT=7 (2^(7+1)=256) -> 0xF7
  pushBytes(0xf7, 0x00, 0x00);

  // Global Color Table (256 * 3 bytes)
  chunks.push(GLOBAL_PALETTE);

  // NETSCAPE 2.0 Application Extension (infinite loop)
  pushBytes(
    0x21, 0xff, 0x0b,
    0x4e, 0x45, 0x54, 0x53, 0x43, 0x41, 0x50, 0x45, 0x32, 0x2e, 0x30,
    0x03, 0x01, 0x00, 0x00, 0x00
  );

  for (const frame of frames) {
    const delayCs = Math.max(2, Math.round((frame.delayMs || 650) / 10));

    // Graphic Control Extension
    pushBytes(0x21, 0xf9, 0x04, 0x04);
    pushU16(delayCs);
    pushBytes(0x00, 0x00);

    // Image Descriptor
    pushBytes(0x2c);
    pushU16(0); // left
    pushU16(0); // top
    pushU16(width);
    pushU16(height);
    pushBytes(0x00); // no local color table, not interlaced

    // Image Data
    const minCodeSize = 8;
    pushBytes(minCodeSize);
    const indices = quantizeRgbaToIndices(frame.rgba, width, height);
    const lzwBytes = lzwEncode(indices, minCodeSize);

    // Sub-blocks (max 255 bytes each)
    for (let offset = 0; offset < lzwBytes.length; offset += 255) {
      const size = Math.min(255, lzwBytes.length - offset);
      const block = new Uint8Array(1 + size);
      block[0] = size;
      for (let j = 0; j < size; j++) {
        block[1 + j] = lzwBytes[offset + j];
      }
      chunks.push(block);
    }

    // Block terminator
    pushBytes(0x00);
  }

  // Trailer
  pushBytes(0x3b);

  // Concatenate
  const totalLength = chunks.reduce((sum, c) => sum + c.length, 0);
  const result = new Uint8Array(totalLength);
  let pos = 0;
  for (const c of chunks) {
    result.set(c, pos);
    pos += c.length;
  }
  return result;
}

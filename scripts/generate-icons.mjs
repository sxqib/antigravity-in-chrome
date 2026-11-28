/**
 * Minimalist icon generator for Antigravity in Chrome (16x16, 48x48, 128x128).
 * Matte warm-obsidian squircle with crisp alabaster chevron and subtle terracotta focal dot.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + width * 4);
    raw[rowStart] = 0;
    rgba.copy(raw, rowStart + 1, y * width * 4, (y + 1) * width * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function renderIcon(size) {
  const buf = Buffer.alloc(size * size * 4);
  const r = size * 0.24;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const nx = (x + 0.5) / size;
      const ny = (y + 0.5) / size;

      const dx = Math.max(Math.abs(x + 0.5 - size / 2) - (size / 2 - r), 0);
      const dy = Math.max(Math.abs(y + 0.5 - size / 2) - (size / 2 - r), 0);
      const dist = Math.hypot(dx, dy) - r;
      if (dist > 0.6) {
        buf[idx + 3] = 0;
        continue;
      }

      // Matte warm obsidian (#1a1917 -> #141312)
      const grad = ny * 0.5;
      let cr = Math.round(28 - grad * 8);
      let cg = Math.round(27 - grad * 8);
      let cb = Math.round(25 - grad * 7);
      let ca = dist > -0.6 ? Math.round(((0.6 - dist) / 1.2) * 255) : 255;

      // Subtle top inner rim highlight
      if (dist > -1.8 && dist <= -0.5) {
        cr += 16;
        cg += 16;
        cb += 15;
      }

      // Alabaster geometric chevron "A"
      const apexX = 0.5;
      const apexY = 0.20;
      const baseY = 0.78;
      if (ny >= apexY && ny <= baseY) {
        const progress = (ny - apexY) / (baseY - apexY);
        const outerHalf = progress * 0.30;
        const stroke = 0.092;
        const absX = Math.abs(nx - apexX);
        if (absX <= outerHalf + stroke * 0.45 && absX >= outerHalf - stroke * 0.72) {
          cr = 243;
          cg = 242;
          cb = 238;
        }
      }

      // Refined warm terracotta dot (#d97757)
      const dotDist = Math.hypot(nx - 0.5, ny - 0.72);
      if (dotDist <= 0.082) {
        cr = 217;
        cg = 119;
        cb = 87;
      }

      buf[idx] = cr;
      buf[idx + 1] = cg;
      buf[idx + 2] = cb;
      buf[idx + 3] = ca;
    }
  }

  return encodePng(size, size, buf);
}

const outDir = path.resolve(import.meta.dirname, '..', 'extension', 'icons');
await fs.mkdir(outDir, { recursive: true });
for (const size of [16, 48, 128]) {
  await fs.writeFile(path.join(outDir, `icon${size}.png`), renderIcon(size));
}
console.log('Generated minimalist obsidian icons (16, 48, 128) in', outDir);

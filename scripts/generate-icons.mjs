/**
 * Zero-dependency PNG icon generator for Antigravity in Chrome (16x16, 48x48, 128x128).
 * Renders the Antigravity Desktop 2.0 cool-carbon squircle (#121317 -> #1E2028)
 * with the smooth floating Antigravity curved arch in luminous #3186FF + subtle prism glow.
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

// Sample the cubic Bezier polygon for the Antigravity curved arch in 0..1 normalized space
function cubic(p0, p1, p2, p3, t) {
  const mt = 1 - t;
  return (
    mt * mt * mt * p0 +
    3 * mt * mt * t * p1 +
    3 * mt * t * t * p2 +
    t * t * t * p3
  );
}

function buildArchPolygon() {
  const segs = [
    [[92.5, 94.8], [97.1, 98.2], [103.8, 95.9], [97.6, 89.7]],
    [[97.6, 89.7], [79.1, 71.7], [83.0, 28.0], [64.0, 28.0]],
    [[64.0, 28.0], [45.0, 28.0], [48.9, 71.7], [30.4, 89.7]],
    [[30.4, 89.7], [23.8, 96.3], [30.9, 98.2], [35.5, 94.8]],
    [[35.5, 94.8], [52.4, 83.2], [51.3, 64.2], [64.0, 64.2]],
    [[64.0, 64.2], [76.7, 64.2], [75.6, 83.2], [92.5, 94.8]],
  ];
  const pts = [];
  const steps = 28;
  for (const [a, b, c, d] of segs) {
    for (let i = 0; i < steps; i++) {
      const t = i / steps;
      pts.push([cubic(a[0], b[0], c[0], d[0], t) / 128, cubic(a[1], b[1], c[1], d[1], t) / 128]);
    }
  }
  return pts;
}

const ARCH_POLY = buildArchPolygon();

function pointInPoly(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0];
    const yi = poly[i][1];
    const xj = poly[j][0];
    const yj = poly[j][1];
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function renderIcon(size) {
  const buf = Buffer.alloc(size * size * 4);
  const r = size * 0.24;
  const ss = 4; // 4x4 supersampling for crisp edges at 16px, 48px, 128px

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const dx = Math.max(Math.abs(x + 0.5 - size / 2) - (size / 2 - r), 0);
      const dy = Math.max(Math.abs(y + 0.5 - size / 2) - (size / 2 - r), 0);
      const dist = Math.hypot(dx, dy) - r;
      if (dist > 0.65) {
        buf[idx + 3] = 0;
        continue;
      }

      const nx = (x + 0.5) / size;
      const ny = (y + 0.5) / size;
      const bgT = (nx + ny) * 0.5;
      // Antigravity Desktop cool-carbon squircle (#1E2028 -> #121317)
      let bgR = 30 + (18 - 30) * bgT;
      let bgG = 32 + (19 - 32) * bgT;
      let bgB = 40 + (23 - 40) * bgT;

      // Subtle cool rim highlight
      if (dist > -1.7 && dist <= -0.45) {
        bgR += 24;
        bgG += 26;
        bgB += 32;
      }

      // Supersample arch coverage
      let hits = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const px = (x + (sx + 0.5) / ss) / size;
          const py = (y + (sy + 0.5) / ss) / size;
          if (pointInPoly(px, py, ARCH_POLY)) hits++;
        }
      }
      const cov = hits / (ss * ss);

      // Antigravity Blue (#1A73E8 -> #3186FF -> #8AB4F8) + subtle prism highlights
      const diag = Math.max(0, Math.min(1, (nx * 0.65 + (1 - ny) * 0.65 - 0.15)));
      let aR = 26 + (120 - 26) * diag;
      let aG = 115 + (182 - 115) * diag;
      let aB = 232 + (255 - 232) * diag;

      // Soft emerald tint on upper-left shoulder
      const dGreen = Math.hypot(nx - 0.34, ny - 0.44);
      const wGreen = Math.max(0, 1 - dGreen / 0.36) * 0.35;
      aR = aR * (1 - wGreen) + 0 * wGreen;
      aG = aG * (1 - wGreen) + 195 * wGreen;
      aB = aB * (1 - wGreen) + 115 * wGreen;

      // Soft warm gold tint on upper-right shoulder
      const dGold = Math.hypot(nx - 0.68, ny - 0.36);
      const wGold = Math.max(0, 1 - dGold / 0.34) * 0.30;
      aR = aR * (1 - wGold) + 251 * wGold;
      aG = aG * (1 - wGold) + 188 * wGold;
      aB = aB * (1 - wGold) + 4 * wGold;

      const outR = Math.round(bgR * (1 - cov) + aR * cov);
      const outG = Math.round(bgG * (1 - cov) + aG * cov);
      const outB = Math.round(bgB * (1 - cov) + aB * cov);
      const outA = dist > -0.65 ? Math.round(((0.65 - dist) / 1.3) * 255) : 255;

      buf[idx] = Math.min(255, Math.max(0, outR));
      buf[idx + 1] = Math.min(255, Math.max(0, outG));
      buf[idx + 2] = Math.min(255, Math.max(0, outB));
      buf[idx + 3] = Math.min(255, Math.max(0, outA));
    }
  }

  return encodePng(size, size, buf);
}

const outDir = path.resolve(import.meta.dirname, '..', 'extension', 'icons');
await fs.mkdir(outDir, { recursive: true });
for (const size of [16, 48, 128]) {
  await fs.writeFile(path.join(outDir, `icon${size}.png`), renderIcon(size));
}
console.log('Generated Antigravity Desktop 2.0 icons (16, 48, 128) in', outDir);

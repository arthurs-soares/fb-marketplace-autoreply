import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync, inflateSync } from 'node:zlib';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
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

/** Decode an 8-bit non-interlaced RGB or RGBA PNG buffer into RGBA pixel data. */
function decodePng(buffer) {
  if (!buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error('Invalid PNG signature in icon-master.png');
  }

  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks = [];

  let offset = 8;
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;

    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6) || data[12] !== 0) {
        throw new Error(`Unsupported PNG format: depth=${bitDepth}, colorType=${colorType}`);
      }
    } else if (type === 'IDAT') {
      idatChunks.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }

  const channels = colorType === 6 ? 4 : 3;
  const stride = width * channels;
  const raw = inflateSync(Buffer.concat(idatChunks));
  const decoded = new Uint8Array(width * height * channels);

  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const srcRow = y * (stride + 1) + 1;
    const dstRow = y * stride;
    const prevRow = (y - 1) * stride;

    for (let x = 0; x < stride; x++) {
      const val = raw[srcRow + x];
      const a = x >= channels ? decoded[dstRow + x - channels] : 0;
      const b = y > 0 ? decoded[prevRow + x] : 0;
      const c = y > 0 && x >= channels ? decoded[prevRow + x - channels] : 0;

      let out = val;
      if (filter === 1) out = (val + a) & 0xff;
      else if (filter === 2) out = (val + b) & 0xff;
      else if (filter === 3) out = (val + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) out = (val + paethPredictor(a, b, c)) & 0xff;
      decoded[dstRow + x] = out;
    }
  }

  if (channels === 4) {
    return { width, height, rgba: decoded };
  }

  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0, j = 0; i < decoded.length; i += 3, j += 4) {
    rgba[j] = decoded[i];
    rgba[j + 1] = decoded[i + 1];
    rgba[j + 2] = decoded[i + 2];
    rgba[j + 3] = 255;
  }
  return { width, height, rgba };
}

/** Apply an anti-aliased rounded-square alpha mask to RGBA pixels in place. */
function applyRoundedMask(rgba, width, height, cornerRatio = 0.22) {
  const cx = width / 2;
  const cy = height / 2;
  const r = Math.min(width, height) * cornerRatio;
  const hx = cx - r;
  const hy = cy - r;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const qx = Math.abs(x + 0.5 - cx) - hx;
      const qy = Math.abs(y + 0.5 - cy) - hy;
      const dist = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
      const coverage = Math.max(0, Math.min(1, 0.5 - dist));
      const idx = (y * width + x) * 4 + 3;
      rgba[idx] = Math.round(rgba[idx] * coverage);
    }
  }
}

/** Downsample RGBA image using fractional box/area averaging in premultiplied alpha space. */
function downsampleRgba(src, srcW, srcH, dstSize) {
  const dst = new Uint8Array(dstSize * dstSize * 4);
  const scaleX = srcW / dstSize;
  const scaleY = srcH / dstSize;

  for (let dy = 0; dy < dstSize; dy++) {
    const sy0 = dy * scaleY;
    const sy1 = (dy + 1) * scaleY;
    const yStart = Math.floor(sy0);
    const yEnd = Math.min(srcH - 1, Math.ceil(sy1) - 1);

    for (let dx = 0; dx < dstSize; dx++) {
      const sx0 = dx * scaleX;
      const sx1 = (dx + 1) * scaleX;
      const xStart = Math.floor(sx0);
      const xEnd = Math.min(srcW - 1, Math.ceil(sx1) - 1);

      let totalWeight = 0;
      let rAcc = 0;
      let gAcc = 0;
      let bAcc = 0;
      let aAcc = 0;

      for (let sy = yStart; sy <= yEnd; sy++) {
        const wy = Math.min(sy + 1, sy1) - Math.max(sy, sy0);
        for (let sx = xStart; sx <= xEnd; sx++) {
          const wx = Math.min(sx + 1, sx1) - Math.max(sx, sx0);
          const w = wx * wy;
          const idx = (sy * srcW + sx) * 4;
          const a = src[idx + 3] / 255;

          rAcc += src[idx] * a * w;
          gAcc += src[idx + 1] * a * w;
          bAcc += src[idx + 2] * a * w;
          aAcc += a * w;
          totalWeight += w;
        }
      }

      const outIdx = (dy * dstSize + dx) * 4;
      const alpha = totalWeight > 0 ? aAcc / totalWeight : 0;
      if (alpha > 1e-6 && aAcc > 0) {
        dst[outIdx] = Math.min(255, Math.round(rAcc / aAcc));
        dst[outIdx + 1] = Math.min(255, Math.round(gAcc / aAcc));
        dst[outIdx + 2] = Math.min(255, Math.round(bAcc / aAcc));
        dst[outIdx + 3] = Math.min(255, Math.round(alpha * 255));
      }
    }
  }

  return dst;
}

function encodePng(rgba, width, height) {
  const raw = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (width * 4 + 1);
    raw[rowStart] = 0; // filter None
    Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(raw, rowStart + 1);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    PNG_SIGNATURE,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', deflateSync(raw, { level: 9 })),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

const masterPath = resolve(__dirname, 'icon-master.png');
const { width, height, rgba } = decodePng(readFileSync(masterPath));
applyRoundedMask(rgba, width, height, 0.22);

const outDir = resolve(process.cwd(), 'public', 'icons');
mkdirSync(outDir, { recursive: true });
for (const size of [16, 24, 32, 48, 128]) {
  const resized = downsampleRgba(rgba, width, height, size);
  writeFileSync(resolve(outDir, `icon-${size}.png`), encodePng(resized, size, size));
}
console.log('Generated extension icons (16, 24, 32, 48, 128) in public/icons/ from scripts/icon-master.png');

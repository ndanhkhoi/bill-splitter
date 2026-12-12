// Vẽ mã QR thành PNG màu bằng code thuần, chạy được trên Node, Cloudflare Workers và trình duyệt
// (chỉ cần CompressionStream), không phụ thuộc canvas hay thư viện native.
import { parseLogo } from './bank-logo.js';
import { qrShapes, type QrLogo, type Shape } from './qr-art.js';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** Nén zlib, dùng cho PNG và PDF. */
export async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Response(data as Uint8Array<ArrayBuffer>).body!.pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function contains(shape: Shape, x: number, y: number): boolean {
  if (shape.kind === 'poly') {
    let inside = false;
    const { points } = shape;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const [xi, yi] = points[i];
      const [xj, yj] = points[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  const dx = x - shape.x;
  const dy = y - shape.y;
  if (dx < 0 || dy < 0 || dx >= shape.w || dy >= shape.h) return false;
  const left = dx < shape.w / 2;
  const top = dy < shape.h / 2;
  const r = shape.r[top ? (left ? 0 : 1) : left ? 3 : 2];
  const ox = r - (left ? dx : shape.w - dx);
  const oy = r - (top ? dy : shape.h - dy);
  return ox <= 0 || oy <= 0 || ox * ox + oy * oy <= r * r;
}

function bounds(shape: Shape): [number, number, number, number] {
  if (shape.kind === 'rect') return [shape.x, shape.y, shape.x + shape.w, shape.y + shape.h];
  const xs = shape.points.map((p) => p[0]);
  const ys = shape.points.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/** Số mẫu mỗi chiều trong một điểm ảnh, để mép cong không bị răng cưa. */
const SAMPLES = 3;

function paint(pixels: Uint8Array, size: number, shape: Shape, scale: number, margin: number): void {
  const rgb = [1, 3, 5].map((i) => parseInt(shape.color.slice(i, i + 2), 16));
  const [x0, y0, x1, y1] = bounds(shape).map((v) => (v + margin) * scale);
  for (let y = Math.floor(y0); y < Math.ceil(y1); y++) {
    for (let x = Math.floor(x0); x < Math.ceil(x1); x++) {
      let hits = 0;
      for (let s = 0; s < SAMPLES * SAMPLES; s++) {
        const sx = x + ((s % SAMPLES) + 0.5) / SAMPLES;
        const sy = y + (Math.floor(s / SAMPLES) + 0.5) / SAMPLES;
        if (contains(shape, sx / scale - margin, sy / scale - margin)) hits++;
      }
      if (!hits) continue;
      const alpha = hits / (SAMPLES * SAMPLES);
      const at = y * (size * 3 + 1) + 1 + x * 3;
      for (let i = 0; i < 3; i++) pixels[at + i] = Math.round(pixels[at + i] * (1 - alpha) + rgb[i] * alpha);
    }
  }
}

/** Đặt logo ngân hàng vào ảnh, mỗi điểm lấy trung bình vùng tương ứng của logo. */
async function paintLogo(pixels: Uint8Array, size: number, logo: QrLogo, scale: number, margin: number): Promise<void> {
  const { size: source, palette, data } = parseLogo(logo.png);
  const stream = new Response(data as Uint8Array<ArrayBuffer>).body!.pipeThrough(new DecompressionStream('deflate'));
  const indexes = new Uint8Array(await new Response(stream).arrayBuffer());
  const width = Math.round(logo.size * scale);
  const left = Math.round((logo.x + margin) * scale);
  const top = Math.round((logo.y + margin) * scale);
  const step = source / width;
  for (let y = 0; y < width; y++) {
    for (let x = 0; x < width; x++) {
      const sum = [0, 0, 0];
      for (let s = 0; s < SAMPLES * SAMPLES; s++) {
        const sx = Math.floor((x + ((s % SAMPLES) + 0.5) / SAMPLES) * step);
        const sy = Math.floor((y + (Math.floor(s / SAMPLES) + 0.5) / SAMPLES) * step);
        const color = indexes[sy * (source + 1) + 1 + sx] * 3;
        for (let i = 0; i < 3; i++) sum[i] += palette[color + i];
      }
      const at = (top + y) * (size * 3 + 1) + 1 + (left + x) * 3;
      for (let i = 0; i < 3; i++) pixels[at + i] = Math.round(sum[i] / (SAMPLES * SAMPLES));
    }
  }
}

/** Ảnh QR dạng PNG, có viền trắng 4 ô theo chuẩn. */
export async function qrPng(payload: string, { scale = 10, margin = 4 } = {}): Promise<Uint8Array> {
  const { size: modules, shapes, logo } = qrShapes(payload);
  const size = (modules + margin * 2) * scale;
  const raw = new Uint8Array((size * 3 + 1) * size).fill(0xff);
  for (let y = 0; y < size; y++) raw[y * (size * 3 + 1)] = 0; // filter: none
  for (const shape of shapes) paint(raw, size, shape, scale, margin);
  if (logo) await paintLogo(raw, size, logo, scale, margin);

  const header = new Uint8Array(13);
  const hv = new DataView(header.buffer);
  hv.setUint32(0, size);
  hv.setUint32(4, size);
  header[8] = 8; // bit mỗi kênh
  header[9] = 2; // RGB
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', await deflate(raw)),
    chunk('IEND', new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

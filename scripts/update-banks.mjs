// Cập nhật danh sách ngân hàng dự phòng, logo và màu nhận diện từ API VietQR: npm run update:banks
import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { PNG } from 'pngjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const res = await fetch('https://api.vietqr.io/v2/banks');
if (!res.ok) throw new Error(`HTTP ${res.status}`);
const { data } = await res.json();
const rows = data.filter((b) => b.code && b.bin);
const banks = rows.map((b) => ({ code: b.code, bin: String(b.bin), shortName: b.shortName ?? b.short_name ?? b.code, name: b.name }));
await writeFile(
  join(root, 'src/domain/banks-snapshot.ts'),
  `// Danh sách ngân hàng dự phòng, lấy từ https://api.vietqr.io/v2/banks.\n` +
    `// Dùng khi không gọi được API VietQR. Cập nhật bằng: npm run update:banks\n` +
    `import type { Bank } from './banks.js';\n\nexport const BANKS_SNAPSHOT: Bank[] = ${JSON.stringify(banks, null, 2)};\n`,
);

// ---------- Logo ----------

/** Cạnh logo sau khi thu nhỏ: đủ nét khi in mà cả bộ vẫn nhẹ. */
const SIZE = 96;
const COLORS = 64;

/** Thu nhỏ bằng trung bình vùng, cắt tròn và đặt trên nền trắng. Trả về mảng [r, g, b]. */
function shrink(png) {
  const pixels = [];
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const sum = [0, 0, 0];
      let count = 0;
      for (let sy = Math.floor((y * png.height) / SIZE); sy < ((y + 1) * png.height) / SIZE; sy++) {
        for (let sx = Math.floor((x * png.width) / SIZE); sx < ((x + 1) * png.width) / SIZE; sx++) {
          const at = (sy * png.width + sx) * 4;
          const inside = Math.hypot(sx + 0.5 - png.width / 2, sy + 0.5 - png.height / 2) <= png.width / 2;
          const alpha = inside ? png.data[at + 3] / 255 : 0;
          for (let i = 0; i < 3; i++) sum[i] += png.data[at + i] * alpha + 255 * (1 - alpha);
          count++;
        }
      }
      pixels.push(sum.map((v) => Math.round(v / count)));
    }
  }
  return pixels;
}

const mean = (group) => [0, 1, 2].map((i) => Math.round(group.reduce((s, p) => s + p[i], 0) / group.length));

const distance = (p, q) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;
const nearest = (p, palette) => palette.reduce((best, q, i) => (distance(p, q) < distance(p, palette[best]) ? i : best), 0);

/** Rút còn ít màu: chọn dần các màu xa nhau nhất rồi tinh chỉnh bằng k-means. */
function quantize(pixels) {
  const unique = [...new Map(pixels.map((p) => [p.join(), p])).values()];
  let palette = [[255, 255, 255]];
  const gap = unique.map((p) => distance(p, palette[0]));
  while (palette.length < COLORS) {
    const far = gap.indexOf(Math.max(...gap));
    if (!gap[far]) break;
    palette.push(unique[far]);
    unique.forEach((p, i) => (gap[i] = Math.min(gap[i], distance(p, unique[far]))));
  }
  for (let round = 0; round < 6; round++) {
    const groups = palette.map(() => []);
    for (const p of pixels) groups[nearest(p, palette)].push(p);
    palette = palette.map((color, i) => (groups[i].length ? mean(groups[i]) : color));
  }
  return { palette, indexes: pixels.map((p) => nearest(p, palette)) };
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
function chunk(type, body) {
  const out = Buffer.concat([Buffer.alloc(4), Buffer.from(type), body, Buffer.alloc(4)]);
  out.writeUInt32BE(body.length);
  let c = 0xffffffff;
  for (const b of out.subarray(4, -4)) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  out.writeUInt32BE((c ^ 0xffffffff) >>> 0, out.length - 4);
  return out;
}

/** PNG bảng màu, không lọc dòng: src/domain/bank-logo.ts dựa vào đúng dạng này để đọc lại không cần thư viện. */
function indexedPng({ palette, indexes }) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(SIZE, 0);
  header.writeUInt32BE(SIZE, 4);
  header.set([8, 3], 8);
  const raw = Buffer.alloc((SIZE + 1) * SIZE);
  indexes.forEach((index, i) => (raw[Math.floor(i / SIZE) * (SIZE + 1) + 1 + (i % SIZE)] = index));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header), chunk('PLTE', Buffer.from(palette.flat())), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------- Màu ----------

function luminance(rgb) {
  const [r, g, b] = rgb.map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const contrast = (rgb) => 1.05 / (luminance(rgb) + 0.05);

/** Màu tự nhận ra chưa đúng nhận diện của ngân hàng thì ghi tay ở đây. */
const COLOR_OVERRIDES = { VCB: '#00703c', VPB: '#00843f' };

/** Nguồn gắn nhầm: logo tròn của VietABank là logo VietBank. Không có logo thì mã QR dùng logo Chia Bill. */
const WRONG_LOGOS = ['VAB'];

/**
 * Màu chủ đạo: nhóm sắc độ chiếm nhiều điểm ảnh đậm màu nhất, ưu tiên màu vốn đã đủ đậm.
 * Làm tối dần tới khi tương phản với nền trắng đủ cho máy quét. Logo chỉ có màu quá sáng thì bỏ trống.
 */
function brandColor(pixels) {
  const buckets = new Map();
  for (const p of pixels) {
    const max = Math.max(...p);
    const chroma = max - Math.min(...p);
    if (chroma < 60) continue;
    const [r, g, b] = p;
    const hue = (max === r ? ((g - b) / chroma + 6) % 6 : max === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4) * 60;
    const key = Math.round(hue / 24) % 15;
    const bucket = buckets.get(key) ?? { weight: 0, sum: [0, 0, 0] };
    // Điểm càng đậm màu càng nặng ký, để màu không bị pha xám bởi viền mờ.
    const weight = chroma ** 2;
    bucket.weight += weight;
    p.forEach((v, i) => (bucket.sum[i] += v * weight));
    buckets.set(key, bucket);
  }
  const colors = [...buckets.values()].map(({ weight, sum }) => {
    const color = sum.map((v) => v / weight);
    return { color, score: weight * Math.min(1, contrast(color) / 4.5) ** 2 };
  });
  const best = colors.sort((a, b) => b.score - a.score)[0]?.color;
  if (!best || contrast(best) < 1.9) return undefined;
  let color = best;
  // Trừ đều các kênh thay vì nhân, để cam và đỏ vẫn tươi khi tối đi.
  while (contrast(color) < 4.5) color = color.map((v) => Math.max(0, v - 4));
  return `#${color.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
}

const brands = {};
const transferable = rows.filter((b) => b.isTransfer);
// Nhiều tên dùng chung một BIN thì không biết là của ai, không gắn logo.
const shared = (row) => transferable.filter((b) => b.bin === row.bin).length > 1;
for (const row of transferable.filter((b) => b.roundLogo && !shared(b) && !WRONG_LOGOS.includes(b.code))) {
  const response = await fetch(row.roundLogo);
  if (!response.ok) {
    console.warn(`Bỏ qua logo ${row.code}: HTTP ${response.status}`);
    continue;
  }
  const pixels = shrink(PNG.sync.read(Buffer.from(await response.arrayBuffer())));
  const color = COLOR_OVERRIDES[row.code] ?? brandColor(pixels);
  brands[row.bin] = { ...(color ? { color } : {}), logo: indexedPng(quantize(pixels)).toString('base64') };
}
await writeFile(
  join(root, 'src/domain/bank-brands.ts'),
  `// Logo (PNG ${SIZE}x${SIZE}, base64) và màu nhận diện của ngân hàng theo BIN, lấy từ VietQR. Logo thuộc về từng ngân hàng.\n` +
    `// Cập nhật bằng: npm run update:banks\n` +
    `export const BANK_BRANDS: Record<string, { color?: string; logo: string } | undefined> = {\n` +
    Object.entries(brands).map(([bin, brand]) => `  '${bin}': ${JSON.stringify(brand)},\n`).join('') +
    '};\n',
);
const total = Object.values(brands).reduce((sum, b) => sum + b.logo.length, 0);
console.log(`Đã cập nhật ${banks.length} ngân hàng, ${Object.keys(brands).length} logo (${Math.round(total / 1024)} KB).`);

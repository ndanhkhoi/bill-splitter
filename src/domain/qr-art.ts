// Kiểu vẽ mã QR của Chia Bill, dùng chung cho SVG (khung chat, trang chủ), PNG và PDF.
// Mọi hình đều là đa giác hoặc chữ nhật bo góc, đơn vị là một ô của mã QR.
import { brandOfPayload } from './bank-logo.js';
import { LOGO_HALVES, LOGO_LINES, LOGO_SIZE } from './logo.js';
import { qrMatrix } from './vietqr.js';

export const QR_INK = '#0b2a52';
export const QR_ACCENT = '#0064b5';
const WHITE = '#ffffff';

export type Shape =
  | { kind: 'rect'; x: number; y: number; w: number; h: number; /** Bán kính góc: trên trái, trên phải, dưới phải, dưới trái. */ r: [number, number, number, number]; color: string }
  | { kind: 'poly'; points: Array<[number, number]>; color: string };

const rect = (x: number, y: number, w: number, h: number, r: number, color: string): Shape => ({ kind: 'rect', x, y, w, h, r: [r, r, r, r], color });

/** Logo ngân hàng ở giữa mã, đơn vị là ô. */
export interface QrLogo {
  png: string;
  x: number;
  y: number;
  size: number;
}

/**
 * Các hình cần vẽ theo thứ tự, gốc toạ độ ở góc mã (chưa gồm viền trắng).
 * Ba góc theo màu ngân hàng nhận tiền và logo của ngân hàng ở giữa. Không rõ ngân hàng thì dùng màu và logo Chia Bill.
 * Ô đen liền nhau được nối thành dải, chỉ bo góc ở chỗ không chạm ô khác nên máy quét vẫn đọc đúng tâm từng ô.
 */
export function qrShapes(payload: string): { size: number; shapes: Shape[]; logo?: QrLogo } {
  const brand = brandOfPayload(payload);
  // Ngân hàng chỉ có màu quá sáng thì ba góc dùng màu mực cho máy quét dễ đọc.
  const accent = brand ? (brand.color ?? QR_INK) : QR_ACCENT;
  const matrix = qrMatrix(payload);
  const size = matrix.length;
  const isEye = (r: number, c: number) => (r < 7 && (c < 7 || c >= size - 7)) || (r >= size - 7 && c < 7);

  // Logo che khoảng 3% số ô, thấp hơn nhiều mức 15% mà mức sửa lỗi M chịu được. Mã nhỏ thì bỏ logo.
  const hole = size >= 37 ? (size >= 45 ? 9 : 7) : 0;
  const start = (size - hole) / 2;
  const inHole = (r: number, c: number) => hole > 0 && r >= start && r < start + hole && c >= start && c < start + hole;
  const dark = (r: number, c: number) => !!matrix[r]?.[c] && !isEye(r, c) && !inHole(r, c);

  const shapes: Shape[] = [];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (!dark(r, c)) continue;
      let end = c;
      while (dark(r, end + 1)) end++;
      const corner = (row: number, col: number) => (dark(row, col) ? 0 : 0.5);
      shapes.push({
        kind: 'rect', x: c, y: r, w: end - c + 1, h: 1, color: QR_INK,
        r: [corner(r - 1, c), corner(r - 1, end), corner(r + 1, end), corner(r + 1, c)],
      });
      c = end;
    }
  }
  for (const [x, y] of [[0, 0], [size - 7, 0], [0, size - 7]]) {
    shapes.push(rect(x, y, 7, 7, 2, accent), rect(x + 1, y + 1, 5, 5, 1.2, WHITE), rect(x + 2, y + 2, 3, 3, 0.9, accent));
  }
  if (hole && brand) return { size, shapes, logo: { png: brand.logo, x: start + 0.5, y: start + 0.5, size: hole - 1 } };
  if (hole) {
    const scale = (hole - 1) / LOGO_SIZE;
    const at = (v: number) => start + 0.5 + v * scale;
    LOGO_HALVES.forEach((points, i) =>
      shapes.push({ kind: 'poly', points: points.map(([x, y]) => [at(x), at(y)]), color: i === 0 ? QR_ACCENT : QR_INK }),
    );
    for (const [x, y, w, h] of LOGO_LINES) shapes.push(rect(at(x), at(y), w * scale, h * scale, 0, WHITE));
  }
  return { size, shapes };
}

const n = (value: number) => String(Math.round(value * 1000) / 1000);

function svgPath(shape: Shape, offset: number): string {
  if (shape.kind === 'poly') return `M${shape.points.map(([x, y]) => `${n(x + offset)} ${n(y + offset)}`).join('L')}z`;
  const { w, h } = shape;
  const x = shape.x + offset;
  const y = shape.y + offset;
  const [a, b, c, d] = shape.r;
  const arc = (r: number, dx: number, dy: number) => (r ? `a${r} ${r} 0 0 1 ${n(dx)} ${n(dy)}` : '');
  return `M${n(x + a)} ${n(y)}H${n(x + w - b)}${arc(b, b, b)}V${n(y + h - c)}${arc(c, -c, c)}H${n(x + d)}${arc(d, -d, -d)}V${n(y + a)}${arc(a, a, -a)}z`;
}

/** Ảnh QR dạng SVG, có viền trắng 4 ô theo chuẩn. */
export function qrSvg(payload: string, { margin = 4, moduleSize = 8 } = {}): string {
  const { size: modules, shapes, logo } = qrShapes(payload);
  const size = modules + margin * 2;
  const image = logo
    ? `<image href="data:image/png;base64,${logo.png}" x="${logo.x + margin}" y="${logo.y + margin}" width="${logo.size}" height="${logo.size}"/>`
    : '';
  // Gộp các hình cùng màu liền nhau vào một path để không lộ khe hở giữa các hàng.
  const paths: Array<{ color: string; d: string }> = [];
  for (const shape of shapes) {
    const last = paths.at(-1);
    if (last?.color === shape.color) last.d += svgPath(shape, margin);
    else paths.push({ color: shape.color, d: svgPath(shape, margin) });
  }
  const px = size * moduleSize;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${px}" height="${px}"><rect width="100%" height="100%" fill="#fff"/>` +
    paths.map((p) => `<path d="${p.d}" fill="${p.color}"/>`).join('') +
    `${image}</svg>`
  );
}

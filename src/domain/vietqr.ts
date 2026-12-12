// Tạo QR chuyển khoản theo chuẩn NAPAS QR IBFTTA / EMVCo.
// Port từ https://github.com/ndanhkhoi/vietnam-bank-qr-mcp (qr_generator.py).
import qrcode from 'qrcode-generator';
import { MAX_AMOUNT_DIGITS } from './money.js';

const NAPAS_AID = 'A000000727';
const NAPAS_SERVICE = 'QRIBFTTA';
const CURRENCY_VND = '704';
const MERCHANT_CATEGORY = '5812';
const COUNTRY_CODE = 'VN';
/** Giới hạn của trường 62-08 (Purpose of Transaction). */
export const MAX_CONTENT_LENGTH = 25;

/** CRC16-CCITT, đa thức 0x1021, khởi tạo 0xFFFF, xử lý từng bit từ MSB. */
export function crc16(data: string): string {
  let crc = 0xffff;
  for (let i = 0; i < data.length; i++) {
    const byte = data.charCodeAt(i) & 0xff;
    for (let b = 0; b < 8; b++) {
      const bit = ((byte >> (7 - b)) & 1) === 1;
      const c15 = ((crc >> 15) & 1) === 1;
      crc = (crc << 1) & 0xffff;
      if (c15 !== bit) crc ^= 0x1021;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function tlv(tag: string, value: string): string {
  if (value.length > 99) throw new Error(`Trường ${tag} dài quá 99 ký tự`);
  return `${tag}${String(value.length).padStart(2, '0')}${value}`;
}

/** Ghép các trường theo thứ tự tag tăng dần (yêu cầu của EMVCo). */
function tlvMap(fields: Record<string, string>): string {
  return Object.keys(fields)
    .sort()
    .map((tag) => tlv(tag, fields[tag]))
    .join('');
}

/**
 * Bỏ dấu tiếng Việt, chỉ giữ chữ, số và dấu cách, cắt còn tối đa 25 ký tự.
 * Nhiều ngân hàng từ chối nội dung có dấu hoặc ký tự đặc biệt.
 */
export function sanitizeContent(text: string, maxLength = MAX_CONTENT_LENGTH): string {
  return text
    .replace(/Đ/g, 'D')
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9 ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength)
    .trim();
}

export interface VietQrInput {
  /** BIN NAPAS 6 số của ngân hàng nhận. */
  bankBin: string;
  accountNumber: string;
  /** Số tiền (đồng). Bỏ trống để người chuyển tự nhập. */
  amount?: string;
  /** Nội dung chuyển khoản, sẽ được bỏ dấu và cắt còn 25 ký tự. */
  content?: string;
}

/** Sinh chuỗi payload QR (nội dung mà app ngân hàng đọc được khi quét). */
export function buildVietQrPayload({ bankBin, accountNumber, amount, content }: VietQrInput): string {
  if (!/^\d{6}$/.test(bankBin)) throw new Error(`BIN ngân hàng không hợp lệ: ${bankBin}`);
  if (!/^[0-9A-Za-z]{1,19}$/.test(accountNumber)) throw new Error(`Số tài khoản không hợp lệ: ${accountNumber}`);

  const root: Record<string, string> = {
    '00': '01',
    '01': '12',
    '38': tlvMap({
      '00': NAPAS_AID,
      '01': tlvMap({ '00': bankBin, '01': accountNumber }),
      '02': NAPAS_SERVICE,
    }),
    '52': MERCHANT_CATEGORY,
    '53': CURRENCY_VND,
    '58': COUNTRY_CODE,
  };
  if (amount && /^\d+$/.test(amount) && amount !== '0') {
    const digits = amount.replace(/^0+/, '');
    if (digits.length > MAX_AMOUNT_DIGITS) throw new Error(`Số tiền quá lớn để tạo mã QR: ${digits}`);
    root['54'] = digits;
  }
  const purpose = content ? sanitizeContent(content) : '';
  if (purpose) root['62'] = tlvMap({ '08': purpose });

  const payload = `${tlvMap(root)}6304`;
  return payload + crc16(payload);
}

/** Ma trận điểm của mã QR: true là ô đen. */
export function qrMatrix(payload: string): boolean[][] {
  const qr = qrcode(0, 'M');
  qr.addData(payload, 'Byte');
  qr.make();
  const size = qr.getModuleCount();
  return Array.from({ length: size }, (_, r) => Array.from({ length: size }, (_, c) => qr.isDark(r, c)));
}

/** Ảnh QR dạng SVG, có viền trắng 4 ô theo chuẩn. */
export function qrSvg(payload: string, { margin = 4, moduleSize = 8 } = {}): string {
  const matrix = qrMatrix(payload);
  const size = matrix.length + margin * 2;
  let path = '';
  matrix.forEach((row, r) =>
    row.forEach((dark, c) => {
      if (dark) path += `M${c + margin} ${r + margin}h1v1h-1z`;
    }),
  );
  const px = size * moduleSize;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${px}" height="${px}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
}

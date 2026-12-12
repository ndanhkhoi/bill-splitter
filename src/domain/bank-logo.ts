import { BANK_BRANDS } from './bank-brands.js';

export interface BankBrand {
  /** Màu nhận diện, đã đủ đậm để máy quét đọc được. */
  color?: string;
  /** Logo dạng PNG bảng màu, base64. */
  logo: string;
}

/** Nhận ra ngân hàng từ chính nội dung mã QR (BIN nằm trong trường 38 theo chuẩn NAPAS). */
export function brandOfPayload(payload: string): BankBrand | undefined {
  const bin = payload.match(/0010A000000727\d{4}0006(\d{6})/)?.[1];
  return bin ? BANK_BRANDS[bin] : undefined;
}

export interface IndexedPng {
  size: number;
  /** Bảng màu, 3 byte mỗi màu. */
  palette: Uint8Array;
  /** Dữ liệu điểm ảnh nén zlib: mỗi dòng có 1 byte bộ lọc (luôn là 0), sau đó 1 byte mỗi điểm. */
  data: Uint8Array;
}

/** Tách logo PNG do scripts/update-banks.mjs tạo ra. Không đọc được PNG bất kỳ. */
export function parseLogo(base64: string): IndexedPng {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  const chunks = new Map<string, Uint8Array>();
  for (let at = 8; at < bytes.length; ) {
    const length = view.getUint32(at);
    chunks.set(String.fromCharCode(...bytes.subarray(at + 4, at + 8)), bytes.subarray(at + 8, at + 8 + length));
    at += length + 12;
  }
  return { size: view.getUint32(16), palette: chunks.get('PLTE')!, data: chunks.get('IDAT')! };
}

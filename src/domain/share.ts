import LZString from 'lz-string';
import type { Bill } from './types.js';

/** Nén bill thành chuỗi an toàn cho URL (tương thích định dạng link chia sẻ của bản web cũ). */
export function encodeBill(bill: Bill): string {
  return LZString.compressToEncodedURIComponent(JSON.stringify(bill));
}

/**
 * Giải nén bill từ chuỗi đã nén, hoặc từ link chia sẻ cũ dạng `https://...?data=...`.
 * Trả về null nếu dữ liệu không hợp lệ.
 */
export function decodeBill(input: string): Bill | null {
  let encoded = input.trim();
  try {
    if (/^https?:\/\//i.test(encoded)) {
      const data = new URL(encoded).searchParams.get('data');
      if (!data) return null;
      encoded = data;
    }
  } catch {
    return null;
  }

  let json: string | null = null;
  try {
    json = LZString.decompressFromEncodedURIComponent(encoded);
  } catch {
    return null;
  }
  if (!json) return null;

  try {
    const bill = JSON.parse(json) as Bill;
    if (!bill || typeof bill !== 'object') return null;
    if (!bill.id || !bill.name || !Array.isArray(bill.people) || !Array.isArray(bill.expenses)) return null;
    return bill;
  } catch {
    return null;
  }
}

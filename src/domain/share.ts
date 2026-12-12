import Big from 'big.js';
import LZString from 'lz-string';
import * as z from 'zod';
import type { Bill } from './types.js';

function isAmount(value: string | number): boolean {
  try {
    return new Big(value).gte(0);
  } catch {
    return false;
  }
}

// Mã chia sẻ đến từ người khác nên phải kiểm tra đủ cấu trúc trước khi dùng.
const sharedBillSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  date: z.string().catch(''),
  people: z.array(z.object({ id: z.string(), name: z.string() })),
  expenses: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      amount: z.union([z.string(), z.number()]).refine(isAmount).transform(String),
      payerId: z.string(),
      participantIds: z.array(z.string()),
    }),
  ),
  bankCode: z.string().optional().catch(undefined),
  accountNumber: z.string().optional().catch(undefined),
  accountName: z.string().optional().catch(undefined),
  accountOwnerId: z.string().optional().catch(undefined),
});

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
    return sharedBillSchema.safeParse(JSON.parse(json)).data ?? null;
  } catch {
    return null;
  }
}

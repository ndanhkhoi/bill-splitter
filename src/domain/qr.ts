import type { Bill } from './types.js';

/**
 * Link ảnh QR VietQR để chuyển khoản vào tài khoản của bill.
 * Trả về undefined nếu bill chưa có thông tin ngân hàng.
 */
export function vietQrUrl(bill: Pick<Bill, 'bankCode' | 'accountNumber' | 'accountName' | 'name'>, amount: string, personName: string): string | undefined {
  if (!bill.bankCode || !bill.accountNumber) return undefined;
  const params = new URLSearchParams({ amount, addInfo: `${personName} share bill ${bill.name}` });
  if (bill.accountName) params.set('accountName', bill.accountName);
  // VietQR đọc dấu cách dạng %20, giống bản web cũ.
  const query = params.toString().replace(/\+/g, '%20');
  return `https://img.vietqr.io/image/${encodeURIComponent(bill.bankCode)}-${encodeURIComponent(bill.accountNumber)}-print.png?${query}`;
}

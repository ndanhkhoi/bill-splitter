import Big from 'big.js';

/** Định dạng tiền Việt: 100000 -> "100.000₫". */
export function formatCurrency(amount: string | number | Big): string {
  const rounded = new Big(amount).round(0, Big.roundHalfUp);
  const sign = rounded.lt(0) ? '-' : '';
  const digits = rounded.abs().toFixed(0).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${digits}₫`;
}

const UNITS: Array<{ pattern: RegExp; multiplier: number }> = [
  { pattern: /^(tr|trieu|triệu|m|cu|củ)$/, multiplier: 1_000_000 },
  { pattern: /^(k|nghin|nghìn|ngan|ngàn|n)$/, multiplier: 1_000 },
];

export class AmountError extends Error {}

/** Trường số tiền của mã QR (EMVCo tag 54) chứa tối đa 13 chữ số. */
export const MAX_AMOUNT_DIGITS = 13;

/** Làm tròn tới đồng và kiểm tra khoảng hợp lệ. */
function toDong(value: Big, input: string | number): string {
  const dong = value.round(0, Big.roundHalfUp).toFixed(0);
  if (new Big(dong).lte(0)) throw new AmountError(`Số tiền phải lớn hơn 0: "${input}"`);
  if (dong.length > MAX_AMOUNT_DIGITS) throw new AmountError(`Số tiền quá lớn: "${input}"`);
  return dong;
}

/**
 * Đọc số tiền theo cách người Việt hay viết và trả về số đồng nguyên dạng chuỗi.
 *
 * Hỗ trợ: 150000, "150000", "150.000", "150,000", "150.000đ", "150k", "1tr2" (1.200.000),
 * "1tr250" (1.250.000), "1,5tr", "2 triệu", "1k5" (1.500), "1.200k" (1.200.000).
 */
export function parseAmount(input: string | number): string {
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) throw new AmountError(`Số tiền không hợp lệ: ${input}`);
    return toDong(new Big(input), input);
  }

  const raw = input.normalize('NFC').trim().toLowerCase();
  const text = raw.replace(/\s+/g, '').replace(/(₫|đồng|dong|đ|vnd)$/u, '');
  if (!text) throw new AmountError('Thiếu số tiền');

  const withUnit = text.match(/^(\d+(?:[.,]\d+)?)([a-zàáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]+)(\d*)$/u);
  let value: Big;
  if (withUnit) {
    const [, numberPart, unit, tail] = withUnit;
    const found = UNITS.find((u) => u.pattern.test(unit));
    if (!found) throw new AmountError(`Không hiểu đơn vị "${unit}" trong "${input}"`);
    if (tail && /[.,]/.test(numberPart)) throw new AmountError(`Số tiền không hợp lệ: "${input}"`);
    // "1.200k" là 1.200 nghìn: trước "k", đúng 3 chữ số sau dấu là phân cách nghìn. "1.5k" và "1.250tr" vẫn là số lẻ.
    const grouped = found.multiplier === 1_000 && /^[1-9]\d{0,2}[.,]\d{3}$/.test(numberPart);
    value = new Big(grouped ? numberPart.replace(/[.,]/, '') : numberPart.replace(',', '.')).times(found.multiplier);
    if (tail) {
      // "1tr2" = 1.2 triệu, "1tr25" = 1.25 triệu, "1k5" = 1.5 nghìn
      value = value.plus(new Big(`0.${tail}`).times(found.multiplier));
    }
  } else if (/^\d{1,3}([.,]\d{3})+$/.test(text)) {
    value = new Big(text.replace(/[.,]/g, ''));
  } else if (/^\d+[.,]\d{1,2}$/.test(text)) {
    // "100000.00", "99999,5": phần lẻ 1-2 chữ số là số thập phân, không phải dấu phân cách nghìn.
    value = new Big(text.replace(',', '.'));
  } else if (/^\d+$/.test(text)) {
    value = new Big(text);
  } else {
    throw new AmountError(`Không đọc được số tiền "${input}"`);
  }

  return toDong(value, input);
}

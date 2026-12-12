import Big from 'big.js';
import { offlineBanks, resolveBank, type Bank } from './banks.js';
import { AmountError, parseAmount } from './money.js';
import type { Bill } from './types.js';

/**
 * Bill như agent gửi lên: gọi người bằng tên, số tiền viết tự nhiên.
 * Server không lưu gì, nên agent giữ object này trong cuộc trò chuyện và gửi lại mỗi lần gọi.
 */
export interface BillInput {
  name: string;
  people: string[];
  expenses: Array<{
    name: string;
    amount: string | number;
    payer: string;
    /** Bỏ trống nghĩa là chia đều cho tất cả mọi người. */
    participants?: string[];
  }>;
  bank?: {
    /** Mã ngân hàng (VCB, TCB, MB...) hoặc tên (Vietcombank). */
    bank: string;
    accountNumber: string;
    accountName?: string;
    /** Tên người trong nhóm sở hữu tài khoản này. Bỏ trống thì đoán từ accountName nếu khớp đúng một người. */
    owner?: string;
  };
}

export const LIMITS = {
  people: 100,
  expenses: 500,
  nameLength: 200,
} as const;

export class BillValidationError extends Error {
  constructor(readonly problems: string[]) {
    super(`Bill chưa hợp lệ:\n- ${problems.join('\n- ')}`);
  }
}

/** So khớp tên không phân biệt hoa thường, dấu và khoảng trắng thừa. */
export function nameKey(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** "NGUYEN VAN AN" khớp với "Nguyễn Văn An", "Văn An" hoặc "An". Khớp nhiều người thì không đoán. */
function guessOwner(people: Bill['people'], accountName?: string): string | undefined {
  const account = nameKey(accountName ?? '');
  if (!account) return undefined;
  const matches = people.filter((p) => ` ${account}`.endsWith(` ${nameKey(p.name)}`));
  return matches.length === 1 ? matches[0].id : undefined;
}

export interface NormalizedBill {
  bill: Bill;
  /** Ngân hàng nhận tiền đã tra được (có BIN để tạo QR). */
  bank?: Bank;
  warnings: string[];
}

/** Chuyển BillInput thành Bill nội bộ (có id), kiểm tra lỗi và gom tất cả lỗi một lần. */
export function normalizeBill(input: BillInput, banks: readonly Bank[] = offlineBanks()): NormalizedBill {
  const problems: string[] = [];
  const warnings: string[] = [];

  const billName = input.name?.trim() ?? '';
  if (!billName) problems.push('Bill cần có tên.');
  if (billName.length > LIMITS.nameLength) problems.push(`Tên bill dài quá ${LIMITS.nameLength} ký tự.`);

  if (input.people.length > LIMITS.people) problems.push(`Tối đa ${LIMITS.people} người.`);
  if (input.expenses.length > LIMITS.expenses) problems.push(`Tối đa ${LIMITS.expenses} khoản chi.`);

  const people: Bill['people'] = [];
  const idByKey = new Map<string, string>();
  input.people.forEach((raw, index) => {
    const name = raw.trim().replace(/\s+/g, ' ');
    if (!name) {
      problems.push(`Người thứ ${index + 1} chưa có tên.`);
      return;
    }
    if (name.length > LIMITS.nameLength) problems.push(`Tên "${name.slice(0, 30)}..." dài quá ${LIMITS.nameLength} ký tự.`);
    const key = nameKey(name);
    if (idByKey.has(key)) {
      problems.push(`Tên "${name}" bị trùng. Hãy đặt tên phân biệt, ví dụ "${name} A" và "${name} B".`);
      return;
    }
    const id = `p${people.length + 1}`;
    idByKey.set(key, id);
    people.push({ id, name });
  });
  if (people.length === 1) warnings.push('Bill mới có 1 người, cần ít nhất 2 người để chia.');

  const peopleList = people.map((p) => p.name).join(', ') || '(chưa có ai)';
  const resolve = (ref: string, where: string): string | undefined => {
    const id = idByKey.get(nameKey(ref));
    if (!id) problems.push(`${where}: không có ai tên "${ref}" trong danh sách người (${peopleList}).`);
    return id;
  };

  const expenses: Bill['expenses'] = [];
  input.expenses.forEach((raw, index) => {
    const label = `Khoản chi ${index + 1}${raw.name?.trim() ? ` "${raw.name.trim()}"` : ''}`;
    const name = raw.name?.trim() ?? '';
    if (!name) problems.push(`${label}: chưa có tên khoản chi.`);

    let amount = '0';
    try {
      amount = parseAmount(raw.amount);
    } catch (error) {
      problems.push(`${label}: ${error instanceof AmountError ? error.message : 'số tiền không hợp lệ'}.`);
    }

    const payerId = resolve(raw.payer ?? '', `${label}, người trả`);
    let participantIds: string[];
    if (!raw.participants || raw.participants.length === 0) {
      participantIds = people.map((p) => p.id);
    } else {
      const ids = raw.participants.map((p) => resolve(p, `${label}, người chia`)).filter((id): id is string => !!id);
      participantIds = [...new Set(ids)];
    }

    if (payerId) {
      expenses.push({ id: `e${expenses.length + 1}`, name, amount, payerId, participantIds });
    }
  });

  let bankFields: Pick<Bill, 'bankCode' | 'accountNumber' | 'accountName' | 'accountOwnerId'> = {};
  let bank: Bank | undefined;
  if (input.bank) {
    bank = resolveBank(banks, input.bank.bank ?? '');
    const accountNumber = (input.bank.accountNumber ?? '').replace(/[\s.-]+/g, '');
    if (!bank) problems.push(`Không nhận ra ngân hàng "${input.bank.bank}". Dùng tool list_banks để tra mã.`);
    if (!/^[0-9A-Za-z]{4,19}$/.test(accountNumber)) problems.push(`Số tài khoản "${input.bank.accountNumber}" không hợp lệ.`);
    const ownerRef = input.bank.owner?.trim();
    const ownerId = ownerRef ? resolve(ownerRef, 'Chủ tài khoản nhận tiền') : guessOwner(people, input.bank.accountName);
    if (bank) {
      bankFields = {
        bankCode: bank.code,
        accountNumber,
        accountName: input.bank.accountName?.trim() || undefined,
        ...(ownerId ? { accountOwnerId: ownerId } : {}),
      };
    }
  }

  if (problems.length > 0) throw new BillValidationError(problems);

  return {
    bill: {
      id: `bill-${Date.now()}`,
      name: billName,
      date: new Date().toISOString(),
      people,
      expenses,
      ...bankFields,
    },
    ...(bank ? { bank } : {}),
    warnings,
  };
}

/**
 * Chuyển Bill nội bộ (hoặc bill từ link chia sẻ của bản web cũ) về dạng BillInput.
 * Khoản không có ai chia bị bỏ: bản web cũ không tính khoản này, còn ở BillInput thì
 * participants rỗng lại nghĩa là chia đều cho tất cả.
 */
export function toBillInput(bill: Bill): BillInput {
  const nameOf = new Map(bill.people.map((p) => [p.id, p.name]));
  const input: BillInput = {
    name: bill.name,
    people: bill.people.map((p) => p.name),
    expenses: bill.expenses.filter((e) => e.participantIds.length > 0).map((e) => {
      const everyone = e.participantIds.length === bill.people.length && bill.people.every((p) => e.participantIds.includes(p.id));
      return {
        name: e.name,
        amount: new Big(e.amount).round(0, Big.roundHalfUp).toFixed(0),
        payer: nameOf.get(e.payerId) ?? e.payerId,
        ...(everyone ? {} : { participants: e.participantIds.map((id) => nameOf.get(id) ?? id) }),
      };
    }),
  };
  if (bill.bankCode && bill.accountNumber) {
    input.bank = {
      bank: bill.bankCode,
      accountNumber: bill.accountNumber,
      ...(bill.accountName ? { accountName: bill.accountName } : {}),
      ...(bill.accountOwnerId && nameOf.has(bill.accountOwnerId) ? { owner: nameOf.get(bill.accountOwnerId) } : {}),
    };
  }
  return input;
}


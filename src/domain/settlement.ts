import Big from 'big.js';
import type { Bill, Settlement, Transaction } from './types.js';

export interface SettlementResult {
  /** Tổng chi của cả bill. */
  total: string;
  /** Tổng chia đều cho số người (chỉ để tham khảo). */
  perPerson: string;
  /** Số dư từng người, sắp xếp người cần trả trước. */
  settlements: Settlement[];
  /** Chuyển cho người đại diện trước, rồi người đại diện chuyển lại. */
  transactions: Transaction[];
}

/**
 * Làm tròn số dư tới đồng sao cho tổng đúng bằng 0, để số dư khớp với danh sách chuyển khoản.
 * Người cần trả được làm tròn như nhau, nên cùng phần thì trả bằng nhau. Vài đồng lẻ do người nhận nhiều nhất chịu.
 */
function roundBalances(balances: Map<string, Big>): Map<string, Big> {
  const rounded = new Map([...balances].map(([id, value]) => [id, value.round(0, Big.roundHalfUp)]));
  let excess = [...rounded.values()].reduce((sum, value) => sum.plus(value), new Big(0));
  const receivers = [...balances].filter(([, value]) => value.gt(0)).sort((a, b) => b[1].cmp(a[1]));
  for (const [id] of receivers) {
    if (excess.eq(0)) break;
    const value = rounded.get(id)!;
    // Không để người nhận thành người trả.
    const cut = excess.gt(value) ? value : excess;
    rounded.set(id, value.minus(cut));
    excess = excess.minus(cut);
  }
  return rounded;
}

/**
 * Tính số dư từng người và các lần chuyển khoản qua người đại diện thu.
 * Mọi phép tính dùng big.js để tránh sai số dấu phẩy động.
 */
export function calculateSettlement(bill: Pick<Bill, 'people' | 'expenses' | 'collectorId'>): SettlementResult {
  if (bill.people.length === 0 || bill.expenses.length === 0) {
    return { total: '0', perPerson: '0', settlements: [], transactions: [] };
  }

  const total = bill.expenses.reduce((sum, e) => sum.plus(new Big(e.amount)), new Big(0));
  const perPerson = total.div(bill.people.length);

  const balances = new Map<string, Big>();
  bill.people.forEach((p) => balances.set(p.id, new Big(0)));

  for (const expense of bill.expenses) {
    const count = expense.participantIds.length;
    if (count === 0) continue;
    const amount = new Big(expense.amount);
    const share = amount.div(count);
    balances.set(expense.payerId, (balances.get(expense.payerId) ?? new Big(0)).plus(amount));
    for (const pid of expense.participantIds) {
      balances.set(pid, (balances.get(pid) ?? new Big(0)).minus(share));
    }
  }

  const rounded = roundBalances(balances);
  const settlements: Settlement[] = bill.people
    .map((person) => ({
      personId: person.id,
      personName: person.name,
      amountOwed: rounded.get(person.id)!.toFixed(0),
    }))
    .sort((a, b) => new Big(a.amountOwed).cmp(new Big(b.amountOwed)));

  return {
    total: total.round(0, Big.roundHalfUp).toFixed(0),
    perPerson: perPerson.round(0, Big.roundHalfUp).toFixed(0),
    settlements,
    transactions: bill.collectorId ? collectThrough(settlements, bill.collectorId) : [],
  };
}

/**
 * Một người đại diện thu tiền của mọi người cần trả, rồi chuyển lại cho mọi người cần nhận.
 * Mỗi người khác chỉ chuyển hoặc nhận đúng một lần, bằng đúng số dư của mình.
 */
export function collectThrough(settlements: Settlement[], collectorId: string): Transaction[] {
  const collector = settlements.find((s) => s.personId === collectorId);
  if (!collector) return [];
  const others = settlements.filter((s) => s !== collector);
  return [
    ...others.filter((s) => s.amountOwed.startsWith('-')).map((s) => ({ from: s.personName, to: collector.personName, amount: s.amountOwed.slice(1) })),
    ...others.filter((s) => new Big(s.amountOwed).gt(0)).map((s) => ({ from: collector.personName, to: s.personName, amount: s.amountOwed })),
  ];
}

export interface PersonDetails {
  totalPaid: string;
  paidExpenses: Array<{ name: string; amount: string }>;
  shares: Array<{ name: string; amount: string; share: string; payer: string; splitBetween: number }>;
}

/** Chi tiết từng người: đã trả những khoản nào, phải chịu phần nào. Duyệt một lượt để bill lớn vẫn nhanh. */
export function calculateDetails(bill: Pick<Bill, 'people' | 'expenses'>): Map<string, PersonDetails> {
  const nameOf = new Map(bill.people.map((p) => [p.id, p.name]));
  const details = new Map<string, PersonDetails>(bill.people.map((p) => [p.id, { totalPaid: '0', paidExpenses: [], shares: [] }]));
  for (const { name, amount, payerId, participantIds } of bill.expenses) {
    const payer = details.get(payerId);
    if (payer) {
      payer.totalPaid = new Big(payer.totalPaid).plus(amount).toFixed(0);
      payer.paidExpenses.push({ name, amount });
    }
    const splitBetween = participantIds.length;
    if (splitBetween === 0) continue;
    const share = new Big(amount).div(splitBetween).round(0, Big.roundHalfUp).toFixed(0);
    const line = { name, amount, share, payer: nameOf.get(payerId) ?? payerId, splitBetween };
    for (const id of participantIds) details.get(id)?.shares.push(line);
  }
  return details;
}

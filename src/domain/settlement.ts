import Big from 'big.js';
import type { Bill, Expense, Settlement, Transaction } from './types.js';

export interface SettlementResult {
  /** Tổng chi của cả bill. */
  total: string;
  /** Tổng chia đều cho số người (chỉ để tham khảo). */
  perPerson: string;
  /** Số dư từng người, sắp xếp người cần trả trước. */
  settlements: Settlement[];
  /** Danh sách chuyển khoản tối thiểu để cân bằng. */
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
 * Tính số dư từng người và danh sách chuyển khoản tối ưu.
 * Mọi phép tính dùng big.js để tránh sai số dấu phẩy động.
 */
export function calculateSettlement(bill: Pick<Bill, 'people' | 'expenses'>): SettlementResult {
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
    transactions: optimizeTransactions(settlements),
  };
}

/** Thuật toán tham lam: ghép người cần trả với người cần nhận để giảm số lần chuyển. */
export function optimizeTransactions(settlements: Settlement[]): Transaction[] {
  const debtors: Array<{ name: string; amount: Big }> = [];
  const creditors: Array<{ name: string; amount: Big }> = [];

  for (const s of settlements) {
    const amount = new Big(s.amountOwed);
    if (amount.lt(0)) debtors.push({ name: s.personName, amount: amount.abs() });
    else if (amount.gt(0)) creditors.push({ name: s.personName, amount });
  }

  const transactions: Transaction[] = [];
  let i = 0;
  let j = 0;
  while (i < debtors.length && j < creditors.length) {
    const debtor = debtors[i];
    const creditor = creditors[j];
    // Big.min() không tồn tại, dùng so sánh.
    const amount = debtor.amount.lt(creditor.amount) ? debtor.amount : creditor.amount;
    if (amount.gt(0)) {
      transactions.push({ from: debtor.name, to: creditor.name, amount: amount.round(0, Big.roundHalfUp).toFixed(0) });
    }
    debtor.amount = debtor.amount.minus(amount);
    creditor.amount = creditor.amount.minus(amount);
    if (debtor.amount.eq(0)) i++;
    if (creditor.amount.eq(0)) j++;
  }
  return transactions;
}

export interface PersonDetails {
  personId: string;
  personName: string;
  totalPaid: string;
  totalShare: string;
  /** Dương: cần nhận thêm. Âm: cần trả thêm. */
  balance: string;
  paidExpenses: Array<{ expenseId: string; name: string; amount: string }>;
  participatedExpenses: Array<{ expenseId: string; name: string; amount: string; share: string; payerName: string }>;
}

/** Chi tiết của một người: đã trả những khoản nào, phải chịu phần nào. */
export function calculatePersonDetails(personId: string, bill: Pick<Bill, 'people' | 'expenses'>): PersonDetails {
  const person = bill.people.find((p) => p.id === personId);
  const nameOf = (id: string) => bill.people.find((p) => p.id === id)?.name ?? id;
  let totalPaid = new Big(0);
  let totalShare = new Big(0);
  const paidExpenses: PersonDetails['paidExpenses'] = [];
  const participatedExpenses: PersonDetails['participatedExpenses'] = [];

  bill.expenses.forEach((expense: Expense) => {
    const amount = new Big(expense.amount);
    if (expense.payerId === personId) {
      totalPaid = totalPaid.plus(amount);
      paidExpenses.push({ expenseId: expense.id, name: expense.name, amount: expense.amount });
    }
    if (expense.participantIds.includes(personId)) {
      const share = amount.div(expense.participantIds.length);
      totalShare = totalShare.plus(share);
      participatedExpenses.push({
        expenseId: expense.id,
        name: expense.name,
        amount: expense.amount,
        share: share.round(0, Big.roundHalfUp).toFixed(0),
        payerName: nameOf(expense.payerId),
      });
    }
  });

  return {
    personId,
    personName: person?.name ?? personId,
    totalPaid: totalPaid.round(0, Big.roundHalfUp).toFixed(0),
    totalShare: totalShare.round(0, Big.roundHalfUp).toFixed(0),
    balance: totalPaid.minus(totalShare).round(0, Big.roundHalfUp).toFixed(0),
    paidExpenses,
    participatedExpenses,
  };
}

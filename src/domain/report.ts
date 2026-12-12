import type { NormalizedBill } from './bill-input.js';
import { formatCurrency } from './money.js';
import { buildVietQrPayload, sanitizeContent } from './vietqr.js';
import { calculatePersonDetails, calculateSettlement } from './settlement.js';
import type { Bill } from './types.js';

export interface PersonReport {
  name: string;
  /** Tổng đã trả. */
  paid: string;
  /** Tổng phần phải chịu. */
  share: string;
  /** Dương: cần nhận thêm. Âm: cần trả thêm. */
  balance: string;
  status: 'pay' | 'receive' | 'even';
  /**
   * QR chuyển khoản (chuẩn NAPAS) để người này chuyển phần còn thiếu vào tài khoản của bill.
   * `payload` là nội dung mã QR; dùng tool generate_qr hoặc thư viện QR bất kỳ để vẽ thành ảnh.
   */
  qr?: { payload: string; amount: string; content: string };
  paidExpenses: Array<{ name: string; amount: string }>;
  shares: Array<{ name: string; amount: string; share: string; payer: string; splitBetween: number }>;
}

export interface SettlementReport {
  billName: string;
  total: string;
  perPerson: string;
  peopleCount: number;
  expenseCount: number;
  bank?: { code: string; bin: string; shortName: string; name: string; accountNumber: string; accountName?: string };
  people: PersonReport[];
  transactions: Array<{ from: string; to: string; amount: string }>;
  warnings: string[];
}

/** Nội dung chuyển khoản: tên người + tên bill, bỏ dấu, tối đa 25 ký tự. */
export function transferContent(personName: string, billName: string): string {
  return sanitizeContent(`${personName} ${billName}`);
}

export function buildReport({ bill, bank, warnings: inputWarnings }: NormalizedBill): SettlementReport {
  const warnings = [...inputWarnings];
  const result = calculateSettlement(bill);

  for (const e of bill.expenses) {
    if (e.participantIds.length === 0) warnings.push(`Khoản "${e.name}" không có ai chia nên không được tính.`);
  }
  if (bill.expenses.length === 0) warnings.push('Bill chưa có khoản chi nào.');

  const byId = new Map(result.settlements.map((s) => [s.personId, s]));
  const people: PersonReport[] = bill.people
    .map((person) => {
      const details = calculatePersonDetails(person.id, bill);
      const balance = byId.get(person.id)?.amountOwed ?? '0';
      const status: PersonReport['status'] = balance.startsWith('-') ? 'pay' : balance === '0' ? 'even' : 'receive';
      let qr: PersonReport['qr'];
      if (status === 'pay' && bank && bill.accountNumber) {
        const amount = balance.slice(1);
        const content = transferContent(person.name, bill.name);
        qr = { payload: buildVietQrPayload({ bankBin: bank.bin, accountNumber: bill.accountNumber, amount, content }), amount, content };
      }
      return {
        name: person.name,
        paid: details.totalPaid,
        // Suy từ số dư đã làm tròn để đã trả - phải chịu luôn đúng bằng số dư.
        share: (BigInt(details.totalPaid) - BigInt(balance)).toString(),
        balance,
        status,
        ...(qr ? { qr } : {}),
        paidExpenses: details.paidExpenses.map((e) => ({ name: e.name, amount: e.amount })),
        shares: details.participatedExpenses.map((e) => ({
          name: e.name,
          amount: e.amount,
          share: e.share,
          payer: e.payerName,
          splitBetween: bill.expenses.find((x) => x.id === e.expenseId)?.participantIds.length ?? 0,
        })),
      };
    })
    // Người cần trả lên trước, giống bản web.
    .sort((a, b) => Number(BigInt(a.balance) - BigInt(b.balance)));

  return {
    billName: bill.name,
    total: result.total,
    perPerson: result.perPerson,
    peopleCount: bill.people.length,
    expenseCount: bill.expenses.length,
    ...(bank && bill.accountNumber
      ? {
          bank: {
            code: bank.code,
            bin: bank.bin,
            shortName: bank.shortName,
            name: bank.name,
            accountNumber: bill.accountNumber,
            ...(bill.accountName ? { accountName: bill.accountName } : {}),
          },
        }
      : {}),
    people,
    transactions: result.transactions,
    warnings,
  };
}

/** Bản text tiếng Việt cho client không hiển thị được MCP App. */
export function formatReport(report: SettlementReport): string {
  const lines: string[] = [];
  lines.push(`# ${report.billName}`);
  lines.push(`Tổng chi: ${formatCurrency(report.total)} | ${report.peopleCount} người | ${report.expenseCount} khoản chi`);
  lines.push('');
  lines.push('## Số dư từng người');
  for (const p of report.people) {
    const state =
      p.status === 'pay'
        ? `cần trả thêm ${formatCurrency(p.balance.slice(1))}`
        : p.status === 'receive'
          ? `cần nhận lại ${formatCurrency(p.balance)}`
          : 'đã cân bằng';
    lines.push(`- ${p.name}: đã trả ${formatCurrency(p.paid)}, phần phải chịu ${formatCurrency(p.share)}, ${state}`);
  }
  lines.push('');
  lines.push('## Chuyển khoản tối ưu');
  if (report.transactions.length === 0) lines.push('- Không ai cần chuyển cho ai.');
  for (const t of report.transactions) lines.push(`- ${t.from} chuyển cho ${t.to}: ${formatCurrency(t.amount)}`);

  if (report.bank) {
    lines.push('');
    lines.push(`## Tài khoản nhận tiền`);
    lines.push(`${report.bank.shortName} - ${report.bank.accountNumber}${report.bank.accountName ? ` - ${report.bank.accountName}` : ''}`);
    const payers = report.people.filter((p) => p.qr);
    if (payers.length > 0) {
      lines.push('');
      lines.push('## Mã QR chuyển khoản');
      lines.push('Nội dung mã QR. Gọi generate_qr với payload để lấy ảnh.');
      for (const p of payers) lines.push(`- ${p.name} (${formatCurrency(p.qr!.amount)}, nội dung "${p.qr!.content}"): ${p.qr!.payload}`);
    }
  }

  if (report.warnings.length > 0) {
    lines.push('');
    lines.push('## Lưu ý');
    for (const w of report.warnings) lines.push(`- ${w}`);
  }
  return lines.join('\n');
}

export type { Bill };

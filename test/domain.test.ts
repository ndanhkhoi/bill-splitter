import { describe, expect, it } from 'vitest';
import { listBanks, resolveBankCode } from '../src/domain/banks.js';
import { BillValidationError, normalizeBill, toBillInput, type BillInput } from '../src/domain/bill-input.js';
import { formatCurrency, parseAmount } from '../src/domain/money.js';
import { buildReport } from '../src/domain/report.js';
import { calculateSettlement } from '../src/domain/settlement.js';
import { decodeBill, encodeBill } from '../src/domain/share.js';
import type { Bill } from '../src/domain/types.js';

describe('parseAmount', () => {
  it.each([
    [150000, '150000'],
    ['150000', '150000'],
    ['150.000', '150000'],
    ['150,000', '150000'],
    ['1.200.000đ', '1200000'],
    ['150k', '150000'],
    ['150K', '150000'],
    ['1k5', '1500'],
    ['1tr2', '1200000'],
    ['1tr25', '1250000'],
    ['1,5tr', '1500000'],
    ['2 triệu', '2000000'],
    ['45 nghìn', '45000'],
    ['99999.6', '100000'],
  ])('%s -> %s', (input, expected) => {
    expect(parseAmount(input as string | number)).toBe(expected);
  });

  it.each(['', 'abc', '0', '-5000', '10xyz', '1.5tr2'])('từ chối %s', (input) => {
    expect(() => parseAmount(input)).toThrow();
  });
});

describe('formatCurrency', () => {
  it('định dạng kiểu Việt', () => {
    expect(formatCurrency('1200000')).toBe('1.200.000₫');
    expect(formatCurrency('-50000')).toBe('-50.000₫');
    expect(formatCurrency('0')).toBe('0₫');
  });
});

describe('calculateSettlement', () => {
  const bill: Bill = {
    id: 'b',
    name: 'Test',
    date: '',
    people: [
      { id: 'a', name: 'An' },
      { id: 'b', name: 'Bình' },
      { id: 'c', name: 'Chi' },
    ],
    expenses: [
      { id: 'e1', name: 'Ăn', amount: '300000', payerId: 'a', participantIds: ['a', 'b', 'c'] },
      { id: 'e2', name: 'Taxi', amount: '100000', payerId: 'b', participantIds: ['b', 'c'] },
    ],
  };

  it('tính số dư và chuyển khoản tối ưu', () => {
    const result = calculateSettlement(bill);
    expect(result.total).toBe('400000');
    const byName = Object.fromEntries(result.settlements.map((s) => [s.personName, s.amountOwed]));
    expect(byName).toEqual({ An: '200000', Bình: '-50000', Chi: '-150000' });
    // Người cần trả lên trước
    expect(result.settlements[0].personName).toBe('Chi');
    expect(result.transactions).toEqual([
      { from: 'Chi', to: 'An', amount: '150000' },
      { from: 'Bình', to: 'An', amount: '50000' },
    ]);
  });

  it('chia không chẵn vẫn làm tròn tới đồng', () => {
    const result = calculateSettlement({
      people: bill.people,
      expenses: [{ id: 'e', name: 'x', amount: '100000', payerId: 'a', participantIds: ['a', 'b', 'c'] }],
    });
    const byName = Object.fromEntries(result.settlements.map((s) => [s.personName, s.amountOwed]));
    expect(byName).toEqual({ An: '66667', Bình: '-33333', Chi: '-33333' });
  });

  it('bill rỗng', () => {
    expect(calculateSettlement({ people: [], expenses: [] }).transactions).toEqual([]);
  });
});

const sample: BillInput = {
  name: 'Đà Lạt',
  people: ['An', 'Bình', 'Chi'],
  expenses: [
    { name: 'Khách sạn', amount: '1tr2', payer: 'an' },
    { name: 'Lẩu', amount: '450k', payer: 'Binh', participants: ['An', 'bình'] },
  ],
  bank: { bank: 'vietcombank', accountNumber: '0123 456 789', accountName: 'NGUYEN VAN AN' },
};

describe('normalizeBill', () => {
  it('khớp tên không phân biệt hoa thường và dấu, đọc số tiền, nhận ngân hàng', () => {
    const { bill } = normalizeBill(sample);
    expect(bill.people.map((p) => p.id)).toEqual(['p1', 'p2', 'p3']);
    expect(bill.expenses[0]).toMatchObject({ amount: '1200000', payerId: 'p1', participantIds: ['p1', 'p2', 'p3'] });
    expect(bill.expenses[1]).toMatchObject({ amount: '450000', payerId: 'p2', participantIds: ['p1', 'p2'] });
    expect(bill.bankCode).toBe('VCB');
    expect(bill.accountNumber).toBe('0123456789');
  });

  it('gom tất cả lỗi một lần', () => {
    try {
      normalizeBill({
        name: '',
        people: ['An', 'an'],
        expenses: [{ name: 'X', amount: 'nhiều', payer: 'Dũng' }],
        bank: { bank: 'không có', accountNumber: '1' },
      });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(BillValidationError);
      const problems = (error as BillValidationError).problems.join('\n');
      expect(problems).toContain('Bill cần có tên');
      expect(problems).toContain('bị trùng');
      expect(problems).toContain('Dũng');
      expect(problems).toContain('nhiều');
      expect(problems).toContain('ngân hàng');
    }
  });
});

describe('buildReport', () => {
  it('có QR cho người cần trả và chi tiết từng người', () => {
    const report = buildReport(normalizeBill(sample));
    expect(report.total).toBe('1650000');
    const chi = report.people.find((p) => p.name === 'Chi')!;
    expect(chi.status).toBe('pay');
    expect(chi.balance).toBe('-400000');
    expect(chi.qrUrl).toContain('https://img.vietqr.io/image/VCB-0123456789-print.png?amount=400000');
    const an = report.people.find((p) => p.name === 'An')!;
    expect(an.qrUrl).toBeUndefined();
    expect(an.paidExpenses).toEqual([{ name: 'Khách sạn', amount: '1200000' }]);
    expect(report.people[0].status).toBe('pay');
  });

  it('cảnh báo khi chưa có khoản chi', () => {
    const report = buildReport(normalizeBill({ name: 'x', people: ['A', 'B'], expenses: [] }));
    expect(report.warnings).toContain('Bill chưa có khoản chi nào.');
  });
});

describe('share', () => {
  it('export rồi import giữ nguyên bill', () => {
    const { bill } = normalizeBill(sample);
    const back = decodeBill(encodeBill(bill))!;
    expect(toBillInput(back)).toEqual({
      ...sample,
      people: ['An', 'Bình', 'Chi'],
      expenses: [
        { name: 'Khách sạn', amount: '1200000', payer: 'An' },
        { name: 'Lẩu', amount: '450000', payer: 'Bình', participants: ['An', 'Bình'] },
      ],
      bank: { bank: 'VCB', accountNumber: '0123456789', accountName: 'NGUYEN VAN AN' },
    });
  });

  it('đọc được link chia sẻ của bản web cũ', () => {
    const legacy: Bill = {
      id: '1700000000000',
      name: 'Cũ',
      date: '2025-01-01T00:00:00.000Z',
      people: [
        { id: 'person-1-0.1', name: 'An' },
        { id: 'person-2-0.2', name: 'Bình' },
      ],
      expenses: [{ id: 'expense-1', name: 'Ăn', amount: '200000.00', payerId: 'person-1-0.1', participantIds: ['person-1-0.1', 'person-2-0.2'] }],
    };
    const url = `https://bill-shared.ndanhkhoi.name.vn/?data=${encodeURIComponent(encodeBill(legacy))}`;
    const input = toBillInput(decodeBill(url)!);
    expect(input.expenses[0]).toEqual({ name: 'Ăn', amount: '200000', payer: 'An' });
    expect(buildReport(normalizeBill(input)).transactions).toEqual([{ from: 'Bình', to: 'An', amount: '100000' }]);
  });

  it('mã hỏng trả về null', () => {
    expect(decodeBill('khong-phai-ma')).toBeNull();
    expect(decodeBill('https://example.com/?x=1')).toBeNull();
  });
});

describe('banks', () => {
  it('tra cứu', () => {
    expect(resolveBankCode('tcb')).toBe('TCB');
    expect(resolveBankCode('Techcombank')).toBe('TCB');
    expect(resolveBankCode('zzz')).toBeUndefined();
    expect(listBanks('vietcom').map((b) => b.code)).toEqual(['VCB']);
    expect(listBanks('mb')[0].code).toBe('MB');
    expect(listBanks().length).toBeGreaterThan(60);
  });
});

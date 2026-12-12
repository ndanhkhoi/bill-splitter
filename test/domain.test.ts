import { describe, expect, it } from 'vitest';
import { BillValidationError, normalizeBill, toBillInput, type BillInput } from '../src/domain/bill-input.js';
import { formatCurrency, parseAmount } from '../src/domain/money.js';
import { buildReport, describeSharers, formatReport } from '../src/domain/report.js';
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
    ['1.200k', '1200000'],
    ['1,250k', '1250000'],
    ['1.5k', '1500'],
    ['2 triệu'.normalize('NFD'), '2000000'],
  ])('%s -> %s', (input, expected) => {
    expect(parseAmount(input as string | number)).toBe(expected);
  });

  it.each(['', 'abc', '0', '-5000', '10xyz', '1.5tr2', 0, 0.3, 1e20, '9'.repeat(20)])('từ chối %s', (input) => {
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

  it('mọi người chuyển cho người đại diện, mỗi người đúng một lần', () => {
    const result = calculateSettlement({ ...bill, collectorId: 'a' });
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

  it('người đại diện được chỉ định thu đủ rồi chuyển lại', () => {
    expect(calculateSettlement({ ...bill, collectorId: 'b' }).transactions).toEqual([
      { from: 'Chi', to: 'Bình', amount: '150000' },
      { from: 'Bình', to: 'An', amount: '200000' },
    ]);
  });

  it('chia không chẵn: người cùng phần trả bằng nhau, người nhận chịu đồng lẻ', () => {
    const result = calculateSettlement({
      people: bill.people,
      expenses: [{ id: 'e', name: 'x', amount: '100000', payerId: 'a', participantIds: ['a', 'b', 'c'] }],
    });
    const byName = Object.fromEntries(result.settlements.map((s) => [s.personName, s.amountOwed]));
    expect(byName).toEqual({ An: '66666', Bình: '-33333', Chi: '-33333' });
  });

  it('số dư, phần phải chịu và chuyển khoản luôn khớp từng đồng', () => {
    // Bộ sinh số cố định để lỗi lặp lại được.
    let seed = 7;
    const random = (max: number) => (seed = (seed * 48271) % 2147483647) % max;
    for (let round = 0; round < 300; round++) {
      const people = Array.from({ length: 2 + random(9) }, (_, i) => `P${i}`);
      const expenses = Array.from({ length: 1 + random(6) }, (_, i) => {
        const sharers = people.filter(() => random(2) === 0);
        // Xen lẫn số tiền rất nhỏ, nơi đồng lẻ ảnh hưởng nhiều nhất.
        return { name: `E${i}`, amount: 1 + random(round % 3 ? 5_000_000 : 5), payer: people[random(people.length)], participants: sharers };
      });
      const report = buildReport(normalizeBill({ name: 'x', people, expenses, collector: people[random(people.length)] }));
      // Trừ người đại diện, mỗi người xuất hiện tối đa một lần.
      const others = report.transactions.map((t) => (t.to === report.collector ? t.from : t.to));
      expect(new Set(others).size).toBe(others.length);
      expect(others).not.toContain(report.collector);
      const moved = new Map(people.map((p) => [p, 0]));
      for (const t of report.transactions) {
        expect(Number(t.amount)).toBeGreaterThan(0);
        moved.set(t.from, moved.get(t.from)! - Number(t.amount));
        moved.set(t.to, moved.get(t.to)! + Number(t.amount));
      }
      for (const p of report.people) {
        expect(moved.get(p.name)).toBe(Number(p.balance));
        expect(Number(p.paid) - Number(p.share)).toBe(Number(p.balance));
      }
    }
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
  collector: 'an',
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
    expect(chi.qr).toMatchObject({ amount: '400000', content: 'Chi Da Lat' });
    expect(chi.qr!.payload).toContain('0006970436'); // BIN Vietcombank
    expect(chi.qr!.payload).toContain('5406400000');
    expect(report.bank).toMatchObject({ code: 'VCB', bin: '970436', shortName: 'Vietcombank' });
    const an = report.people.find((p) => p.name === 'An')!;
    expect(an.qr).toBeUndefined();
    expect(an.paidExpenses).toEqual([{ name: 'Khách sạn', amount: '1200000' }]);
    expect(report.people[0].status).toBe('pay');
  });

  // Sau khi sửa tiền khách sạn, An từ người được nhận thành người phải trả, nhưng vẫn là người đại diện thu.
  const reversed: BillInput = {
    name: 'Đà Lạt',
    people: ['An', 'Bình', 'Chi'],
    expenses: [
      { name: 'Khách sạn', amount: '240k', payer: 'An' },
      { name: 'Lẩu', amount: '450k', payer: 'Bình', participants: ['An', 'Bình'] },
    ],
    bank: { bank: 'VCB', accountNumber: '0123456789' },
    collector: 'An',
  };

  it('người đại diện cũng phải trả tiền: không có QR cho chính mình, góp phần mình khi chuyển lại', () => {
    const report = buildReport(normalizeBill(reversed));
    expect(report.people.filter((p) => p.qr).map((p) => [p.name, p.qr!.amount])).toEqual([['Chi', '80000']]);
    expect(report.transactions).toEqual([
      { from: 'Chi', to: 'An', amount: '80000' },
      { from: 'An', to: 'Bình', amount: '145000' },
    ]);
    expect(report.warnings).toEqual([]);
    expect(formatReport(report)).toContain('Bước 1, chuyển cho An:\n- Chi: 80.000₫\nBước 2, nhận đủ rồi An chuyển lại cho:\n- Bình: 145.000₫');
  });

  it('số tiền trên mã QR luôn bằng số tiền chuyển cho người đại diện', () => {
    const report = buildReport(normalizeBill({ ...sample, collector: 'Chi' }));
    const incoming = report.transactions.filter((t) => t.to === 'Chi').map((t) => [t.from, t.amount]);
    expect(report.people.filter((p) => p.qr).map((p) => [p.name, p.qr!.amount])).toEqual(incoming);
  });

  it('bắt buộc có người đại diện thu khi đã có khoản chi, không tự đoán thay người dùng', () => {
    const { collector: _, ...bill } = reversed;
    expect(() => normalizeBill(bill)).toThrow('Thiếu người đại diện thu');
    expect(() => normalizeBill({ ...bill, collector: ' ', bank: { ...bill.bank!, accountName: 'NGUYEN VAN AN' } })).toThrow('Thiếu người đại diện thu');
    expect(() => normalizeBill({ ...bill, collector: 'Dũng' })).toThrow('Dũng');
    // Bill trống để người dùng tự nhập trên bảng: bảng sẽ hỏi người đại diện trước khi cho thêm khoản chi.
    expect(normalizeBill({ ...bill, expenses: [] }).bill.collectorId).toBeUndefined();
  });

  it('mô tả ngắn người cùng chia khi nhóm đông', () => {
    const all = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
    expect(describeSharers(all, all)).toBe('cả nhóm');
    expect(describeSharers(['A', 'B'], all)).toBe('A, B');
    expect(describeSharers(all.slice(1), all)).toBe('cả nhóm trừ A');
    expect(describeSharers(all.slice(0, 4), all)).toBe('4 người');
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
      collector: 'An',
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
    expect(input.collector).toBeUndefined();
    expect(buildReport(normalizeBill({ ...input, collector: 'An' })).transactions).toEqual([{ from: 'Bình', to: 'An', amount: '100000' }]);
  });

  it('mã hỏng trả về null', () => {
    expect(decodeBill('khong-phai-ma')).toBeNull();
    expect(decodeBill('https://example.com/?x=1')).toBeNull();
  });

  it.each([
    { people: [null] },
    { people: [{ id: 'a' }] },
    { expenses: [{ id: 'e', name: 'E', payerId: 'a', participantIds: ['a'] }] },
    { expenses: [{ id: 'e', name: 'E', amount: 'abc', payerId: 'a', participantIds: ['a'] }] },
    { expenses: [{ id: 'e', name: 'E', amount: '100', payerId: 'a' }] },
  ])('mã giải nén được nhưng sai cấu trúc trả về null: %j', (broken) => {
    const bill = { id: 'x', name: 'X', date: '', people: [{ id: 'a', name: 'A' }], expenses: [], ...broken };
    expect(decodeBill(encodeBill(bill as unknown as Bill))).toBeNull();
  });

  it('khoản không có ai chia không bị biến thành chia đều cho tất cả', () => {
    const input = toBillInput({
      id: 'x',
      name: 'X',
      date: '',
      people: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }],
      expenses: [{ id: 'e', name: 'E', amount: '100000', payerId: 'a', participantIds: [] }],
    });
    expect(buildReport(normalizeBill(input)).transactions).toEqual([]);
  });
});

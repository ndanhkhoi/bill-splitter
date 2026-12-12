import { describe, expect, it } from 'vitest';
import { normalizeBill, type BillInput } from '../src/domain/bill-input.js';
import { buildReport } from '../src/domain/report.js';
import { addPerson, describeChanges, removeExpense, removePerson, renamePerson, saveExpense } from '../src/ui/bill-edit.js';

const bill: BillInput = {
  name: 'Đà Lạt',
  people: ['An', 'Bình', 'Chi'],
  expenses: [
    { name: 'Khách sạn', amount: '900000', payer: 'An' },
    { name: 'Lẩu', amount: '400000', payer: 'Bình', participants: ['An', 'Bình'] },
    { name: 'Vé', amount: '100000', payer: 'An', participants: ['Chi'] },
  ],
};
const balances = (b: BillInput) => Object.fromEntries(buildReport(normalizeBill({ ...b, collector: b.people[0] })).people.map((p) => [p.name, p.balance]));

describe('sửa bill trên bảng', () => {
  it('thêm và sửa khoản chi, chọn đủ người thì lưu là chia đều', () => {
    const added = saveExpense(bill, -1, { name: ' Cà  phê ', amount: '90k', payer: 'Chi' }, ['An', 'Bình', 'Chi']);
    expect(added.expenses.at(-1)).toEqual({ name: 'Cà phê', amount: '90k', payer: 'Chi' });
    const edited = saveExpense(bill, 0, { name: 'Khách sạn', amount: '1tr', payer: 'Chi' }, ['An']);
    expect(edited.expenses[0]).toEqual({ name: 'Khách sạn', amount: '1tr', payer: 'Chi', participants: ['An'] });
    expect(edited.expenses).toHaveLength(3);
    expect(() => saveExpense(bill, 0, bill.expenses[0], [])).toThrow('ít nhất một người');
  });

  it('thêm người: khoản chia đều tính thêm người mới, khoản chia riêng giữ nguyên', () => {
    const next = addPerson(bill, 'Dũng');
    expect(balances(next)).toMatchObject({ Dũng: '-225000', Chi: '-325000' });
  });

  it('đổi tên không làm thay đổi số dư', () => {
    const next = renamePerson(bill, 0, 'An Nguyễn');
    expect(next.expenses[1].participants).toEqual(['An Nguyễn', 'Bình']);
    const before = balances(bill);
    expect(balances(next)).toEqual({ 'An Nguyễn': before.An, Bình: before.Bình, Chi: before.Chi });
  });

  it('liệt kê thay đổi kèm số cũ và số mới cho agent', () => {
    const after: BillInput = {
      ...bill,
      people: ['An', 'Bình', 'Chi', 'Dũng'],
      expenses: [{ ...bill.expenses[0], amount: '90000' }, bill.expenses[2], { name: 'Kem', amount: '60000', payer: 'Chi' }],
      bank: { bank: 'VCB', accountNumber: '0123456789' },
      collector: 'An',
    };
    expect(describeChanges(bill, after)).toEqual([
      'Thêm người: Dũng',
      'Khoản "Khách sạn": 900.000₫ thành 90.000₫',
      'Thêm khoản "Kem": 60.000₫, Chi trả, chia cho cả nhóm',
      'Xoá khoản "Lẩu": 400.000₫',
      'Người đại diện thu: mặc định thành An',
      'Tài khoản nhận tiền: chưa có thành VCB 0123456789',
    ]);
    expect(describeChanges(bill, structuredClone(bill))).toEqual([]);
  });

  it('người đại diện thu: đổi tên theo người, không cho xoá', () => {
    const collected: BillInput = { ...bill, collector: 'Chi' };
    expect(renamePerson(collected, 2, 'Chi Lê').collector).toBe('Chi Lê');
    expect(() => removePerson(collected, 2)).toThrow('Chi đang đại diện thu tiền');
  });

  it('không cho xoá người trả, hoặc người duy nhất chịu một khoản', () => {
    expect(() => removePerson(bill, 0)).toThrow('"Khách sạn", "Vé"');
    expect(() => removePerson(bill, 2)).toThrow('chỉ chia cho Chi');
    const next = removePerson(removeExpense(bill, 2), 2);
    expect(next.people).toEqual(['An', 'Bình']);
    expect(balances(next)).toEqual({ Bình: '-250000', An: '250000' });
  });
});

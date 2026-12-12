import { describe, expect, it } from 'vitest';
import { normalizeBill, type BillInput } from '../src/domain/bill-input.js';
import { buildReport } from '../src/domain/report.js';
import { addPerson, removeExpense, removePerson, renamePerson, saveExpense } from '../src/ui/bill-edit.js';

const bill: BillInput = {
  name: 'Đà Lạt',
  people: ['An', 'Bình', 'Chi'],
  expenses: [
    { name: 'Khách sạn', amount: '900000', payer: 'An' },
    { name: 'Lẩu', amount: '400000', payer: 'Bình', participants: ['An', 'Bình'] },
    { name: 'Vé', amount: '100000', payer: 'An', participants: ['Chi'] },
  ],
};
const balances = (b: BillInput) => Object.fromEntries(buildReport(normalizeBill(b)).people.map((p) => [p.name, p.balance]));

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

  it('không cho xoá người trả, hoặc người duy nhất chịu một khoản', () => {
    expect(() => removePerson(bill, 0)).toThrow('"Khách sạn", "Vé"');
    expect(() => removePerson(bill, 2)).toThrow('chỉ chia cho Chi');
    const next = removePerson(removeExpense(bill, 2), 2);
    expect(next.people).toEqual(['An', 'Bình']);
    expect(balances(next)).toEqual({ Bình: '-250000', An: '250000' });
  });
});

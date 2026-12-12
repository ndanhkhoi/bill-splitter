// Các thao tác sửa bill trên bảng trong khung chat. Hàm thuần: nhận bill, trả bill mới, lỗi thì ném Error tiếng Việt.
import { nameKey, type BillInput } from '../domain/bill-input.js';

type Expense = BillInput['expenses'][number];

const same = (a: string, b: string) => nameKey(a) === nameKey(b);
const clean = (name: string) => name.trim().replace(/\s+/g, ' ');

/** Thêm (index = -1) hoặc sửa một khoản chi. `sharers` là những người cùng chia, đủ cả nhóm thì lưu là chia đều. */
export function saveExpense(bill: BillInput, index: number, expense: Omit<Expense, 'participants'>, sharers: string[]): BillInput {
  if (sharers.length === 0) throw new Error('Chọn ít nhất một người cùng chia.');
  const { name, amount, payer } = expense;
  const next: Expense = { name: clean(name), amount, payer, ...(sharers.length === bill.people.length ? {} : { participants: sharers }) };
  const expenses = index < 0 ? [...bill.expenses, next] : bill.expenses.map((e, i) => (i === index ? next : e));
  return { ...bill, expenses };
}

export function removeExpense(bill: BillInput, index: number): BillInput {
  return { ...bill, expenses: bill.expenses.filter((_, i) => i !== index) };
}

export function addPerson(bill: BillInput, name: string): BillInput {
  // Khoản đang chia đều cho cả nhóm sẽ tự tính thêm người mới.
  return { ...bill, people: [...bill.people, clean(name)] };
}

export function renamePerson(bill: BillInput, index: number, newName: string): BillInput {
  const old = bill.people[index];
  const name = clean(newName);
  const rename = (p: string) => (same(p, old) ? name : p);
  return {
    ...bill,
    people: bill.people.map((p, i) => (i === index ? name : p)),
    expenses: bill.expenses.map((e) => ({
      ...e,
      payer: rename(e.payer),
      ...(e.participants ? { participants: e.participants.map(rename) } : {}),
    })),
  };
}

export function removePerson(bill: BillInput, index: number): BillInput {
  const name = bill.people[index];
  const paid = bill.expenses.filter((e) => same(e.payer, name)).map((e) => `"${e.name}"`);
  if (paid.length) throw new Error(`${name} đang là người trả ${paid.join(', ')}. Đổi người trả trước rồi xoá.`);
  // Danh sách chia rỗng nghĩa là chia đều cho tất cả, nên không được để việc xoá người làm nó rỗng.
  const alone = bill.expenses.filter((e) => e.participants?.length && e.participants.every((p) => same(p, name))).map((e) => `"${e.name}"`);
  if (alone.length) throw new Error(`Khoản ${alone.join(', ')} chỉ chia cho ${name}. Sửa hoặc xoá khoản đó trước.`);
  return {
    ...bill,
    people: bill.people.filter((_, i) => i !== index),
    expenses: bill.expenses.map((e) => (e.participants ? { ...e, participants: e.participants.filter((p) => !same(p, name)) } : e)),
  };
}

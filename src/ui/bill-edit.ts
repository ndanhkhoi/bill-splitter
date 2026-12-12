// Các thao tác sửa bill trên bảng trong khung chat. Hàm thuần: nhận bill, trả bill mới, lỗi thì ném Error tiếng Việt.
import { nameKey, type BillInput } from '../domain/bill-input.js';
import { formatCurrency as money } from '../domain/money.js';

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
    ...(bill.collector ? { collector: rename(bill.collector) } : {}),
    expenses: bill.expenses.map((e) => ({
      ...e,
      payer: rename(e.payer),
      ...(e.participants ? { participants: e.participants.map(rename) } : {}),
    })),
  };
}

export function removePerson(bill: BillInput, index: number): BillInput {
  const name = bill.people[index];
  if (bill.collector && same(bill.collector, name)) throw new Error(`${name} đang đại diện thu tiền. Đổi người thu trước rồi xoá.`);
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

/** Liệt kê thay đổi giữa hai bản bill để gửi cho agent, có số cũ và số mới để dễ phát hiện gõ nhầm. */
export function describeChanges(before: BillInput, after: BillInput): string[] {
  const changes: string[] = [];
  if (before.name !== after.name) changes.push(`Tên bill: "${before.name}" thành "${after.name}"`);

  const gone = before.people.filter((p) => !after.people.includes(p));
  const joined = after.people.filter((p) => !before.people.includes(p));
  if (gone.length) changes.push(`Bỏ người: ${gone.join(', ')}`);
  if (joined.length) changes.push(`Thêm người: ${joined.join(', ')}`);

  // Ghép khoản cùng tên trước, phần còn lại ở cùng vị trí thì coi là đổi tên.
  const pairs = new Map<Expense, Expense>();
  const unused = new Set(before.expenses);
  const match = (test: (old: Expense, next: Expense, index: number) => boolean) =>
    after.expenses.forEach((next, index) => {
      const old = pairs.has(next) ? undefined : [...unused].find((candidate) => test(candidate, next, index));
      if (!old) return;
      pairs.set(next, old);
      unused.delete(old);
    });
  match((old, next, index) => old.name === next.name && before.expenses[index] === old);
  match((old, next) => old.name === next.name);
  if (before.expenses.length === after.expenses.length) match((old, _next, index) => before.expenses[index] === old);

  const sharers = (e: Expense) => e.participants?.join(', ') ?? 'cả nhóm';
  for (const next of after.expenses) {
    const old = pairs.get(next);
    if (!old) {
      changes.push(`Thêm khoản "${next.name}": ${money(next.amount)}, ${next.payer} trả, chia cho ${sharers(next)}`);
      continue;
    }
    const parts = [
      old.name !== next.name && `đổi tên thành "${next.name}"`,
      old.amount !== next.amount && `${money(old.amount)} thành ${money(next.amount)}`,
      old.payer !== next.payer && `người trả ${old.payer} thành ${next.payer}`,
      sharers(old) !== sharers(next) && `chia cho ${sharers(next)}`,
    ].filter(Boolean);
    if (parts.length) changes.push(`Khoản "${old.name}": ${parts.join('; ')}`);
  }
  for (const old of unused) changes.push(`Xoá khoản "${old.name}": ${money(old.amount)}`);

  if (before.collector !== after.collector) changes.push(`Người đại diện thu: ${before.collector ?? 'mặc định'} thành ${after.collector ?? 'mặc định'}`);
  const account = (b: BillInput) => (b.bank ? [b.bank.bank, b.bank.accountNumber, b.bank.accountName].filter(Boolean).join(' ') : 'chưa có');
  if (account(before) !== account(after)) changes.push(`Tài khoản nhận tiền: ${account(before)} thành ${account(after)}`);
  return changes;
}

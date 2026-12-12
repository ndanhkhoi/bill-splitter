import { App, applyDocumentTheme } from '@modelcontextprotocol/ext-apps';
import { offlineBanks, type Bank } from '../domain/banks.js';
import { normalizeBill, toBillInput, type BillInput } from '../domain/bill-input.js';
import { logoSvg } from '../domain/logo.js';
import { formatCurrency as money, parseAmount } from '../domain/money.js';
import { qrPng, toBase64 } from '../domain/png.js';
import { qrSvg } from '../domain/qr-art.js';
import { buildReport, describeSharers, formatReport, type PersonReport, type SettlementReport } from '../domain/report.js';
import { addPerson, describeChanges, removeExpense, removePerson, renamePerson, saveExpense } from './bill-edit.js';

const TABS = { result: 'Kết quả', expenses: 'Khoản chi', qr: 'Mã QR' } as const;
type Tab = keyof typeof TABS;
/** Form đang mở. index = -1 là thêm mới. */
type Editing = { kind: 'expense' | 'person'; index: number } | { kind: 'bank' | 'name' } | undefined;

const root = document.getElementById('app')!;
const app = new App({ name: 'Chia Bill', version: '1.0.0' });

// bill bỏ trống nghĩa là host không gửi dữ liệu gốc: bảng vẫn xem được nhưng không sửa được.
let bill: BillInput | undefined;
let report: SettlementReport;
let banks: readonly Bank[] = offlineBanks();
let tab: Tab = 'result';
let editing: Editing;
let formError = '';
let notice = '';
let undo: BillInput | undefined;
let qrName = '';
let sync: 'idle' | 'sending' | 'done' | 'manual' | 'failed' | 'asked' = 'idle';
let asking = false;
/** Bill agent đã xem lần gần nhất, để biết người dùng sửa những gì từ đó. */
let reviewed: BillInput | undefined;
/** Các danh sách dài người dùng đã bấm xem hết. */
const expanded = new Set<string>();

function esc(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

const can = () => {
  const caps = app.getHostCapabilities();
  return { download: !!caps?.downloadFile, tools: !!caps?.serverTools, context: !!caps?.updateModelContext, message: !!caps?.message };
};

// ---------- Biểu tượng cùng một bộ nét 1.75px ----------

const svg = (paths: string, cls = '') =>
  `<svg${cls ? ` class="${cls}"` : ''} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;

const ICON = {
  pencil: svg('<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z"/>'),
  download: svg('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>'),
  chevron: svg('<path d="m6 9 6 6 6-6"/>', 'chev'),
  plus: svg('<path d="M12 5v14"/><path d="M5 12h14"/>'),
  qr: svg('<rect width="5" height="5" x="3" y="3" rx="1"/><rect width="5" height="5" x="16" y="3" rx="1"/><rect width="5" height="5" x="3" y="16" rx="1"/><path d="M21 16h-3a2 2 0 0 0-2 2v3"/><path d="M21 21v.01"/><path d="M12 7v3a2 2 0 0 1-2 2H7"/><path d="M3 12h.01"/><path d="M12 3h.01"/><path d="M12 16v.01"/><path d="M16 12h1"/><path d="M21 12v.01"/><path d="M12 21v-1"/>'),
  bank: svg('<line x1="3" y1="22" x2="21" y2="22"/><line x1="6" y1="18" x2="6" y2="11"/><line x1="10" y1="18" x2="10" y2="11"/><line x1="14" y1="18" x2="14" y2="11"/><line x1="18" y1="18" x2="18" y2="11"/><polygon points="12 2 20 7 4 7"/>'),
  undo: svg('<path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"/>'),
  check: svg('<path d="M20 6 9 17l-5-5"/>'),
};

// ---------- Giao diện ----------

/** Danh sách dài chỉ hiện vài mục đầu, kèm nút xem hết. */
function limited(key: string, items: string[], limit: number, wrap = (button: string) => `<li class="more">${button}</li>`): string {
  if (items.length <= limit + 2 || expanded.has(key)) return items.join('');
  return items.slice(0, limit).join('') + wrap(`<button class="more-button" data-action="expand" data-key="${key}">Xem tất cả ${items.length}</button>`);
}

/** Bill bắt buộc có người đại diện thu. Chưa có thì hỏi ngay trên đầu mọi tab. */
function collectorPrompt(): string {
  if (!bill || bill.collector || !bill.people.length || editing?.kind === 'bank') return '';
  return `<section class="required" role="group" aria-labelledby="ask-collector"><h2 id="ask-collector">Ai đại diện thu tiền? (bắt buộc)</h2>
    <p class="hint">Mọi người chuyển cho người này, rồi người này chuyển lại cho ai cần nhận. Chọn xong mới thêm được khoản chi.</p>
    <div class="chips">${bill.people.map((p) => `<button class="chip" data-action="choose-collector" data-name="${esc(p)}">${avatar(p)}<span>${esc(p)}</span></button>`).join('')}</div></section>`;
}

/** Một nhóm chuyển khoản cùng chiều: cùng chuyển cho người đại diện, hoặc người đại diện chuyển lại. */
function transferList(key: string, rows: Array<{ name: string; amount: string }>): string {
  const payers = new Set(report.people.filter((p) => p.qr).map((p) => p.name));
  const items = rows.map(
    ({ name, amount }) => `<li>
      <span class="who">${avatar(name)}<b>${esc(name)}</b></span>
      <span class="transfer-right">
        <span class="amount">${money(amount)}</span>
        ${key === 'incoming' && payers.has(name) ? `<button class="qr-jump" data-action="show-qr" data-name="${esc(name)}" aria-label="Mở mã QR của ${esc(name)}">${ICON.qr}<span>QR</span></button>` : ''}
      </span>
    </li>`,
  );
  return `<ul class="transfers">${limited(key, items, 8)}</ul>`;
}

const HUES = [250, 25, 150, 305, 70, 200, 345, 110];

function avatar(name: string): string {
  const people = bill?.people ?? report.people.map((p) => p.name);
  const hue = HUES[Math.max(0, people.indexOf(name)) % HUES.length];
  // Người Việt gọi nhau bằng tên cuối: "Nguyễn Văn An" hiện chữ A.
  const initial = [...(name.split(' ').at(-1) ?? '')][0] ?? '?';
  return `<span class="avatar" style="--hue:${hue}" aria-hidden="true">${esc(initial.toUpperCase())}</span>`;
}

const errorLine = () => `<p class="error" role="alert">${esc(formError)}</p>`;
const formActions = (remove = '') =>
  `<div class="actions"><button type="button" class="primary" data-action="save">Lưu</button><button type="button" class="secondary" data-action="cancel">Huỷ</button>${remove}</div>`;

function header(): string {
  const name =
    editing?.kind === 'name'
      ? `<form data-form="name" class="name-form"><input name="name" aria-label="Tên bill" value="${esc(report.billName)}" maxlength="200" required><button type="button" class="primary" data-action="save">Lưu</button><button type="button" class="ghost" data-action="cancel">Huỷ</button></form>`
      : `<h1>${esc(report.billName)}</h1>${bill ? `<button class="ghost" data-action="edit-name" aria-label="Đổi tên bill">${ICON.pencil}<span>Đổi tên</span></button>` : ''}`;
  const { download, tools } = can();
  return `<header class="top">
    <div class="top-row">
      <div class="title"><span class="brand-badge">${logoSvg({ left: '#fff', right: '#a9d4ff', lines: '#0064b5' })}</span>${name}</div>
      ${bill && download && tools ? `<button class="secondary" data-action="pdf">${ICON.download}<span>Lưu PDF</span></button>` : ''}
    </div>
    <div class="sum">
      <div class="sum-total"><small>Tổng chi</small><strong>${money(report.total)}</strong></div>
      <div class="meta-pills">
        <span class="pill">${report.peopleCount} người</span>
        <span class="pill">${report.expenseCount} khoản chi</span>
      </div>
    </div>
  </header>`;
}

function tabs(): string {
  const qrCount = report.people.filter((p) => p.qr).length;
  const counts: Record<Tab, number | undefined> = {
    result: undefined,
    expenses: report.expenseCount,
    qr: qrCount || undefined,
  };
  return `<div class="tabs" role="tablist">${(Object.keys(TABS) as Tab[])
    .map((t) => {
      const badge = counts[t] !== undefined ? `<span class="tab-count">${counts[t]}</span>` : '';
      return `<button role="tab" id="tab-${t}" aria-controls="panel" aria-selected="${t === tab}" tabindex="${t === tab ? 0 : -1}" data-action="tab" data-tab="${t}"><span>${TABS[t]}</span>${badge}</button>`;
    })
    .join('')}</div>`;
}

function noticeBar(): string {
  if (!notice && sync === 'idle') return '';
  const sub = {
    idle: '',
    sending: 'Đang báo cho agent...',
    done: 'Agent đã nhận bill mới.',
    manual: can().message ? 'Agent chưa biết thay đổi này.' : 'Agent chưa biết thay đổi này. Nhắn lại cho agent khi cần.',
    failed: 'Chưa báo được cho agent.',
    asked: 'Đã gửi cho agent xem lại.',
  }[sync];
  const changed = !!bill && !!reviewed && describeChanges(reviewed, bill).length > 0;
  const askBtn = can().message && changed && !asking ? '<button class="primary" data-action="ask-agent">Sửa xong, hỏi agent</button>' : '';
  const syncBtn = askBtn || (sync === 'failed' ? '<button class="secondary" data-action="retry-sync">Thử lại</button>' : '');
  const undoBtn = undo ? `<button class="secondary" data-action="undo">${ICON.undo}<span>Hoàn tác</span></button>` : '';
  return `<div class="notice" role="status">
    <span class="notice-text"><span class="sync-dot ${sync}" aria-hidden="true"></span><span>${esc(notice)}</span>${sub ? `<span class="notice-sub">${esc(sub)}</span>` : ''}</span>
    ${syncBtn || undoBtn ? `<span class="notice-actions">${syncBtn}${undoBtn}</span>` : ''}
  </div>`;
}

function resultPanel(): string {
  const collector = report.collector ?? '';
  const incoming = report.transactions.filter((t) => t.to === collector).map((t) => ({ name: t.from, amount: t.amount }));
  const outgoing = report.transactions.filter((t) => t.from === collector).map((t) => ({ name: t.to, amount: t.amount }));
  const both = incoming.length > 0 && outgoing.length > 0;
  const transfers = report.transactions.length
    ? `<div class="account">
        <span class="account-meta">${avatar(collector)}<span><b>${esc(collector)} đại diện thu</b><small>Thu tiền rồi chuyển lại cho ai cần nhận</small></span></span>
        ${bill ? `<button class="secondary" data-action="edit-bank">${ICON.pencil}<span>Đổi người thu</span></button>` : ''}
      </div>
      ${incoming.length ? `<section><h2>${both ? 'Bước 1: chuyển' : 'Chuyển'} cho ${esc(collector)}</h2>${transferList('incoming', incoming)}</section>` : ''}
      ${outgoing.length ? `<section><h2>${both ? `Bước 2: nhận đủ, ${esc(collector)}` : esc(collector)} chuyển lại cho</h2>${transferList('outgoing', outgoing)}</section>` : ''}`
    : `<div class="empty">
        <span class="empty-icon">${ICON.check}</span>
        <p>${report.expenseCount ? 'Mọi người đã cân bằng, không ai cần chuyển thêm.' : 'Chưa có khoản chi nào trong bill này.'}</p>
        ${bill && !report.expenseCount && (bill.collector || !bill.people.length) ? `<button class="primary" data-action="new-expense">${ICON.plus}<span>Thêm khoản chi</span></button>` : ''}
      </div>`;

  const value = (p: PersonReport) => Math.abs(Number(p.balance));
  const max = Math.max(1, ...report.people.map(value));
  const people = limited('balances', report.people
    .map((p) => {
      const label = p.status === 'pay' ? `Trả thêm ${money(p.balance.slice(1))}` : p.status === 'receive' ? `Nhận lại ${money(p.balance)}` : 'Đã cân bằng';
      const items = !bill ? '' : [
        ...p.paidExpenses.map((e) => `<li><span>Đã trả ${esc(e.name)}</span><span class="line-val in">+${money(e.amount)}</span></li>`),
        ...p.shares.map((s) => `<li><span>Phần ${esc(s.name)} (chia ${s.splitBetween})</span><span class="line-val out">−${money(s.share)}</span></li>`),
      ].join('');
      return `<li><details><summary>
        ${avatar(p.name)}
        <span class="person">
          <b>${esc(p.name)}</b>
          <small>Đã trả ${money(p.paid)} · Phần chịu ${money(p.share)}</small>
          ${p.status !== 'even' ? `<span class="bar ${p.status}"><i style="width:${Math.max(6, (value(p) / max) * 100)}%"></i></span>` : ''}
        </span>
        <span class="person-meta"><span class="status-pill ${p.status}">${label}</span>${ICON.chevron}</span>
      </summary>
      <div class="person-detail">
        <ul class="lines">${items || `<li><span>${bill ? 'Chưa tham gia khoản nào.' : 'Nhắn agent để xem chi tiết từng khoản.'}</span></li>`}</ul>
        ${p.qr ? `<button class="secondary" data-action="show-qr" data-name="${esc(p.name)}">${ICON.qr}<span>Mở mã QR của ${esc(p.name)}</span></button>` : ''}
      </div></details></li>`;
    }), 8);

  const warnings = report.expenseCount ? report.warnings.map((w) => `<p class="hint">${esc(w)}</p>`).join('') : '';
  return `${transfers}
    ${people && report.expenseCount ? `<section><h2>Số dư từng người</h2><ul class="card-list people">${people}</ul></section>` : ''}${warnings}`;
}

function expenseForm(b: BillInput, index: number): string {
  const e = b.expenses[index];
  return `<form data-form="expense" class="editor">
    <div class="fields">
      <label>Tên khoản<input name="name" value="${esc(e?.name ?? '')}" maxlength="200" required placeholder="Ví dụ: Lẩu, Tiền xe" autocomplete="off"></label>
      <label>Số tiền<input name="amount" value="${e ? esc(money(e.amount).slice(0, -1)) : ''}" maxlength="40" required placeholder="450k, 1tr2" autocomplete="off" aria-describedby="preview"><output id="preview"></output></label>
      <label>Người trả<select name="payer">${b.people.map((p) => `<option${p === e?.payer ? ' selected' : ''}>${esc(p)}</option>`).join('')}</select></label>
    </div>
    <fieldset><legend>Chia cho</legend>${b.people.length > 5 ? '<div class="bulk"><button type="button" data-action="check-all">Chọn tất cả</button><button type="button" data-action="check-none">Bỏ chọn hết</button></div>' : ''}${b.people
      .map((p) => `<label class="check"><input type="checkbox" name="sharer" value="${esc(p)}"${!e?.participants || e.participants.includes(p) ? ' checked' : ''}><span>${esc(p)}</span></label>`)
      .join('')}</fieldset>
    ${errorLine()}${formActions(index >= 0 ? '<button type="button" class="danger" data-action="remove-expense">Xoá khoản này</button>' : '')}
  </form>`;
}

function expensesPanel(): string {
  if (!bill) {
    return '<div class="empty"><p>Ứng dụng này chưa gửi đủ dữ liệu gốc để sửa trực tiếp. Hãy nhắn agent nếu cần chỉnh bill.</p></div>';
  }
  const b = bill;
  const person = editing?.kind === 'person' ? editing.index : undefined;
  const people = `<div class="chips">${limited('members', b.people
    .map((p, i) => `<button class="chip" data-action="edit-person" data-index="${i}" aria-expanded="${person === i}" aria-label="Sửa ${esc(p)}">${avatar(p)}<span>${esc(p)}</span></button>`), 12, (button) => button)}<button class="chip add" data-action="edit-person" data-index="-1" aria-expanded="${person === -1}">${ICON.plus}<span>Thêm người</span></button></div>
    ${
      person === undefined
        ? ''
        : `<form data-form="person" class="editor"><div class="fields"><label>${person < 0 ? 'Tên người mới' : 'Đổi tên thành viên'}<input name="name" value="${esc(b.people[person] ?? '')}" maxlength="200" required autocomplete="off"></label></div>
          ${person < 0 && b.expenses.some((e) => !e.participants) ? '<p class="hint">Các khoản đang chia đều cho cả nhóm sẽ tự động tính thêm người này.</p>' : ''}
          ${errorLine()}${formActions(person >= 0 ? '<button type="button" class="danger" data-action="remove-person">Xoá khỏi bill</button>' : '')}</form>`
    }`;
  const current = editing?.kind === 'expense' ? editing.index : undefined;
  const list = limited('expenses', b.expenses
    .map((e, i) =>
      current === i
        ? `<li>${expenseForm(b, i)}</li>`
        : `<li><button class="expense" data-action="edit-expense" data-index="${i}">${avatar(e.payer)}<span class="person"><b>${esc(e.name)}</b>
            <small>${esc(e.payer)} trả · ${e.participants ? `Chia cho ${esc(describeSharers(e.participants, b.people))}` : 'Chia đều cả nhóm'}</small></span>
            <span class="expense-right"><span class="amount">${money(e.amount)}</span><span class="edit-icon" aria-hidden="true">${ICON.pencil}</span></span></button></li>`,
    ), 12);
  const listWrap =
    list || current === -1
      ? `<ul class="card-list expenses">${list}${current === -1 ? `<li>${expenseForm(b, -1)}</li>` : ''}</ul>`
      : '';
  return `<section><h2>Người tham gia (${b.people.length})</h2>${people}</section>
    <section><h2>Khoản chi (${b.expenses.length})</h2>${listWrap}
    ${current === -1 || (b.people.length && !b.collector) ? '' : b.people.length ? `<button class="wide" data-action="new-expense">${ICON.plus}<span>Thêm khoản chi</span></button>` : '<div class="empty"><p>Thêm người tham gia trước, rồi thêm khoản chi.</p></div>'}</section>`;
}

function bankForm(): string {
  const { bank, collector } = report;
  return `<form data-form="bank" class="editor"><p class="hint">Một người thu tiền của cả nhóm rồi chuyển lại cho ai cần nhận. Có tài khoản của người đó thì mỗi người có một mã QR.</p><div class="fields">
    <label>Người đại diện thu<select name="collector" required>${report.collector ? '' : '<option value="">Chọn người thu</option>'}${(bill?.people ?? []).map((p) => `<option${p === collector ? ' selected' : ''}>${esc(p)}</option>`).join('')}</select></label>
    <label>Ngân hàng<input name="bank" list="banks" value="${esc(bank?.code ?? '')}" maxlength="60" placeholder="VCB, Techcombank, MB..." autocomplete="off"></label>
    <label>Số tài khoản<input name="accountNumber" value="${esc(bank?.accountNumber ?? '')}" maxlength="40" autocomplete="off"></label>
    <label>Chủ tài khoản (tuỳ chọn)<input name="accountName" value="${esc(bank?.accountName ?? '')}" maxlength="100" autocomplete="off"></label></div>
    <datalist id="banks">${banks.map((b) => `<option value="${esc(b.code)}">${esc(b.shortName)}</option>`).join('')}</datalist>
    ${errorLine()}${formActions(bank ? '<button type="button" class="danger" data-action="remove-bank">Bỏ tài khoản</button>' : '')}</form>`;
}

function qrPanel(): string {
  if (editing?.kind === 'bank') return `<section><h2>Người đại diện thu</h2>${bankForm()}</section>`;
  const { bank } = report;
  if (!bank) {
    return `<div class="empty">
      <span class="empty-icon">${ICON.bank}</span>
      <p>${report.collector ? `Thêm tài khoản của ${esc(report.collector)}` : 'Chọn người đại diện thu và thêm tài khoản của họ'} để tạo sẵn mã QR đúng số tiền cho từng người cần chuyển.</p>
      ${bill ? `<button class="primary" data-action="edit-bank">${ICON.plus}<span>Thêm tài khoản</span></button>` : ''}
    </div>`;
  }
  const account = `<div class="account">
    <span class="account-meta">
      <span class="account-icon">${ICON.bank}</span>
      <span><b>${esc(bank.shortName)} · ${esc(bank.accountNumber)}</b><small>${esc([report.collector && `${report.collector} đại diện thu`, bank.accountName].filter(Boolean).join(' · '))}</small></span>
    </span>
    ${bill ? `<button class="secondary" data-action="edit-bank">${ICON.pencil}<span>Đổi tài khoản</span></button>` : ''}
  </div>`;
  const payers = report.people.filter((p) => p.qr);
  const person = payers.find((p) => p.name === qrName) ?? payers[0];
  if (!person?.qr) {
    return `${account}<div class="empty"><span class="empty-icon">${ICON.check}</span><p>Không ai cần quét mã.</p></div>`;
  }
  const selector =
    payers.length > 6
      ? `<label>Người chuyển khoản<select name="qr-person">${payers.map((p) => `<option value="${esc(p.name)}"${p === person ? ' selected' : ''}>${esc(p.name)}, ${money(p.qr!.amount)}</option>`).join('')}</select></label>`
      : payers.length > 1
      ? `<div class="chips" role="group" aria-label="Chọn người chuyển khoản">${payers
          .map(
            (p) =>
              `<button class="chip" data-action="show-qr" data-name="${esc(p.name)}" aria-pressed="${p === person}">${avatar(p.name)}<span>${esc(p.name)}</span><span class="chip-amt">${money(p.qr!.amount)}</span></button>`,
          )
          .join('')}</div>`
      : '';
  return `${selector}
    <div class="qr-wrap">
      <figure class="ticket">
        <figcaption class="ticket-head">
          <span class="ticket-who">${esc(person.name)} chuyển khoản</span>
          <strong class="ticket-amt">${money(person.qr.amount)}</strong>
        </figcaption>
        <div class="ticket-qr">${qrSvg(person.qr.payload, { margin: 2 })}</div>
        <div class="ticket-tear" aria-hidden="true"></div>
        <div class="ticket-info">
          <div class="ticket-row"><span>Ngân hàng</span><b>${esc(bank.shortName)}</b></div>
          <div class="ticket-row"><span>Số tài khoản</span><b>${esc(bank.accountNumber)}</b></div>
          ${bank.accountName ? `<div class="ticket-row"><span>Chủ tài khoản</span><b>${esc(bank.accountName)}</b></div>` : ''}
          <div class="ticket-row"><span>Nội dung</span><b>${esc(person.qr.content)}</b></div>
        </div>
      </figure>
      ${can().download ? `<div class="qr-actions"><button class="primary" data-action="save-qr">${ICON.download}<span>Tải ảnh QR</span></button></div>` : ''}
    </div>
    ${account}`;
}

/** Vẽ lại toàn bộ. focus là selector của phần tử nhận con trỏ sau khi vẽ. */
function render(focus?: string): void {
  const panel = { result: resultPanel, expenses: expensesPanel, qr: qrPanel }[tab]();
  root.innerHTML = `${header()}${tabs()}${noticeBar()}<div id="panel" class="panel" role="tabpanel" aria-labelledby="tab-${tab}">${collectorPrompt()}${panel}</div>`;
  updatePreview();
  if (focus) root.querySelector<HTMLElement>(focus)?.focus();
}

function updatePreview(): void {
  const input = root.querySelector<HTMLInputElement>('[name="amount"]');
  if (!input) return;
  let text = '';
  try {
    if (input.value.trim()) text = `= ${money(parseAmount(input.value))}`;
  } catch {
    text = 'Chưa đọc được, thử 450k hoặc 1tr2';
  }
  root.querySelector('#preview')!.textContent = text;
}

// ---------- Sửa bill ----------

function messageOf(error: unknown): string {
  const text = error instanceof Error ? error.message : 'Có lỗi, thử lại.';
  return text.replace(/^Bill chưa hợp lệ:\n- /, '').replace(/\n- /g, ' ').replace(' Dùng tool list_banks để tra mã.', ' Thử chọn trong danh sách gợi ý.');
}

function load(next: BillInput): void {
  const normalized = normalizeBill(next, banks);
  report = buildReport(normalized);
  bill = toBillInput(normalized.bill);
}

function commit(change: (current: BillInput) => BillInput, message: string, focus: string): void {
  const before = bill!;
  try {
    load(change(before));
  } catch (error) {
    // Chỉ thay dòng lỗi, giữ nguyên những gì người dùng đang gõ.
    formError = messageOf(error);
    const line = root.querySelector('.error');
    if (line) line.textContent = formError;
    else {
      notice = formError;
      render();
    }
    return;
  }
  undo = before;
  notice = message;
  editing = undefined;
  formError = '';
  scheduleSync();
  render(focus);
}

function open(next: Editing, focus = 'form input'): void {
  editing = next;
  formError = '';
  render(focus);
}

// ---------- Báo cho agent ----------

let syncTimer: ReturnType<typeof setTimeout> | undefined;
let revision = 0;

function contextText(): string {
  return (
    'Người dùng vừa sửa bill trực tiếp trên bảng Chia Bill. Đây là bill mới nhất, thay cho mọi bản trước. Dùng đúng bill này cho các lần gọi tool sau.\n' +
    `${JSON.stringify(bill)}\n\nKết quả hiện tại:\n${formatReport(report)}`
  );
}

function scheduleSync(): void {
  revision++;
  clearTimeout(syncTimer);
  if (!can().context) {
    sync = 'manual';
    return;
  }
  sync = 'sending';
  syncTimer = setTimeout(() => void sendContext(), 400);
}

/** Trả về true nếu agent đã nhận được đúng bản bill mới nhất. */
async function sendContext(): Promise<boolean> {
  const sent = revision;
  let result: typeof sync = 'done';
  try {
    await app.updateModelContext({ content: [{ type: 'text', text: contextText() }] });
  } catch {
    result = 'failed';
  }
  if (sent !== revision) return false; // Đã có lần sửa mới hơn, lần đó sẽ tự báo.
  sync = result;
  refreshNotice();
  return result === 'done';
}

/** Gửi một tin nhắn thay người dùng để agent xem lại bill và trả lời ngay. */
async function askAgent(): Promise<void> {
  const asked = bill!;
  asking = true;
  sync = 'sending';
  refreshNotice();
  const changes = describeChanges(reviewed!, asked);
  clearTimeout(syncTimer);
  const synced = can().context && (await sendContext());
  // Agent chưa nhận được bill qua ngữ cảnh thì gửi kèm ngay trong tin nhắn.
  const full = synced ? '' : `\n\n${contextText()}`;
  const text = `Mình vừa sửa bill trên bảng:\n${changes.map((c) => `- ${c}`).join('\n')}\nXem lại giúp mình có gì chưa ổn không.${full}`;
  try {
    const { isError } = await app.sendMessage({ role: 'user', content: [{ type: 'text', text }] });
    if (isError) throw new Error('message');
    reviewed = asked;
    sync = 'asked';
  } catch {
    sync = 'failed';
  }
  asking = false;
  refreshNotice();
}

/** Chỉ thay thanh thông báo, không vẽ lại form người dùng đang gõ dở. */
function refreshNotice(): void {
  const bar = root.querySelector('.notice');
  if (bar) bar.outerHTML = noticeBar();
}

// ---------- Tải file ----------

async function busy(button: HTMLButtonElement, label: string, failed: string, work: () => Promise<void>): Promise<void> {
  const original = button.innerHTML;
  button.disabled = true;
  button.textContent = label;
  try {
    await work();
    button.innerHTML = original;
  } catch {
    button.textContent = failed;
  }
  button.disabled = false;
}

async function savePdf(): Promise<void> {
  const result = await app.callServerTool({ name: 'export_pdf', arguments: { bill } });
  const file = result.content.find((c) => c.type === 'resource');
  if (result.isError || !file) throw new Error('export_pdf');
  const { isError } = await app.downloadFile({ contents: [file] });
  if (isError) throw new Error('download');
}

async function saveQr(): Promise<void> {
  const payers = report.people.filter((p) => p.qr);
  const { qr } = (payers.find((p) => p.name === qrName) ?? payers[0])!;
  const blob = toBase64(await qrPng(qr!.payload, { scale: 12 }));
  const file = `qr-${qr!.content.replace(/\s+/g, '-') || 'chuyen-khoan'}.png`;
  const { isError } = await app.downloadFile({ contents: [{ type: 'resource', resource: { uri: `file:///${file}`, mimeType: 'image/png', blob } }] });
  if (isError) throw new Error('download');
}

// ---------- Sự kiện ----------

root.addEventListener('click', (event) => {
  const button = (event.target as Element).closest<HTMLButtonElement>('[data-action]');
  if (!button) return;
  const index = Number(button.dataset.index);
  switch (button.dataset.action) {
    case 'tab':
      tab = button.dataset.tab as Tab;
      return open(undefined, `#tab-${tab}`);
    case 'show-qr':
      qrName = button.dataset.name!;
      tab = 'qr';
      return open(undefined, '[aria-pressed="true"]');
    case 'edit-name':
      return open({ kind: 'name' });
    case 'new-expense':
      tab = 'expenses';
      expanded.add('expenses');
      if (!bill!.people.length) return open({ kind: 'person', index: -1 });
      return open({ kind: 'expense', index: -1 });
    case 'edit-expense':
      return open({ kind: 'expense', index });
    case 'edit-person':
      return open({ kind: 'person', index });
    case 'edit-bank':
      tab = 'qr';
      return open({ kind: 'bank' }, '[name="collector"]');
    case 'save':
      return saveForm(button.closest('form')!);
    case 'choose-collector': {
      const name = button.dataset.name!;
      return commit((b) => ({ ...b, collector: name }), `${name} đại diện thu.`, '[data-action="new-expense"]');
    }
    case 'cancel':
      return open(undefined, `#tab-${tab}`);
    case 'remove-expense': {
      const at = (editing as { index: number }).index;
      return commit((b) => removeExpense(b, at), `Đã xoá "${bill!.expenses[at].name}".`, '[data-action="undo"]');
    }
    case 'remove-person': {
      const at = (editing as { index: number }).index;
      return commit((b) => removePerson(b, at), `Đã xoá ${bill!.people[at]}.`, '[data-action="undo"]');
    }
    case 'remove-bank':
      return commit(({ bank: _, ...rest }) => rest, 'Đã bỏ tài khoản nhận tiền.', '[data-action="undo"]');
    case 'undo': {
      const previous = undo!;
      commit(() => previous, 'Đã hoàn tác.', `#tab-${tab}`);
      undo = undefined;
      return refreshNotice();
    }
    case 'ask-agent':
      return void askAgent();
    case 'retry-sync':
      scheduleSync();
      return refreshNotice();
    case 'expand':
      expanded.add(button.dataset.key!);
      return render();
    case 'check-all':
    case 'check-none':
      button.closest('form')!.querySelectorAll<HTMLInputElement>('[name="sharer"]').forEach((box) => (box.checked = button.dataset.action === 'check-all'));
      return;
    case 'pdf':
      return void busy(button, 'Đang tạo...', 'Lỗi, thử lại', savePdf);
    case 'save-qr':
      return void busy(button, 'Đang tải...', 'Lỗi, thử lại', saveQr);
  }
});

// Không dùng sự kiện submit: host có thể nhúng bảng trong sandbox không cho phép gửi form.
function saveForm(form: HTMLFormElement): void {
  if (!form.reportValidity()) return;
  const data = new FormData(form);
  const text = (key: string) => String(data.get(key) ?? '').trim();
  switch (form.dataset.form) {
    case 'name':
      return commit((b) => ({ ...b, name: text('name') }), 'Đã đổi tên bill.', '[data-action="edit-name"]');
    case 'expense': {
      const { index } = editing as { index: number };
      const expense = { name: text('name'), amount: text('amount'), payer: text('payer') };
      return commit(
        (b) => saveExpense(b, index, expense, data.getAll('sharer').map(String)),
        `${index < 0 ? 'Đã thêm' : 'Đã sửa'} "${expense.name}".`,
        '[data-action="new-expense"]',
      );
    }
    case 'person': {
      const { index } = editing as { index: number };
      return commit(
        (b) => (index < 0 ? addPerson(b, text('name')) : renamePerson(b, index, text('name'))),
        index < 0 ? `Đã thêm ${text('name')}.` : `Đã đổi tên thành ${text('name')}.`,
        '.chip.add',
      );
    }
    case 'bank': {
      const accountName = text('accountName');
      const account = { bank: text('bank'), accountNumber: text('accountNumber'), ...(accountName ? { accountName } : {}) };
      return commit(
        // Để trống cả ngân hàng lẫn số tài khoản là chỉ chọn người thu, chưa cần mã QR.
        ({ bank: _, ...b }) => ({ ...b, collector: text('collector'), ...(account.bank || account.accountNumber ? { bank: account } : {}) }),
        `${text('collector')} đại diện thu.`,
        '[data-action="edit-bank"]',
      );
    }
  }
}

root.addEventListener('change', (event) => {
  const select = event.target as HTMLSelectElement;
  if (select.name === 'collector') {
    // Tài khoản cũ là của người thu cũ, giữ lại sẽ chuyển nhầm.
    for (const name of ['bank', 'accountNumber', 'accountName']) root.querySelector<HTMLInputElement>(`form [name="${name}"]`)!.value = '';
    return;
  }
  if (select.name !== 'qr-person') return;
  qrName = select.value;
  render('[name="qr-person"]');
});

root.addEventListener('input', (event) => {
  if ((event.target as HTMLInputElement).name === 'amount') updatePreview();
});

root.addEventListener('keydown', (event) => {
  const target = event.target as HTMLElement;
  if (event.key === 'Enter' && !event.isComposing && target.matches('form input:not([type="checkbox"])')) {
    event.preventDefault();
    return saveForm(target.closest('form')!);
  }
  if (event.key === 'Escape' && editing) return open(undefined, `#tab-${tab}`);
  const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
  if (!step || target.getAttribute('role') !== 'tab') return;
  const order = Object.keys(TABS) as Tab[];
  tab = order[(order.indexOf(tab) + step + order.length) % order.length];
  open(undefined, `#tab-${tab}`);
});

// ---------- Kết nối với host ----------

app.ontoolinput = (params) => {
  bill = params.arguments?.bill as BillInput | undefined;
};

app.ontoolresult = (result) => {
  const received = result.structuredContent as SettlementReport | undefined;
  if (result.isError || !received?.people) {
    const text = result.content?.find((c) => c.type === 'text');
    root.innerHTML = `<div class="empty"><p>${esc(text && 'text' in text ? String(text.text) : 'Không tính được bill.')}</p></div>`;
    return;
  }
  report = received;
  // Ngân hàng server tra được từ API có thể chưa có trong danh sách đi kèm bảng.
  const { bank } = received;
  if (bank && !banks.some((b) => b.bin === bank.bin)) banks = [...banks, bank];
  const source = (result._meta?.bill as BillInput | undefined) ?? bill;
  bill = undefined;
  if (source) {
    try {
      load(source);
    } catch {
      // Không dựng lại được bill thì vẫn hiện kết quả của server, chỉ không cho sửa.
    }
  }
  reviewed = bill;
  render();
};

app.onhostcontextchanged = (ctx) => {
  if (ctx.theme) applyDocumentTheme(ctx.theme);
};

await app.connect();
const theme = app.getHostContext()?.theme;
if (theme) applyDocumentTheme(theme);

import { normalizeBill, type BillInput } from './domain/bill-input.js';
import { formatCurrency, parseAmount } from './domain/money.js';
import { buildReport } from './domain/report.js';
import { logoSvg } from './domain/logo.js';
import { qrSvg } from './domain/qr-art.js';
import { LANDING_HTML } from './generated/assets.js';

const SAMPLE: BillInput = {
  name: 'Đà Lạt tháng 12',
  people: ['An', 'Bình', 'Chi'],
  expenses: [
    { name: 'Khách sạn', amount: '1tr8', payer: 'An' },
    { name: 'Lẩu', amount: '450k', payer: 'Bình', participants: ['An', 'Bình'] },
  ],
  collector: 'An',
};

const AMOUNTS = ['450k', '1tr2', '1.200k', '2 triệu'];

/** Tờ bill mẫu, tính bằng chính lõi của server nên luôn khớp kết quả thật. */
function receipt(origin: string): string {
  const { bill } = normalizeBill(SAMPLE);
  const report = buildReport({ bill, warnings: [] });
  const nameOf = new Map(bill.people.map((p) => [p.id, p.name]));
  const expenses = bill.expenses.map((e) => {
    const sharers = e.participantIds.length === bill.people.length ? 'cả nhóm' : e.participantIds.map((id) => nameOf.get(id)).join(' và ');
    return `<div><dt>${e.name}</dt><dd>${formatCurrency(e.amount)}</dd><small>${nameOf.get(e.payerId)} trả, chia cho ${sharers}</small></div>`;
  });
  const transfers = report.transactions.map((t) => `<div><dt>${t.from} chuyển cho ${t.to}</dt><dd>${formatCurrency(t.amount)}</dd></div>`);
  // Mã trỏ về trang chủ, không dùng số tài khoản mẫu: số đó có thể là của người thật.
  return `<div class="receipt-head"><h2>${report.billName}</h2><span class="receipt-meta">${report.peopleCount} người · ${report.expenseCount} khoản</span></div>
<dl>${expenses.join('')}<div class="total"><dt>Tổng chi</dt><dd>${formatCurrency(report.total)}</dd></div></dl>
<dl class="transfers">${transfers.join('')}</dl>
<div class="scan"><div class="scan-frame">${qrSvg(origin, { margin: 0 })}</div><p>Thêm số tài khoản, mỗi người có một mã QR đúng số tiền. Mã mẫu này chỉ mở trang bạn đang xem.</p></div>`;
}

// Logo trên nền xanh bo góc, chừa lề quanh hình.
const favicon = encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-4 -4 32 32"><rect x="-4" y="-4" width="32" height="32" rx="7" fill="#0064b5"/>${logoSvg({ left: '#fff', right: '#a9d4ff', lines: '#0064b5' }).replace('<svg ', '<svg width="24" height="24" ')}</svg>`,
);

export function landingHtml(origin: string): string {
  const amounts = AMOUNTS.map((a) => `<tr><td>${a}</td><td>${formatCurrency(parseAmount(a))}</td></tr>`).join('');
  const logo = logoSvg({ left: '#fff', right: '#a9d4ff', lines: '#0064b5' });
  return LANDING_HTML.replaceAll('{{origin}}', origin).replace('{{logo}}', logo).replace('{{favicon}}', favicon).replace('{{receipt}}', receipt(origin)).replace('{{amounts}}', amounts);
}

import { App, applyDocumentTheme, applyHostStyleVariables } from '@modelcontextprotocol/ext-apps';
import type { SettlementReport } from '../domain/report.js';

const root = document.getElementById('app')!;

function money(value: string): string {
  const negative = value.startsWith('-');
  const digits = (negative ? value.slice(1) : value).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${negative ? '-' : ''}${digits}₫`;
}

function esc(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

function badge(p: SettlementReport['people'][number]): string {
  if (p.status === 'pay') return `<span class="badge pay">Cần trả ${money(p.balance.slice(1))}</span>`;
  if (p.status === 'receive') return `<span class="badge receive">Nhận lại ${money(p.balance)}</span>`;
  return '<span class="badge even">Đã cân bằng</span>';
}

function render(report: SettlementReport): void {
  const people = report.people
    .map((p) => {
      const items = [
        ...p.paidExpenses.map((e) => `<li>Đã trả "${esc(e.name)}": ${money(e.amount)}</li>`),
        ...p.shares.map((s) => `<li>Phần "${esc(s.name)}": ${money(s.share)} (${money(s.amount)} chia ${s.splitBetween}, ${esc(s.payer)} trả)</li>`),
      ].join('');
      return `<div class="person">
        <div class="row"><span class="name">${esc(p.name)}</span>${badge(p)}</div>
        <div class="sub">Đã trả ${money(p.paid)} · Phải chịu ${money(p.share)}</div>
        ${items ? `<details><summary>Chi tiết</summary><ul>${items}</ul></details>` : ''}
      </div>`;
    })
    .join('');

  const transactions = report.transactions.length
    ? `<div class="tx">${report.transactions
        .map((t) => `<div>${esc(t.from)}<span class="arrow">→</span>${esc(t.to)}</div><div class="amount">${money(t.amount)}</div>`)
        .join('')}</div>`
    : '<div class="sub">Không ai cần chuyển cho ai.</div>';

  const payers = report.people.filter((p) => p.qrUrl);
  const bank = report.bank
    ? `<section class="card"><h2>Chuyển khoản vào tài khoản</h2>
        <div class="sub">${esc(report.bank.name)} · ${esc(report.bank.accountNumber)}${report.bank.accountName ? ` · ${esc(report.bank.accountName)}` : ''}</div>
        ${payers.length ? `<div class="qrs" style="margin-top:10px">${payers
          .map((p) => `<div class="qr" data-url="${esc(p.qrUrl!)}" title="Mở ảnh QR">
              <img src="${esc(p.qrUrl!)}" alt="QR ${esc(p.name)}" loading="lazy" />
              <div class="name">${esc(p.name)}</div><div class="sub">${money(p.balance.slice(1))}</div>
            </div>`)
          .join('')}</div>` : ''}
      </section>`
    : '';

  const warnings = report.warnings.length
    ? `<section class="card warn"><h2>Lưu ý</h2><ul>${report.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></section>`
    : '';

  root.innerHTML = `
    <h1>${esc(report.billName)}</h1>
    <section class="stats">
      <div class="card stat total"><div class="label">Tổng chi</div><div class="value">${money(report.total)}</div></div>
      <div class="card stat"><div class="label">Số người</div><div class="value">${report.peopleCount}</div></div>
      <div class="card stat"><div class="label">Khoản chi</div><div class="value">${report.expenseCount}</div></div>
    </section>
    <section class="card"><h2>Số dư từng người</h2>${people || '<div class="sub">Chưa có ai.</div>'}</section>
    <section class="card"><h2>Chuyển khoản tối ưu (${report.transactions.length})</h2>${transactions}</section>
    ${bank}
    ${warnings}`;

  root.querySelectorAll<HTMLElement>('.qr').forEach((el) => {
    el.addEventListener('click', () => {
      const url = el.dataset.url;
      if (url) void app.openLink({ url }).catch(() => undefined);
    });
  });
  root.querySelectorAll<HTMLImageElement>('.qr img').forEach((img) => {
    img.addEventListener('error', () => {
      img.replaceWith(Object.assign(document.createElement('div'), { className: 'sub', textContent: 'Không tải được QR' }));
    });
  });
}

const app = new App({ name: 'Chia Bill', version: '1.0.0' });

app.ontoolresult = (result) => {
  const report = result.structuredContent as SettlementReport | undefined;
  if (result.isError || !report?.people) {
    const text = result.content?.find((c) => c.type === 'text');
    root.innerHTML = `<div class="empty">${esc(text && 'text' in text ? String(text.text) : 'Không tính được bill.')}</div>`;
    return;
  }
  render(report);
};

app.onhostcontextchanged = (ctx) => {
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

await app.connect();
const ctx = app.getHostContext();
if (ctx?.theme) applyDocumentTheme(ctx.theme);

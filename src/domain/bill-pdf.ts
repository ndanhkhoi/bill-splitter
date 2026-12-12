import type { NormalizedBill } from './bill-input.js';
import { LOGO_HALVES, LOGO_LINES } from './logo.js';
import { formatCurrency } from './money.js';
import { PAGE_HEIGHT, PAGE_WIDTH, PdfDocument, printable, textWidth, wrapText, type FontName } from './pdf.js';
import { qrShapes, type Shape } from './qr-art.js';
import { buildReport, describeSharers } from './report.js';
import { sanitizeContent } from './vietqr.js';

const BLUE = '#0064b5';
const INK = '#0f1b2d';
const MUTED = '#526277';
const BORDER = '#d8e1ec';
const SURFACE = '#f4f7fb';
const RED = '#c23426';
const RED_BG = '#fdf0ee';
const GREEN = '#0e7340';
const GREEN_BG = '#edf8f2';
const WHITE = '#ffffff';

const MARGIN = 36;
const CONTENT = PAGE_WIDTH - MARGIN * 2;
const RIGHT = PAGE_WIDTH - MARGIN;
const BOTTOM = PAGE_HEIGHT - 46;
const LEADING = 13;

const LOGO: Shape[] = [
  ...LOGO_HALVES.map((points, i): Shape => ({ kind: 'poly', points: points.map(([x, y]) => [x, y]), color: i === 0 ? WHITE : '#a9d4ff' })),
  ...LOGO_LINES.map(([x, y, w, h]): Shape => ({ kind: 'rect', x, y, w, h, r: [0, 0, 0, 0], color: BLUE })),
];

interface Column {
  title: string;
  /** Mép trái của cột (hoặc mép phải nếu căn phải). */
  x: number;
  width: number;
  align?: 'right';
}

interface Cell {
  text: string;
  font?: FontName;
  color?: string;
  pillBg?: string;
}

/** Tên file an toàn, ví dụ "chia-bill-da-lat-thang-12.pdf". */
export function pdfFileName(billName: string): string {
  const slug = sanitizeContent(billName, 60).toLowerCase().replace(/ /g, '-');
  return `chia-bill${slug ? `-${slug}` : ''}.pdf`;
}

/** Bản PDF khổ A4 của bill: QR từng người, chuyển khoản, khoản chi và số dư. */
export async function billPdf(normalized: NormalizedBill, now = new Date()): Promise<Uint8Array> {
  const { bill } = normalized;
  const report = buildReport(normalized);
  const doc = new PdfDocument();
  doc.addPage();

  // Phần đầu trang: nền sáng, badge logo xanh, tổng chi nổi bật bên phải.
  const total = formatCurrency(report.total);
  const totalWidth = Math.max(textWidth(total, 'bold', 20), 90);
  const titleLines = wrapText(bill.name, 'bold', 18, CONTENT - 42 - totalWidth - 20, 2);
  const date = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric' }).format(now);
  const headerBottom = 56 + titleLines.length * 22;

  doc.rect(MARGIN, 28, 30, 30, BLUE, 7);
  doc.shapes(LOGO, MARGIN + 3.6, 31.6, 0.95);
  titleLines.forEach((line, i) => doc.text(line, MARGIN + 40, 44 + i * 22, { font: 'bold', size: 18, color: INK }));
  doc.text(`${report.peopleCount} người · ${report.expenseCount} khoản chi · Xuất ngày ${date}`, MARGIN + 40, 42 + titleLines.length * 22, { size: 9, color: MUTED });

  doc.text('Tổng chi', RIGHT, 37, { size: 8.5, color: MUTED, align: 'right' });
  doc.text(total, RIGHT, 58, { font: 'bold', size: 20, color: BLUE, align: 'right' });

  doc.rect(MARGIN, headerBottom, CONTENT, 0.75, BORDER);
  let y = headerBottom + 22;

  /** Sang trang mới nếu phần sắp vẽ không đủ chỗ. */
  const ensure = (height: number): boolean => {
    if (y + height <= BOTTOM) return false;
    doc.addPage();
    y = MARGIN + 10;
    return true;
  };

  const heading = (title: string, keepWith: number) => {
    ensure(keepWith + 22);
    doc.text(title, MARGIN, y, { font: 'bold', size: 12.5, color: INK });
    y += 16;
  };

  const table = (columns: Column[], rows: Cell[][]) => {
    const header = () => {
      doc.rect(MARGIN, y, CONTENT, 20, SURFACE, 5);
      for (const c of columns) doc.text(c.title, c.x, y + 13, { font: 'bold', size: 8.5, color: MUTED, align: c.align ?? 'left' });
      y += 22;
    };
    header();
    rows.forEach((row, rowIndex) => {
      // Cột căn phải là số tiền: không ngắt dòng vì rất dễ đọc nhầm, dài quá thì thu nhỏ chữ.
      const cells = row.map((cell, i) =>
        columns[i].align === 'right' ? [cell.text] : wrapText(cell.text, cell.font ?? 'regular', 9.5, columns[i].width, 50),
      );
      const height = Math.max(...cells.map((lines) => lines.length)) * LEADING + 10;
      const broke = ensure(height);
      if (broke) header();
      if (rowIndex > 0 && !broke) doc.rect(MARGIN, y, CONTENT, 0.5, BORDER);
      cells.forEach((lines, i) => {
        const { font, color, pillBg } = row[i];
        const align = columns[i].align ?? 'left';
        const fit = (size: number) => (align === 'right' ? size * Math.min(1, columns[i].width / textWidth(lines[0], font ?? 'regular', size)) : size);
        if (pillBg && lines.length === 1) {
          const size = fit(9);
          const w = textWidth(lines[0], font ?? 'regular', size) + 12;
          const px = align === 'right' ? columns[i].x - w : columns[i].x - 6;
          doc.rect(px, y + 4, w, 15.5, pillBg, 7.75);
          doc.text(lines[0], align === 'right' ? columns[i].x - 6 : columns[i].x, y + 14.5, { font, size, color: color ?? INK, align });
          return;
        }
        lines.forEach((line, n) => doc.text(line, columns[i].x, y + 15 + n * LEADING, { font, size: fit(9.5), color: color ?? INK, align }));
      });
      y += height;
    });
    y += 18;
  };

  const collector = report.collector && printable(report.collector);
  const incoming = report.transactions.filter((t) => t.to === report.collector);
  const outgoing = report.transactions.filter((t) => t.from === report.collector);

  // Thẻ QR của từng người
  const payers = report.people.filter((p) => p.qr);
  if (report.bank && payers.length > 0) {
    const gap = 12;
    const width = (CONTENT - gap * 2) / 3;
    const qrSize = 116;
    const cardHeight = 40 + 10 + qrSize + 10 + 18;
    const { shortName, accountNumber, accountName } = report.bank;
    const bankLabel = `${shortName} · ${accountNumber}${accountName ? ` · ${accountName}` : ''}${collector ? ` (của ${collector})` : ''}`;
    const bankLines = wrapText(bankLabel, 'bold', 9.5, CONTENT - 140, 2);
    const barHeight = Math.max(24, bankLines.length * LEADING + 10);

    heading(`${outgoing.length > 0 ? 'Bước 1: quét mã' : 'Quét mã'} chuyển cho ${collector}`, barHeight + 10 + cardHeight);
    doc.rect(MARGIN, y, CONTENT, barHeight, SURFACE, 6);
    doc.text('Tài khoản nhận', MARGIN + 10, y + 15, { size: 8.5, color: MUTED });
    bankLines.forEach((line, i) => doc.text(line, MARGIN + 82, y + 15 + i * LEADING, { font: 'bold', size: 9.5, color: INK }));
    if (bankLines.length === 1) doc.text('Số tiền điền sẵn', RIGHT - 10, y + 15, { size: 8.5, color: MUTED, align: 'right' });
    y += barHeight + 10;

    payers.forEach((person, i) => {
      const column = i % 3;
      if (column === 0) ensure(cardHeight);
      const x = MARGIN + column * (width + gap);
      const middle = x + width / 2;
      // Viền mảnh + thân phiếu trắng đồng bộ thẻ QR của MCP App.
      doc.rect(x, y, width, cardHeight, BORDER, 9);
      doc.rect(x + 0.75, y + 0.75, width - 1.5, cardHeight - 1.5, WHITE, 8.25);
      doc.shapes([{ kind: 'rect', x: x + 0.75, y: y + 0.75, w: width - 1.5, h: 39.25, r: [8.25, 8.25, 0, 0], color: SURFACE }]);
      doc.rect(x + 0.75, y + 40, width - 1.5, 0.5, BORDER);
      doc.text(wrapText(person.name, 'bold', 9.5, width - 16, 1)[0], middle, y + 15.5, { font: 'bold', size: 9.5, color: INK, align: 'center' });
      doc.text(formatCurrency(person.qr!.amount), middle, y + 32, { font: 'bold', size: 13, color: BLUE, align: 'center' });

      const { size, shapes, logo } = qrShapes(person.qr!.payload);
      const left = x + (width - qrSize) / 2;
      const unit = qrSize / size;
      doc.shapes(shapes, left, y + 50, unit);
      if (logo) doc.logo(logo.png, left + logo.x * unit, y + 50 + logo.y * unit, logo.size * unit);

      doc.rect(x + 12, y + cardHeight - 20, width - 24, 0.5, BORDER);
      doc.text(person.qr!.content, middle, y + cardHeight - 7.5, { size: 7.8, color: MUTED, align: 'center' });
      if (column === 2 || i === payers.length - 1) y += cardHeight + gap;
    });
    y += 10;
  }

  // Chuyển khoản qua người đại diện. Đã có thẻ QR thì không lặp lại danh sách người chuyển.
  if (report.transactions.length === 0) {
    heading('Ai chuyển cho ai', 46);
    doc.text('Không ai cần chuyển cho ai.', MARGIN, y + 4, { size: 9.5, color: MUTED });
    y += 26;
  }
  const transfers = (title: string, person: string, rows: Array<{ name: string; amount: string }>, amountColor: string) => {
    heading(title, 46);
    table(
      [
        { title: person, x: MARGIN + 8, width: 300 },
        { title: 'Số tiền', x: RIGHT - 8, width: 120, align: 'right' },
      ],
      rows.map((t) => [{ text: t.name, font: 'bold' }, { text: formatCurrency(t.amount), font: 'bold', color: amountColor }]),
    );
  };
  if (incoming.length > 0 && payers.length === 0) {
    transfers(`${outgoing.length > 0 ? 'Bước 1: chuyển' : 'Chuyển'} cho ${collector}`, 'Người chuyển', incoming.map((t) => ({ name: t.from, amount: t.amount })), RED);
  }
  if (outgoing.length > 0) {
    transfers(`${incoming.length > 0 ? `Bước 2: nhận đủ, ${collector}` : collector} chuyển lại cho`, 'Người nhận', outgoing.map((t) => ({ name: t.to, amount: t.amount })), GREEN);
  }

  // Khoản chi
  if (bill.expenses.length > 0) {
    const nameOf = new Map(bill.people.map((p) => [p.id, p.name]));
    const everyone = [...nameOf.values()];
    // PDF là bản lưu nên phải đủ tên, kèm số người khi danh sách dài.
    const sharersCell = (names: string[]) => {
      if (names.length === everyone.length) return `Cả nhóm (${names.length})`;
      const short = describeSharers(names, everyone);
      return short === `${names.length} người` ? `${short}: ${names.join(', ')}` : short.replace(/^cả nhóm/, 'Cả nhóm');
    };
    heading('Các khoản chi', 54);
    table(
      [
        { title: 'Khoản chi', x: MARGIN + 8, width: 144 },
        { title: 'Người trả', x: MARGIN + 162, width: 88 },
        { title: 'Chia cho', x: MARGIN + 260, width: 152 },
        { title: 'Số tiền', x: RIGHT - 8, width: 96, align: 'right' },
      ],
      bill.expenses.map((e) => [
        { text: e.name, font: 'bold' },
        { text: nameOf.get(e.payerId) ?? '' },
        { text: sharersCell(e.participantIds.map((id) => nameOf.get(id)!)), color: MUTED },
        { text: formatCurrency(e.amount), font: 'bold' },
      ]),
    );
  }

  // Số dư
  if (report.people.length > 0) {
    heading('Số dư từng người', 54);
    table(
      [
        { title: 'Thành viên', x: MARGIN + 8, width: 146 },
        { title: 'Đã trả', x: MARGIN + 250, width: 86, align: 'right' },
        { title: 'Phải chịu', x: MARGIN + 350, width: 86, align: 'right' },
        { title: 'Còn lại', x: RIGHT - 8, width: 150, align: 'right' },
      ],
      report.people.map((p) => [
        { text: p.name, font: 'bold' },
        { text: formatCurrency(p.paid), color: MUTED },
        { text: formatCurrency(p.share), color: MUTED },
        p.status === 'pay'
          ? { text: `Trả thêm ${formatCurrency(p.balance.slice(1))}`, font: 'bold', color: RED, pillBg: RED_BG }
          : p.status === 'receive'
            ? { text: `Nhận lại ${formatCurrency(p.balance)}`, font: 'bold', color: GREEN, pillBg: GREEN_BG }
            : { text: 'Đã cân bằng', color: MUTED, pillBg: SURFACE },
      ]),
    );
  }

  for (const warning of report.warnings) {
    for (const line of wrapText(`Lưu ý: ${warning}`, 'regular', 9, CONTENT)) {
      ensure(LEADING);
      doc.text(line, MARGIN, y, { size: 9, color: MUTED });
      y += LEADING;
    }
  }

  for (let page = 0; page < doc.pageCount; page++) {
    doc.rect(MARGIN, PAGE_HEIGHT - 34, CONTENT, 0.5, BORDER, 0, page);
    doc.text('Tạo bởi Chia Bill · chiabill.khoinda.vn', MARGIN, PAGE_HEIGHT - 20, { size: 8, color: MUTED }, page);
    doc.text(`Trang ${page + 1}/${doc.pageCount}`, RIGHT, PAGE_HEIGHT - 20, { size: 8, color: MUTED, align: 'right' }, page);
  }
  return doc.save(printable(bill.name));
}

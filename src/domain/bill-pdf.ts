import type { NormalizedBill } from './bill-input.js';
import { LOGO_HALVES, LOGO_LINES } from './logo.js';
import { formatCurrency } from './money.js';
import { PAGE_HEIGHT, PAGE_WIDTH, PdfDocument, printable, textWidth, wrapText, type FontName } from './pdf.js';
import { qrShapes, type Shape } from './qr-art.js';
import { buildReport } from './report.js';
import { sanitizeContent } from './vietqr.js';

const BLUE = '#0064b5';
const INK = '#0b1a30';
const MUTED = '#4a5a70';
const LINE = '#d3dbe6';
const TINT = '#eaf2fa';
const RED = '#b3261e';
const GREEN = '#0b6b3a';
const WHITE = '#ffffff';

const MARGIN = 40;
const CONTENT = PAGE_WIDTH - MARGIN * 2;
const RIGHT = PAGE_WIDTH - MARGIN;
const BOTTOM = PAGE_HEIGHT - 52;
const LEADING = 14;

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

  // Phần đầu trang
  const total = formatCurrency(report.total);
  const titleLines = wrapText(bill.name, 'bold', 22, CONTENT - 48 - Math.max(textWidth(total, 'bold', 22), 80) - 24, 2);
  const headerHeight = 84 + titleLines.length * 26;
  const date = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric' }).format(now);
  doc.rect(0, 0, PAGE_WIDTH, headerHeight, BLUE);
  doc.shapes(LOGO, MARGIN - 4, 34, 1.5);
  titleLines.forEach((line, i) => doc.text(line, MARGIN + 48, 56 + i * 26, { font: 'bold', size: 22, color: WHITE }));
  doc.text(`${report.peopleCount} người, ${report.expenseCount} khoản chi. Xuất ngày ${date}.`, MARGIN + 48, 52 + titleLines.length * 26, { color: WHITE });
  doc.text(total, RIGHT, 56, { font: 'bold', size: 22, color: WHITE, align: 'right' });
  doc.text('Tổng chi', RIGHT, 78, { color: WHITE, align: 'right' });
  let y = headerHeight + 36;

  /** Sang trang mới nếu phần sắp vẽ không đủ chỗ. */
  const ensure = (height: number): boolean => {
    if (y + height <= BOTTOM) return false;
    doc.addPage();
    y = MARGIN + 12;
    return true;
  };
  const heading = (title: string, keepWith: number) => {
    ensure(keepWith + 28);
    doc.text(title, MARGIN, y, { font: 'bold', size: 14, color: INK });
    y += 22;
  };
  const table = (columns: Column[], rows: Cell[][]) => {
    const header = () => {
      for (const c of columns) doc.text(c.title, c.x, y, { font: 'bold', size: 9, color: MUTED, align: c.align ?? 'left' });
      y += 8;
    };
    header();
    for (const row of rows) {
      const cells = row.map((cell, i) => wrapText(cell.text, cell.font ?? 'regular', 10, columns[i].width, 12));
      const height = Math.max(...cells.map((lines) => lines.length)) * LEADING + 10;
      if (ensure(height)) header();
      doc.rect(MARGIN, y, CONTENT, 0.75, LINE);
      cells.forEach((lines, i) => {
        const { font, color } = row[i];
        lines.forEach((line, n) => doc.text(line, columns[i].x, y + 16 + n * LEADING, { font, color: color ?? INK, align: columns[i].align ?? 'left' }));
      });
      y += height;
    }
    y += 28;
  };

  // Thẻ QR của từng người
  const payers = report.people.filter((p) => p.qr);
  if (report.bank && payers.length > 0) {
    const gap = 14;
    const width = (CONTENT - gap * 2) / 3;
    const qrSize = width - 40;
    const height = 52 + qrSize + 48;
    const { shortName, accountNumber, accountName } = report.bank;
    const intro = wrapText(`Chuyển vào ${shortName} ${accountNumber}${accountName ? `, ${accountName}` : ''}. Quét bằng app ngân hàng, số tiền đã điền sẵn.`, 'regular', 10, CONTENT);
    heading('Quét mã để trả phần của mình', height + intro.length * LEADING);
    for (const line of intro) {
      doc.text(line, MARGIN, y - 4, { color: MUTED });
      y += LEADING;
    }
    y += 4;
    payers.forEach((person, i) => {
      const column = i % 3;
      if (column === 0) ensure(height);
      const x = MARGIN + column * (width + gap);
      const middle = x + width / 2;
      doc.rect(x, y, width, height, TINT, 10);
      doc.shapes([{ kind: 'rect', x, y, w: width, h: 48, r: [10, 10, 0, 0], color: BLUE }]);
      doc.text(wrapText(person.name, 'bold', 11, width - 20, 1)[0], middle, y + 19, { font: 'bold', size: 11, color: WHITE, align: 'center' });
      doc.text(formatCurrency(person.qr!.amount), middle, y + 37, { font: 'bold', size: 14, color: WHITE, align: 'center' });
      doc.rect(x + 10, y + 58, width - 20, width - 20, WHITE, 6);
      const { size, shapes } = qrShapes(person.qr!.payload);
      doc.shapes(shapes, x + 20, y + 68, qrSize / size);
      doc.text(person.qr!.content, middle, y + height - 8, { size: 8, color: MUTED, align: 'center' });
      if (column === 2 || i === payers.length - 1) y += height + gap;
    });
    y += 22;
  }

  // Chuyển khoản
  heading(payers.length > 0 ? 'Hoặc chuyển thẳng cho nhau' : 'Ai chuyển cho ai', 40);
  if (report.transactions.length === 0) {
    doc.text('Không ai cần chuyển cho ai.', MARGIN, y, { color: MUTED });
    y += 36;
  } else {
    table(
      [
        { title: 'Người chuyển', x: MARGIN, width: 180 },
        { title: 'Người nhận', x: MARGIN + 200, width: 180 },
        { title: 'Số tiền', x: RIGHT, width: 120, align: 'right' },
      ],
      report.transactions.map((t) => [{ text: t.from }, { text: t.to }, { text: formatCurrency(t.amount), font: 'bold', color: RED }]),
    );
  }

  // Khoản chi
  if (bill.expenses.length > 0) {
    const nameOf = new Map(bill.people.map((p) => [p.id, p.name]));
    heading('Các khoản chi', 50);
    table(
      [
        { title: 'Khoản', x: MARGIN, width: 140 },
        { title: 'Người trả', x: MARGIN + 152, width: 90 },
        { title: 'Chia cho', x: MARGIN + 254, width: 150 },
        { title: 'Số tiền', x: RIGHT, width: 100, align: 'right' },
      ],
      bill.expenses.map((e) => [
        { text: e.name },
        { text: nameOf.get(e.payerId) ?? '' },
        { text: e.participantIds.length === bill.people.length ? `Cả nhóm (${bill.people.length})` : e.participantIds.map((id) => nameOf.get(id)).join(', ') },
        { text: formatCurrency(e.amount), font: 'bold' },
      ]),
    );
  }

  // Số dư
  if (report.people.length > 0) {
    heading('Số dư từng người', 50);
    table(
      [
        { title: 'Tên', x: MARGIN, width: 150 },
        { title: 'Đã trả', x: MARGIN + 245, width: 90, align: 'right' },
        { title: 'Phải chịu', x: MARGIN + 345, width: 90, align: 'right' },
        { title: 'Còn lại', x: RIGHT, width: 160, align: 'right' },
      ],
      report.people.map((p) => [
        { text: p.name },
        { text: formatCurrency(p.paid) },
        { text: formatCurrency(p.share) },
        p.status === 'pay'
          ? { text: `Trả thêm ${formatCurrency(p.balance.slice(1))}`, font: 'bold', color: RED }
          : p.status === 'receive'
            ? { text: `Nhận lại ${formatCurrency(p.balance)}`, font: 'bold', color: GREEN }
            : { text: 'Đã cân bằng', color: MUTED },
      ]),
    );
  }

  for (const warning of report.warnings) {
    for (const line of wrapText(`Lưu ý: ${warning}`, 'regular', 10, CONTENT)) {
      ensure(LEADING);
      doc.text(line, MARGIN, y, { color: MUTED });
      y += LEADING;
    }
  }

  for (let page = 0; page < doc.pageCount; page++) {
    doc.text('Tạo bởi Chia Bill, chiabill.khoinda.vn', MARGIN, PAGE_HEIGHT - 26, { size: 8, color: MUTED }, page);
    doc.text(`Trang ${page + 1}/${doc.pageCount}`, RIGHT, PAGE_HEIGHT - 26, { size: 8, color: MUTED, align: 'right' }, page);
  }
  return doc.save(printable(bill.name));
}

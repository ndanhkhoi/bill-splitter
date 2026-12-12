import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { normalizeBill } from '../src/domain/bill-input.js';
import { billPdf, pdfFileName } from '../src/domain/bill-pdf.js';
import { printable, textWidth, wrapText } from '../src/domain/pdf.js';

const people = Array.from({ length: 14 }, (_, i) => `Người ${i + 1}`);
const bill = {
  name: 'Đà Lạt',
  people,
  expenses: Array.from({ length: 40 }, (_, i) => ({ name: `Khoản ${i + 1}`, amount: '1tr', payer: 'Người 1' })),
  bank: { bank: 'VCB', accountNumber: '0123456789' },
  collector: 'Người 1',
};

describe('PDF', () => {
  it('bảng xref trỏ đúng từng object và mọi stream giải nén được', async () => {
    const bytes = Buffer.from(await billPdf(normalizeBill(bill)));
    const text = bytes.toString('latin1');
    const xref = Number(text.match(/startxref\n(\d+)\n%%EOF/)![1]);
    const entries = [...text.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    expect(entries.length).toBeGreaterThan(10);
    entries.forEach((offset, i) => expect(text.slice(offset, offset + 12)).toMatch(new RegExp(`^${i + 1} 0 obj`)));
    for (const m of text.matchAll(/\/Length (\d+)[^>]*>>\nstream\n/g)) {
      const start = m.index + m[0].length;
      expect(inflateSync(bytes.subarray(start, start + Number(m[1]))).length).toBeGreaterThan(0);
    }
    expect(Number(text.match(/\/Type\/Pages\/Count (\d+)/)![1])).toBeGreaterThan(2);
  });

  it('không in được ký tự lạ thì thay, không làm hỏng file', () => {
    expect(printable('Tèo 🎉 李')).toBe('Tèo ?');
    expect(printable('Phượng'.normalize('NFD'))).toBe('Phượng');
  });

  it('ngắt dòng vừa bề ngang, cắt cả từ quá dài', () => {
    const lines = wrapText(`Lẩu gà lá é ${'x'.repeat(80)}`, 'regular', 10, 100);
    for (const line of lines) expect(textWidth(line, 'regular', 10)).toBeLessThanOrEqual(100);
    expect(wrapText('một hai ba bốn năm sáu bảy tám', 'regular', 10, 50, 2).at(-1)).toMatch(/…$/);
  });

  it('tên file an toàn', () => {
    expect(pdfFileName('../Đà Lạt / tháng 12')).toBe('chia-bill-da-lat-thang-12.pdf');
    expect(pdfFileName('🎉')).toBe('chia-bill.pdf');
  });
});

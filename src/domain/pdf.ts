// Bộ ghi PDF tối giản: chữ tiếng Việt (font nhúng), hình khối màu, nhiều trang.
// Chạy được trên Node và Cloudflare Workers, không cần thư viện PDF. Gốc toạ độ ở góc trên trái, đơn vị pt.
import { PDF_FONTS, type PdfFont } from '../generated/pdf-fonts.js';
import { parseLogo } from './bank-logo.js';
import { deflate } from './png.js';
import type { Shape } from './qr-art.js';

export const PAGE_WIDTH = 595.28;
export const PAGE_HEIGHT = 841.89;

export type FontName = keyof typeof PDF_FONTS;

const num = (value: number) => String(Math.round(value * 1000) / 1000);
const hex4 = (value: number) => value.toString(16).padStart(4, '0');
const utf16 = (text: string) => Array.from({ length: text.length }, (_, i) => hex4(text.charCodeAt(i))).join('');
const color = (hex: string) => [1, 3, 5].map((i) => num(parseInt(hex.slice(i, i + 2), 16) / 255)).join(' ') + ' rg';

/** Bỏ emoji, ký tự font không có thì thay bằng "?". */
export function printable(text: string): string {
  return [...text.normalize('NFC').replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}‍️]/gu, '').replace(/\s+/g, ' ').trim()]
    .map((c) => (PDF_FONTS.regular.glyphs[c] ? c : '?'))
    .join('');
}

export function textWidth(text: string, font: FontName, size: number): number {
  const { glyphs } = PDF_FONTS[font];
  return ([...text].reduce((sum, c) => sum + (glyphs[c]?.[1] ?? 0), 0) * size) / 1000;
}

/** Ngắt dòng theo từ, từ dài hơn cả dòng thì cắt giữa từ. Quá maxLines thì thêm dấu ba chấm. */
export function wrapText(raw: string, font: FontName, size: number, width: number, maxLines = Infinity): string[] {
  const fits = (text: string) => textWidth(text, font, size) <= width;
  const lines: string[] = [];
  let line = '';
  for (let word of printable(raw).split(' ')) {
    if (line && fits(`${line} ${word}`)) {
      line += ` ${word}`;
      continue;
    }
    if (line) lines.push(line);
    while (word.length > 1 && !fits(word)) {
      let cut = word.length - 1;
      while (cut > 1 && !fits(word.slice(0, cut))) cut--;
      lines.push(word.slice(0, cut));
      word = word.slice(cut);
    }
    line = word;
  }
  lines.push(line);
  if (lines.length <= maxLines) return lines;
  let last = lines[maxLines - 1];
  while (last && !fits(`${last}…`)) last = last.slice(0, -1);
  return [...lines.slice(0, maxLines - 1), `${last.trimEnd()}…`];
}

export interface TextOptions {
  font?: FontName;
  size?: number;
  color?: string;
  align?: 'left' | 'right' | 'center';
}

export class PdfDocument {
  private readonly pages: string[][] = [];
  /** Mỗi logo chỉ nhúng một lần dù dùng cho nhiều mã QR. */
  private readonly logos: string[] = [];

  addPage(): void {
    this.pages.push([]);
  }

  get pageCount(): number {
    return this.pages.length;
  }

  private draw(ops: string, page = this.pages.length - 1): void {
    this.pages[page].push(ops);
  }

  /** Viết một dòng, y là đường chân chữ. Chữ phải qua printable() hoặc wrapText() trước. */
  text(text: string, x: number, y: number, { font = 'regular', size = 10, color: fill = '#0b1a30', align = 'left' }: TextOptions = {}, page?: number): void {
    const width = align === 'left' ? 0 : textWidth(text, font, size);
    const left = align === 'right' ? x - width : align === 'center' ? x - width / 2 : x;
    const glyphs = [...text].map((c) => hex4(PDF_FONTS[font].glyphs[c]?.[0] ?? 0)).join('');
    this.draw(`BT ${color(fill)} /${font} ${num(size)} Tf ${num(left)} ${num(PAGE_HEIGHT - y)} Td <${glyphs}> Tj ET`, page);
  }

  /** Vẽ các hình, phóng theo scale rồi dời tới (x, y). Hình cùng màu liền nhau tô chung một lần. */
  shapes(shapes: readonly Shape[], x = 0, y = 0, scale = 1, page?: number): void {
    // Giữ toạ độ theo đơn vị của hình và để ma trận lo việc phóng, dời: số ngắn nên file nhẹ hơn nhiều.
    const px = (v: number) => String(Math.round(v * 100) / 100);
    const py = px;
    let current = '';
    let ops = '';
    for (const shape of shapes) {
      if (shape.color !== current) {
        if (current) ops += 'f\n';
        ops += `${color(shape.color)}\n`;
        current = shape.color;
      }
      if (shape.kind === 'poly') {
        ops += shape.points.map(([a, b], i) => `${px(a)} ${py(b)} ${i ? 'l' : 'm'}`).join(' ') + ' h\n';
        continue;
      }
      const { x: l, y: t, w, h, r: [tl, tr, br, bl] } = shape;
      if (!tl && !tr && !br && !bl) {
        ops += `${px(l)} ${py(t)} ${px(w)} ${px(h)} re\n`;
        continue;
      }
      const right = l + w;
      const bottom = t + h;
      const k = 0.4477; // 1 - 0.5523: điểm điều khiển Bézier của cung tròn 90 độ
      const line = (a: number, b: number) => `${px(a)} ${py(b)} l `;
      const curve = (radius: number, ...p: number[]) =>
        radius ? `${px(p[0])} ${py(p[1])} ${px(p[2])} ${py(p[3])} ${px(p[4])} ${py(p[5])} c ` : '';
      ops +=
        `${px(l + tl)} ${py(t)} m ` +
        (w > tl + tr ? line(right - tr, t) : '') + curve(tr, right - tr * k, t, right, t + tr * k, right, t + tr) +
        (h > tr + br ? line(right, bottom - br) : '') + curve(br, right, bottom - br * k, right - br * k, bottom, right - br, bottom) +
        (w > bl + br ? line(l + bl, bottom) : '') + curve(bl, l + bl * k, bottom, l, bottom - bl * k, l, bottom - bl) +
        (h > tl + bl ? line(l, t + tl) : '') + curve(tl, l, t + tl * k, l + tl * k, t, l + tl, t) +
        'h\n';
    }
    if (current) this.draw(`q ${num(scale)} 0 0 ${num(-scale)} ${num(x)} ${num(PAGE_HEIGHT - y)} cm\n${ops}f Q`, page);
  }

  /** Đặt logo ngân hàng (PNG base64 từ bank-brands.ts) vào ô vuông cạnh size. */
  logo(png: string, x: number, y: number, size: number): void {
    if (!this.logos.includes(png)) this.logos.push(png);
    this.draw(`q ${num(size)} 0 0 ${num(size)} ${num(x)} ${num(PAGE_HEIGHT - y - size)} cm /logo${this.logos.indexOf(png)} Do Q`);
  }

  rect(x: number, y: number, w: number, h: number, fill: string, radius = 0, page?: number): void {
    this.shapes([{ kind: 'rect', x, y, w, h, r: [radius, radius, radius, radius], color: fill }], 0, 0, 1, page);
  }

  async save(title: string): Promise<Uint8Array> {
    const encoder = new TextEncoder();
    const chunks: Uint8Array[] = [];
    const offsets: number[] = [];
    let length = 0;
    const push = (data: string | Uint8Array) => {
      const bytes = typeof data === 'string' ? encoder.encode(data) : data;
      chunks.push(bytes);
      length += bytes.length;
    };
    const object = (id: number, dict: string, stream?: Uint8Array) => {
      offsets[id] = length;
      push(`${id} 0 obj\n${dict}\n`);
      if (stream) {
        push('stream\n');
        push(stream);
        push('\nendstream\n');
      }
      push('endobj\n');
    };
    const streamObject = async (id: number, content: string) => {
      const data = await deflate(encoder.encode(content));
      object(id, `<</Length ${data.length}/Filter/FlateDecode>>`, data);
    };

    const fontNames = Object.keys(PDF_FONTS) as FontName[];
    const FONT_BASE = 4;
    const LOGO_BASE = FONT_BASE + fontNames.length * 5;
    const PAGE_BASE = LOGO_BASE + this.logos.length;
    push('%PDF-1.7\n');
    push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])); // Báo cho phần mềm khác biết đây là file nhị phân.
    object(1, '<</Type/Catalog/Pages 2 0 R/Lang(vi)/ViewerPreferences<</DisplayDocTitle true>>>>');
    object(2, `<</Type/Pages/Count ${this.pages.length}/Kids[${this.pages.map((_, i) => `${PAGE_BASE + i * 2} 0 R`).join(' ')}]>>`);
    object(3, `<</Title<feff${utf16(printable(title))}>/Producer(Chia Bill MCP)>>`);
    for (const [i, name] of fontNames.entries()) await this.writeFont(PDF_FONTS[name], FONT_BASE + i * 5, object, streamObject);

    for (const [i, png] of this.logos.entries()) {
      // Dữ liệu PNG bảng màu dùng thẳng được trong PDF, không cần giải nén.
      const { size, palette, data } = parseLogo(png);
      const colors = Array.from(palette, (v) => v.toString(16).padStart(2, '0')).join('');
      object(
        LOGO_BASE + i,
        `<</Type/XObject/Subtype/Image/Width ${size}/Height ${size}/BitsPerComponent 8/ColorSpace[/Indexed/DeviceRGB ${palette.length / 3 - 1}<${colors}>]` +
          `/Filter/FlateDecode/DecodeParms<</Predictor 15/Colors 1/BitsPerComponent 8/Columns ${size}>>/Length ${data.length}>>`,
        data,
      );
    }

    const fontRefs = fontNames.map((name, i) => `/${name} ${FONT_BASE + i * 5} 0 R`).join('');
    const logoRefs = this.logos.map((_, i) => `/logo${i} ${LOGO_BASE + i} 0 R`).join('');
    const resources = `<</Font<<${fontRefs}>>/XObject<<${logoRefs}>>>>`;
    for (const [i, ops] of this.pages.entries()) {
      const id = PAGE_BASE + i * 2;
      object(id, `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}]/Resources${resources}/Contents ${id + 1} 0 R>>`);
      await streamObject(id + 1, ops.join('\n'));
    }

    const xref = length;
    const count = offsets.length;
    push(`xref\n0 ${count}\n0000000000 65535 f \n`);
    for (let id = 1; id < count; id++) push(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
    push(`trailer\n<</Size ${count}/Root 1 0 R/Info 3 0 R>>\nstartxref\n${xref}\n%%EOF\n`);

    const out = new Uint8Array(length);
    let position = 0;
    for (const chunk of chunks) {
      out.set(chunk, position);
      position += chunk.length;
    }
    return out;
  }

  private async writeFont(
    font: PdfFont,
    id: number,
    object: (id: number, dict: string, stream?: Uint8Array) => void,
    streamObject: (id: number, content: string) => Promise<void>,
  ): Promise<void> {
    // Nhiều ký tự có thể dùng chung một glyph, mỗi glyph chỉ khai báo một lần.
    const glyphs = [...new Map(Object.entries(font.glyphs).map(([char, [gid, width]]) => [gid, { char, width }]))].sort((a, b) => a[0] - b[0]);
    object(id, `<</Type/Font/Subtype/Type0/BaseFont/${font.name}/Encoding/Identity-H/DescendantFonts[${id + 1} 0 R]/ToUnicode ${id + 4} 0 R>>`);
    object(
      id + 1,
      `<</Type/Font/Subtype/CIDFontType2/BaseFont/${font.name}/CIDSystemInfo<</Registry(Adobe)/Ordering(Identity)/Supplement 0>>` +
        `/CIDToGIDMap/Identity/FontDescriptor ${id + 2} 0 R/W[${glyphs.map(([gid, g]) => `${gid}[${g.width}]`).join('')}]>>`,
    );
    object(
      id + 2,
      `<</Type/FontDescriptor/FontName/${font.name}/Flags 4/FontBBox[${font.bbox.join(' ')}]/ItalicAngle 0/Ascent ${font.ascent}` +
        `/Descent ${font.descent}/CapHeight ${font.capHeight}/StemV 80/FontFile2 ${id + 3} 0 R>>`,
    );
    const data = Uint8Array.from(atob(font.data), (c) => c.charCodeAt(0));
    object(id + 3, `<</Length ${data.length}/Length1 ${font.length}/Filter/FlateDecode>>`, data);
    // Bảng ToUnicode để tìm kiếm và chép chữ từ PDF ra đúng tiếng Việt.
    let cmap =
      '/CIDInit/ProcSet findresource begin 12 dict begin begincmap/CIDSystemInfo<</Registry(Adobe)/Ordering(UCS)/Supplement 0>>def' +
      '/CMapName/Adobe-Identity-UCS def/CMapType 2 def 1 begincodespacerange<0000><ffff>endcodespacerange\n';
    for (let i = 0; i < glyphs.length; i += 100) {
      const part = glyphs.slice(i, i + 100);
      cmap += `${part.length} beginbfchar\n${part.map(([gid, g]) => `<${hex4(gid)}><${utf16(g.char)}>`).join('\n')}\nendbfchar\n`;
    }
    await streamObject(id + 4, `${cmap}endcmap CMapName currentdict/CMap defineresource pop end end`);
  }
}

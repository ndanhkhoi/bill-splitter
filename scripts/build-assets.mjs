// Đóng gói giao diện MCP App và nội dung skill thành chuỗi TypeScript,
// để cả bản Node (stdio) lẫn Cloudflare Worker đều nhúng được mà không cần đọc file lúc chạy.
import { build } from 'esbuild';
import * as fontkit from 'fontkit';
import { createRequire } from 'node:module';
import { deflateSync } from 'node:zlib';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const bundle = await build({
  entryPoints: [join(root, 'src/ui/report-app.ts')],
  bundle: true,
  format: 'esm',
  target: 'es2022',
  minify: true,
  write: false,
  legalComments: 'none',
});
const script = bundle.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const template = await readFile(join(root, 'src/ui/report.html'), 'utf8');
const html = template.replace('<script>/*__APP_SCRIPT__*/</script>', () => `<script type="module">${script}</script>`);
const landing = await readFile(join(root, 'src/ui/landing.html'), 'utf8');

async function walk(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(full)));
    else out.push(full);
  }
  return out;
}
const skillsDir = join(root, 'skills');
const skillFiles = {};
for (const file of (await walk(skillsDir)).sort()) {
  skillFiles[relative(skillsDir, file).split('\\').join('/')] = await readFile(file, 'utf8');
}

// Font nhúng vào PDF: chỉ giữ ký tự Latin và tiếng Việt, kèm bảng ký tự -> glyph để lúc chạy không cần thư viện font.
const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const codePoints = [
  ...range(0x20, 0x7e), ...range(0xa0, 0x17f), 0x1a0, 0x1a1, 0x1af, 0x1b0, ...range(0x1ea0, 0x1ef9),
  ...[...'–—‘’“”…•₫'].map((c) => c.codePointAt(0)),
];
const require = createRequire(import.meta.url);
function pdfFont(name, file) {
  const font = fontkit.openSync(require.resolve(`@expo-google-fonts/be-vietnam-pro/${file}`));
  const subset = font.createSubset();
  const glyphs = {};
  for (const cp of codePoints.filter((c) => font.hasGlyphForCodePoint(c))) {
    const glyph = font.glyphForCodePoint(cp);
    glyphs[String.fromCodePoint(cp)] = [subset.includeGlyph(glyph), Math.round((glyph.advanceWidth * 1000) / font.unitsPerEm)];
  }
  const ttf = Buffer.from(subset.encode());
  const em = (v) => Math.round((v * 1000) / font.unitsPerEm);
  const { minX, minY, maxX, maxY } = font.bbox;
  return {
    name,
    ascent: em(font.ascent), descent: em(font.descent), capHeight: em(font.capHeight), bbox: [minX, minY, maxX, maxY].map(em),
    length: ttf.length, data: deflateSync(ttf, { level: 9 }).toString('base64'), glyphs,
  };
}
const fonts = {
  regular: pdfFont('CHIABL+BeVietnamPro-Regular', '400Regular/BeVietnamPro_400Regular.ttf'),
  bold: pdfFont('CHIABM+BeVietnamPro-SemiBold', '600SemiBold/BeVietnamPro_600SemiBold.ttf'),
};
await mkdir(join(root, 'src/generated'), { recursive: true });
await writeFile(
  join(root, 'src/generated/pdf-fonts.ts'),
  `// File sinh tự động bởi scripts/build-assets.mjs. Không sửa tay. Font Be Vietnam Pro, giấy phép SIL OFL 1.1.\n` +
    `export interface PdfFont { name: string; ascent: number; descent: number; capHeight: number; bbox: number[]; length: number; data: string; glyphs: Record<string, [gid: number, width: number]> }\n` +
    `export const PDF_FONTS: { regular: PdfFont; bold: PdfFont } = ${JSON.stringify(fonts)};\n`,
);

const out = join(root, 'src/generated/assets.ts');
await mkdir(dirname(out), { recursive: true });
await writeFile(
  out,
  `// File sinh tự động bởi scripts/build-assets.mjs. Không sửa tay.\n` +
    `export const REPORT_HTML: string = ${JSON.stringify(html)};\n` +
    `export const LANDING_HTML: string = ${JSON.stringify(landing)};\n` +
    `export const SKILL_FILES: Record<string, string> = ${JSON.stringify(skillFiles, null, 2)};\n`,
);
console.log(`assets: report.html ${(html.length / 1024).toFixed(0)} KB, ${Object.keys(skillFiles).length} skill file(s), font PDF ${((fonts.regular.data.length + fonts.bold.data.length) / 1024).toFixed(0)} KB`);

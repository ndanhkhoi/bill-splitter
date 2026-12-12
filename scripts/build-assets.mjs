// Đóng gói giao diện MCP App và nội dung skill thành chuỗi TypeScript,
// để cả bản Node (stdio) lẫn Cloudflare Worker đều nhúng được mà không cần đọc file lúc chạy.
import { build } from 'esbuild';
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

const out = join(root, 'src/generated/assets.ts');
await mkdir(dirname(out), { recursive: true });
await writeFile(
  out,
  `// File sinh tự động bởi scripts/build-assets.mjs. Không sửa tay.\n` +
    `export const REPORT_HTML: string = ${JSON.stringify(html)};\n` +
    `export const LANDING_HTML: string = ${JSON.stringify(landing)};\n` +
    `export const SKILL_FILES: Record<string, string> = ${JSON.stringify(skillFiles, null, 2)};\n`,
);
console.log(`assets: report.html ${(html.length / 1024).toFixed(0)} KB, ${Object.keys(skillFiles).length} skill file(s)`);

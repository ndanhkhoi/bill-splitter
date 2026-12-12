// Cập nhật danh sách ngân hàng dự phòng từ API VietQR: node scripts/update-banks.mjs
import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const res = await fetch('https://api.vietqr.io/v2/banks');
if (!res.ok) throw new Error(`HTTP ${res.status}`);
const { data } = await res.json();
const banks = data
  .filter((b) => b.code && b.bin)
  .map((b) => ({ code: b.code, bin: String(b.bin), shortName: b.shortName ?? b.short_name ?? b.code, name: b.name }));
await writeFile(
  join(root, 'src/domain/banks-snapshot.ts'),
  `// Danh sách ngân hàng dự phòng, lấy từ https://api.vietqr.io/v2/banks.\n` +
    `// Dùng khi không gọi được API VietQR. Cập nhật bằng: npm run update:banks\n` +
    `import type { Bank } from './banks.js';\n\nexport const BANKS_SNAPSHOT: Bank[] = ${JSON.stringify(banks, null, 2)};\n`,
);
console.log(`Đã cập nhật ${banks.length} ngân hàng.`);

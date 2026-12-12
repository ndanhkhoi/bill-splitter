import jsQR from 'jsqr';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { BANK_BRANDS } from '../src/domain/bank-brands.js';
import { QR_ACCENT, qrShapes, qrSvg } from '../src/domain/qr-art.js';
import { qrPng } from '../src/domain/png.js';
import { buildVietQrPayload } from '../src/domain/vietqr.js';

const account = { bankBin: '970436', accountNumber: '0123456789' };
const CASES = {
  'không số tiền': buildVietQrPayload(account),
  'đủ số tiền và nội dung': buildVietQrPayload({ ...account, amount: '400000', content: 'Chi Da Lat thang 12' }),
  'dài nhất': buildVietQrPayload({ bankBin: '970436', accountNumber: '1234567890123456789', amount: '9999999999999', content: 'Nguyen Thi Hoang Anh Da L' }),
  'mã ngắn': 'https://chiabill.khoinda.vn',
};

const scan = async (payload: string, scale: number) => {
  const png = PNG.sync.read(Buffer.from(await qrPng(payload, { scale })));
  return jsQR(new Uint8ClampedArray(png.data), png.width, png.height)?.data;
};

describe('logo và màu ngân hàng', () => {
  const payloadOf = (bankBin: string) => buildVietQrPayload({ bankBin, accountNumber: '0123456789', amount: '400000', content: 'Chi Da Lat' });

  it.each(Object.keys(BANK_BRANDS))('mã của ngân hàng %s vẫn quét được', async (bin) => {
    expect(await scan(payloadOf(bin), 4)).toBe(payloadOf(bin));
  });

  it('ba góc theo màu ngân hàng, logo ngân hàng ở giữa', () => {
    const { shapes, logo } = qrShapes(payloadOf('970436'));
    expect(shapes.filter((s) => s.color === BANK_BRANDS['970436']!.color)).toHaveLength(6);
    expect(logo?.png).toBe(BANK_BRANDS['970436']!.logo);
    expect(qrSvg(payloadOf('970436'))).toContain('<image href="data:image/png;base64,');
  });

  it('không có logo ngân hàng thì dùng logo và màu Chia Bill', () => {
    // 970427 là VietABank: nguồn gắn nhầm logo VietBank nên đã loại.
    for (const payload of [payloadOf('970427'), payloadOf('999999')]) {
      const { shapes, logo } = qrShapes(payload);
      expect(logo).toBeUndefined();
      expect(shapes.some((s) => s.kind === 'poly')).toBe(true);
      expect(shapes.some((s) => s.color === QR_ACCENT)).toBe(true);
    }
  });
});

describe('kiểu vẽ QR', () => {
  // Cỡ 3 điểm ảnh mỗi ô gần với ảnh thu nhỏ trong khung chat.
  it.each(Object.entries(CASES).flatMap(([name, payload]) => [10, 3].map((scale) => [name, scale, payload] as const)))(
    'quét ra đúng nội dung: %s, cỡ %i',
    async (_name, scale, payload) => {
      expect(await scan(payload, scale)).toBe(payload);
    },
  );
});

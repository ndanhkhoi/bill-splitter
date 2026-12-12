import jsQR from 'jsqr';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { qrPng } from '../src/domain/png.js';
import { buildVietQrPayload } from '../src/domain/vietqr.js';

const account = { bankBin: '970436', accountNumber: '0123456789' };
const CASES = {
  'không số tiền': buildVietQrPayload(account),
  'đủ số tiền và nội dung': buildVietQrPayload({ ...account, amount: '400000', content: 'Chi Da Lat thang 12' }),
  'dài nhất': buildVietQrPayload({ bankBin: '970436', accountNumber: '1234567890123456789', amount: '9999999999999', content: 'Nguyen Thi Hoang Anh Da L' }),
  'mã ngắn': 'https://chiabill.khoinda.vn',
};

describe('kiểu vẽ QR', () => {
  // Cỡ 3 điểm ảnh mỗi ô gần với ảnh thu nhỏ trong khung chat.
  it.each(Object.entries(CASES).flatMap(([name, payload]) => [10, 3].map((scale) => [name, scale, payload] as const)))(
    'quét ra đúng nội dung: %s, cỡ %i',
    async (_name, scale, payload) => {
      const png = PNG.sync.read(Buffer.from(await qrPng(payload, { scale })));
      expect(jsQR(new Uint8ClampedArray(png.data), png.width, png.height)?.data).toBe(payload);
    },
  );
});

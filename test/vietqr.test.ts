import jsQR from 'jsqr';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { BankDirectory, parseVietQrBanks, resolveBank, searchBanks, offlineBanks } from '../src/domain/banks.js';
import { qrPng } from '../src/domain/png.js';
import { qrSvg } from '../src/domain/qr-art.js';
import { buildVietQrPayload, crc16, sanitizeContent } from '../src/domain/vietqr.js';

// Kết quả tham chiếu sinh từ qr_generator.py của vietnam-bank-qr-mcp.
const REFERENCE = [
  {
    input: { bankBin: '970436', accountNumber: '0123456789', amount: '400000', content: 'Chi Đà Lạt tháng 12' },
    payload: '00020101021238540010A00000072701240006970436011001234567890208QRIBFTTA52045812530370454064000005802VN62230819Chi Da Lat thang 1263040FEF',
  },
  {
    input: { bankBin: '970422', accountNumber: '123456789' },
    payload: '00020101021238530010A0000007270123000697042201091234567890208QRIBFTTA5204581253037045802VN6304C6D0',
  },
  {
    input: { bankBin: '970415', accountNumber: '1234567890123', amount: '1500000', content: 'Thanh toan' },
    payload: '00020101021238570010A00000072701270006970415011312345678901230208QRIBFTTA520458125303704540715000005802VN62140810Thanh toan630492F0',
  },
];

describe('payload VietQR', () => {
  it.each(REFERENCE)('khớp bản Python: $payload', ({ input, payload }) => {
    expect(buildVietQrPayload(input)).toBe(payload);
  });

  it('CRC16-CCITT', () => {
    expect(crc16('123456789')).toBe('29B1');
  });

  it('bỏ dấu và cắt nội dung còn 25 ký tự', () => {
    expect(sanitizeContent('Đỗ Văn Dũng trả tiền lẩu & taxi!!')).toBe('Do Van Dung tra tien lau');
    expect(sanitizeContent('a'.repeat(40))).toHaveLength(25);
  });

  it('từ chối BIN hoặc số tài khoản sai', () => {
    expect(() => buildVietQrPayload({ bankBin: '123', accountNumber: '1' })).toThrow();
    expect(() => buildVietQrPayload({ bankBin: '970436', accountNumber: '12-34' })).toThrow();
  });

  it('từ chối số tiền dài quá 13 chữ số của trường 54', () => {
    const input = { bankBin: '970436', accountNumber: '0123456789' };
    expect(buildVietQrPayload({ ...input, amount: '9'.repeat(13) })).toContain('5413');
    expect(() => buildVietQrPayload({ ...input, amount: '9'.repeat(14) })).toThrow();
  });
});

describe('ảnh QR', () => {
  it('PNG quét ra đúng payload', async () => {
    const payload = REFERENCE[0].payload;
    const png = PNG.sync.read(Buffer.from(await qrPng(payload)));
    const decoded = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
    expect(decoded?.data).toBe(payload);
  });

  it('SVG có viền trắng', () => {
    const svg = qrSvg(REFERENCE[1].payload);
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('fill="#fff"');
  });
});

describe('danh sách ngân hàng', () => {
  const banks = offlineBanks();

  it('tra cứu theo mã, tên, BIN', () => {
    expect(resolveBank(banks, 'vcb')?.bin).toBe('970436');
    expect(resolveBank(banks, 'Vietcombank')?.code).toBe('VCB');
    expect(resolveBank(banks, '970407')?.code).toBe('TCB');
    expect(resolveBank(banks, 'không có')).toBeUndefined();
    expect(searchBanks(banks, 'mb')[0].code).toBe('MB');
    expect(banks.length).toBeGreaterThan(60);
  });

  const apiBody = { code: '00', data: [{ code: 'NEW', bin: 970999, shortName: 'NewBank', name: 'Ngân hàng Mới' }] };

  it('lấy từ API VietQR và giữ trong cache', async () => {
    let calls = 0;
    const directory = new BankDirectory({
      fetch: async () => {
        calls++;
        return Response.json(apiBody);
      },
    });
    expect((await directory.getBanks()).banks).toEqual(parseVietQrBanks(apiBody));
    expect((await directory.getBanks()).source).toBe('vietqr');
    expect(calls).toBe(1);
  });

  it('request bị huỷ giữa chừng không làm treo request sau', async () => {
    // Trên Workers, client ngắt kết nối thì fetch của request đó không bao giờ hoàn tất.
    let calls = 0;
    const directory = new BankDirectory({
      fetch: async () => (++calls === 1 ? new Promise<Response>(() => {}) : Response.json(apiBody)),
    });
    void directory.getBanks();
    expect((await directory.getBanks()).source).toBe('vietqr');
  }, 1000);

  it('API lỗi thì dùng danh sách dự phòng và không gọi lại ngay', async () => {
    let calls = 0;
    const directory = new BankDirectory({
      fetch: async () => {
        calls++;
        throw new Error('offline');
      },
    });
    const first = await directory.getBanks();
    expect(first.source).toBe('snapshot');
    expect(first.banks.length).toBeGreaterThan(60);
    await directory.getBanks();
    expect(calls).toBe(1);
  });

  it('hết hạn cache thì gọi lại, lỗi thì giữ danh sách cũ', async () => {
    let now = 0;
    let fail = false;
    const directory = new BankDirectory({
      now: () => now,
      ttlMs: 1000,
      fetch: async () => {
        if (fail) throw new Error('down');
        return Response.json(apiBody);
      },
    });
    await directory.getBanks();
    now = 5000;
    fail = true;
    const result = await directory.getBanks();
    expect(result.source).toBe('vietqr');
    expect(result.banks[0].code).toBe('NEW');
  });
});

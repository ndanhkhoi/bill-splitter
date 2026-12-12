import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { SkillsClient } from '@modelcontextprotocol/client/ext/skills';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BankDirectory } from '../src/domain/banks.js';
import { encodeBill } from '../src/domain/share.js';
import { REPORT_URI, createChiaBillServer } from '../src/server.js';

let client: Client;

beforeEach(async () => {
  // Không gọi mạng trong test: API VietQR luôn lỗi, server dùng danh sách dự phòng.
  const banks = new BankDirectory({ fetch: async () => { throw new Error('offline'); } });
  const server = await createChiaBillServer({ banks });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(clientTransport);
});

afterEach(async () => {
  await client.close();
});

const bill = {
  name: 'Đà Lạt',
  people: ['An', 'Bình', 'Chi'],
  expenses: [
    { name: 'Khách sạn', amount: '1tr2', payer: 'An' },
    { name: 'Lẩu', amount: 450000, payer: 'Bình', participants: ['An', 'Bình'] },
  ],
  bank: { bank: 'VCB', accountNumber: '0123456789' },
  collector: 'An',
};

describe('MCP server', () => {
  it('liệt kê đủ tool, settle_bill gắn MCP App', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['export_bill', 'export_pdf', 'generate_qr', 'import_bill', 'list_banks', 'settle_bill']);
    const settle = tools.find((t) => t.name === 'settle_bill')!;
    expect((settle._meta as { ui?: { resourceUri?: string } }).ui?.resourceUri).toBe(REPORT_URI);
  });

  it('settle_bill trả text và structuredContent', async () => {
    const result = await client.callTool({ name: 'settle_bill', arguments: { bill } });
    expect(result.isError).toBeFalsy();
    const report = result.structuredContent as { total: string; transactions: unknown[]; people: Array<{ name: string; qr?: { payload: string } }> };
    expect(report.total).toBe('1650000');
    expect(report.transactions.length).toBeGreaterThan(0);
    expect(report.people.find((p) => p.name === 'Chi')?.qr?.payload).toMatch(/^000201.*6304[0-9A-F]{4}$/);
    const text = (result.content as Array<{ type: string; text: string }>)[0].text;
    expect(text).toContain('1.650.000₫');
    expect(text).toContain('An đại diện thu');
    // Bảng trong khung chat cần bill gốc để cho sửa tại chỗ.
    expect(result._meta?.bill).toMatchObject({ people: bill.people, bank: { bank: 'VCB' } });
  });

  it('settle_bill báo lỗi dữ liệu dạng isError', async () => {
    const result = await client.callTool({
      name: 'settle_bill',
      arguments: { bill: { ...bill, expenses: [{ name: 'X', amount: '10k', payer: 'Dũng' }] } },
    });
    expect(result.isError).toBe(true);
    expect((result.content as Array<{ text: string }>)[0].text).toContain('Dũng');
  });

  it('thiếu người đại diện thu thì mọi tool tính toán đều từ chối và yêu cầu hỏi người dùng', async () => {
    const { collector: _, ...missing } = bill;
    for (const name of ['settle_bill', 'export_pdf', 'export_bill']) {
      const result = await client.callTool({ name, arguments: { bill: missing } });
      expect(result.isError).toBe(true);
      expect((result.content as Array<{ text: string }>)[0].text).toContain('Hỏi người dùng ai sẽ thu tiền');
    }
    const empty = await client.callTool({ name: 'settle_bill', arguments: { bill: { ...missing, expenses: [] } } });
    expect(empty.isError).toBeFalsy();
  });

  it('export rồi import', async () => {
    const exported = await client.callTool({ name: 'export_bill', arguments: { bill } });
    const code = (exported.structuredContent as { code: string }).code;
    const imported = await client.callTool({ name: 'import_bill', arguments: { code } });
    const back = (imported.structuredContent as { bill: { people: string[] } }).bill;
    expect(back.people).toEqual(bill.people);
    const bad = await client.callTool({ name: 'import_bill', arguments: { code: 'abc' } });
    expect(bad.isError).toBe(true);
  });

  it('export_pdf trả file PDF, lỗi dữ liệu báo dạng isError', async () => {
    const result = await client.callTool({ name: 'export_pdf', arguments: { bill } });
    expect(result.isError).toBeFalsy();
    const file = (result.content as Array<{ type: string; resource?: { uri: string; mimeType: string; blob: string } }>).find((c) => c.type === 'resource')!.resource!;
    expect(file).toMatchObject({ uri: 'file:///chia-bill-da-lat.pdf', mimeType: 'application/pdf' });
    expect(Buffer.from(file.blob, 'base64').subarray(0, 5).toString()).toBe('%PDF-');
    const bad = await client.callTool({ name: 'export_pdf', arguments: { bill: { ...bill, people: ['An'] } } });
    expect(bad.isError).toBe(true);
  });

  it('import_bill báo rõ khoản bị bỏ vì không có ai chia', async () => {
    const code = encodeBill({
      id: 'x',
      name: 'Cũ',
      date: '',
      people: [{ id: 'a', name: 'An' }, { id: 'b', name: 'Bình' }],
      expenses: [{ id: 'e', name: 'Nước', amount: '50000', payerId: 'a', participantIds: [] }],
    });
    const result = await client.callTool({ name: 'import_bill', arguments: { code } });
    expect((result.structuredContent as { bill: { expenses: unknown[] } }).bill.expenses).toEqual([]);
    expect(JSON.stringify(result.content)).toContain('Nước');
  });

  it('list_banks lọc theo từ khoá', async () => {
    const result = await client.callTool({ name: 'list_banks', arguments: { query: 'techcom' } });
    const { banks, source } = result.structuredContent as { source: string; banks: Array<{ code: string; bin: string }> };
    expect(source).toBe('snapshot');
    expect(banks[0]).toMatchObject({ code: 'TCB', bin: '970407' });
  });

  it('generate_qr trả ảnh PNG và payload', async () => {
    const result = await client.callTool({
      name: 'generate_qr',
      arguments: { bank: 'vietcombank', accountNumber: '0123456789', amount: '400k', content: 'Chi Đà Lạt tháng 12' },
    });
    expect(result.isError).toBeFalsy();
    const [image, text] = result.content as Array<{ type: string; data?: string; mimeType?: string; text?: string }>;
    expect(image).toMatchObject({ type: 'image', mimeType: 'image/png' });
    expect(Buffer.from(image.data!, 'base64').subarray(1, 4).toString()).toBe('PNG');
    expect((result.structuredContent as { payload: string }).payload).toBe(
      '00020101021238540010A00000072701240006970436011001234567890208QRIBFTTA52045812530370454064000005802VN62230819Chi Da Lat thang 1263040FEF',
    );
    expect(text.text).toContain('400.000₫');

    const fromPayload = await client.callTool({ name: 'generate_qr', arguments: { payload: (result.structuredContent as { payload: string }).payload } });
    expect(fromPayload.isError).toBeFalsy();
    const missing = await client.callTool({ name: 'generate_qr', arguments: { bank: 'VCB' } });
    expect(missing.isError).toBe(true);
  });

  it('phục vụ giao diện MCP App', async () => {
    const { contents } = await client.readResource({ uri: REPORT_URI });
    expect(contents[0].mimeType).toBe('text/html;profile=mcp-app');
    expect((contents[0] as { text: string }).text).toContain('<script type="module">');
  });

  it('có prompt chia-bill', async () => {
    const { prompts } = await client.listPrompts();
    expect(prompts.map((p) => p.name)).toContain('chia-bill');
  });

  it('có skill chia-bill qua extension Skills', async () => {
    const skills = new SkillsClient(client);
    expect(skills.supported).toBe(true);
    const listing = await skills.list();
    expect(listing.skills.map((s) => s.uri)).toEqual(['skill://chia-bill/SKILL.md']);
    const file = await skills.read(listing.skills[0]);
    expect(file.verified).toBe(true);
    expect(file.text).toContain('# Chia bill nhóm');
  });
});

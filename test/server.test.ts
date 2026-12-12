import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { SkillsClient } from '@modelcontextprotocol/client/ext/skills';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { REPORT_URI, createChiaBillServer } from '../src/server.js';

let client: Client;

beforeEach(async () => {
  const server = await createChiaBillServer();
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
};

describe('MCP server', () => {
  it('liệt kê đủ tool, settle_bill gắn MCP App', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['export_bill', 'import_bill', 'list_banks', 'settle_bill']);
    const settle = tools.find((t) => t.name === 'settle_bill')!;
    expect((settle._meta as { ui?: { resourceUri?: string } }).ui?.resourceUri).toBe(REPORT_URI);
  });

  it('settle_bill trả text và structuredContent', async () => {
    const result = await client.callTool({ name: 'settle_bill', arguments: { bill } });
    expect(result.isError).toBeFalsy();
    const report = result.structuredContent as { total: string; transactions: unknown[]; people: Array<{ name: string; qrUrl?: string }> };
    expect(report.total).toBe('1650000');
    expect(report.transactions.length).toBeGreaterThan(0);
    expect(report.people.find((p) => p.name === 'Chi')?.qrUrl).toContain('img.vietqr.io');
    const text = (result.content as Array<{ type: string; text: string }>)[0].text;
    expect(text).toContain('1.650.000₫');
    expect(text).toContain('Chuyển khoản tối ưu');
  });

  it('settle_bill báo lỗi dữ liệu dạng isError', async () => {
    const result = await client.callTool({
      name: 'settle_bill',
      arguments: { bill: { ...bill, expenses: [{ name: 'X', amount: '10k', payer: 'Dũng' }] } },
    });
    expect(result.isError).toBe(true);
    expect((result.content as Array<{ text: string }>)[0].text).toContain('Dũng');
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

  it('list_banks lọc theo từ khoá', async () => {
    const result = await client.callTool({ name: 'list_banks', arguments: { query: 'techcom' } });
    expect((result.structuredContent as { banks: Array<{ code: string }> }).banks).toEqual([{ code: 'TCB', name: 'Techcombank' }]);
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

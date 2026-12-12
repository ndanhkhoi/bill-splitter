import { RESOURCE_MIME_TYPE, registerAppResource, registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import { McpServer } from '@modelcontextprotocol/server';
import { SkillCatalog, memorySkillFiles } from '@modelcontextprotocol/server/ext/skills';
import * as z from 'zod';
import { REPORT_HTML, SKILL_FILES } from './generated/assets.js';
import { listBanks } from './domain/banks.js';
import { BillValidationError, normalizeBill, toBillInput, type BillInput } from './domain/bill-input.js';
import { buildReport, formatReport } from './domain/report.js';
import { decodeBill, encodeBill } from './domain/share.js';

export const SERVER_NAME = 'chia-bill';
export const SERVER_VERSION = '1.0.0';
export const REPORT_URI = 'ui://chia-bill/report.html';

const INSTRUCTIONS = `Chia Bill: chia tiền bill nhóm cho người Việt.
Server không lưu dữ liệu. Bạn giữ bill (tên bill, danh sách người, các khoản chi, tài khoản ngân hàng tùy chọn) trong cuộc trò chuyện và gửi nguyên bill mỗi lần gọi settle_bill.
Gọi người bằng tên. Số tiền ghi nguyên như người dùng nói ("450k", "1tr2"). participants bỏ trống nghĩa là chia đều cho tất cả.
Hướng dẫn đầy đủ: skill chia-bill (skill://chia-bill/SKILL.md) hoặc prompt chia-bill.`;

const amountSchema = z
  .union([z.string().max(40), z.number()])
  .describe('Số tiền (đồng). Ghi như người dùng nói: 150000, "150.000", "150k", "1tr2", "2 triệu".');

const billSchema = z
  .object({
    name: z.string().max(200).describe('Tên bill, ví dụ "Đà Lạt tháng 12".'),
    people: z.array(z.string().max(200)).max(100).describe('Tên từng người tham gia, không trùng nhau.'),
    expenses: z
      .array(
        z.object({
          name: z.string().max(200).describe('Tên khoản chi, ví dụ "Lẩu", "Taxi".'),
          amount: amountSchema,
          payer: z.string().max(200).describe('Tên người đã trả khoản này (phải có trong people).'),
          participants: z
            .array(z.string().max(200))
            .max(100)
            .optional()
            .describe('Những người cùng chia khoản này. Bỏ trống = chia đều cho tất cả mọi người.'),
        }),
      )
      .max(500)
      .describe('Các khoản chi.'),
    bank: z
      .object({
        bank: z.string().max(60).describe('Mã ngân hàng (VCB, TCB, MB, ...) hoặc tên (Vietcombank). Xem list_banks.'),
        accountNumber: z.string().max(40).describe('Số tài khoản nhận tiền.'),
        accountName: z.string().max(100).optional().describe('Tên chủ tài khoản (tùy chọn).'),
      })
      .optional()
      .describe('Tài khoản của người đứng ra thu tiền. Có thì mỗi người cần trả sẽ có QR VietQR.'),
  })
  .describe('Toàn bộ bill. Server không lưu nên mỗi lần gọi phải gửi đủ.');

function errorResult(error: unknown) {
  const message =
    error instanceof BillValidationError ? error.message : error instanceof Error ? error.message : 'Lỗi không xác định';
  return { isError: true, content: [{ type: 'text' as const, text: message }] };
}

const SKILL_PROMPT = SKILL_FILES['chia-bill/SKILL.md'] ?? '';

// Skill không đổi lúc chạy: tính manifest (digest, kích thước) một lần rồi dùng lại cho mọi request.
let skillCatalog: Promise<SkillCatalog> | undefined;
function loadSkillCatalog(): Promise<SkillCatalog> {
  skillCatalog ??= SkillCatalog.load(memorySkillFiles(SKILL_FILES), { strict: true });
  return skillCatalog;
}

/** Tạo một MCP server Chia Bill. Không giữ trạng thái nên tạo mới cho mỗi kết nối hoặc mỗi request đều được. */
export async function createChiaBillServer(): Promise<McpServer> {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION, title: 'Chia Bill' },
    { instructions: INSTRUCTIONS },
  );

  registerAppResource(
    server,
    'Bảng quyết toán Chia Bill',
    REPORT_URI,
    { description: 'Giao diện hiển thị kết quả chia bill kèm QR chuyển khoản.' },
    async () => ({
      contents: [
        {
          uri: REPORT_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: REPORT_HTML,
          _meta: { ui: { csp: { resourceDomains: ['https://img.vietqr.io'] }, prefersBorder: true } },
        },
      ],
    }),
  );

  registerAppTool(
    server,
    'settle_bill',
    {
      title: 'Tính chia bill',
      description:
        'Tính ai trả bao nhiêu, ai nhận lại bao nhiêu và danh sách chuyển khoản ít lần nhất. ' +
        'Trả về chi tiết từng người và link QR VietQR cho người cần trả (nếu bill có tài khoản ngân hàng). ' +
        'Gửi toàn bộ bill mỗi lần gọi; gọi lại sau mỗi lần sửa bill.',
      inputSchema: z.object({ bill: billSchema }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: REPORT_URI } },
    },
    async ({ bill }: { bill: BillInput }) => {
      try {
        const report = buildReport(normalizeBill(bill));
        return {
          content: [{ type: 'text' as const, text: formatReport(report) }],
          structuredContent: report as unknown as Record<string, unknown>,
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    'list_banks',
    {
      title: 'Tra mã ngân hàng',
      description: 'Danh sách ngân hàng Việt Nam hỗ trợ QR VietQR, lọc theo mã hoặc tên.',
      inputSchema: z.object({
        query: z.string().max(60).optional().describe('Từ khoá, ví dụ "vietcom", "tech", "MB". Bỏ trống để lấy tất cả.'),
      }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ query }) => {
      const banks = listBanks(query);
      const text = banks.length
        ? banks.map((b) => `${b.code}: ${b.name}`).join('\n')
        : `Không tìm thấy ngân hàng nào khớp "${query}".`;
      return { content: [{ type: 'text' as const, text }], structuredContent: { banks } };
    },
  );

  server.registerTool(
    'export_bill',
    {
      title: 'Xuất mã chia sẻ bill',
      description:
        'Nén bill thành một mã chia sẻ. Người nhận đưa mã cho agent của họ để gọi import_bill. ' +
        'Server không lưu, nên đây cũng là cách để người dùng giữ bill lâu dài.',
      inputSchema: z.object({ bill: billSchema }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ bill }: { bill: BillInput }) => {
      try {
        const { bill: normalized } = normalizeBill(bill);
        const code = encodeBill(normalized);
        return {
          content: [{ type: 'text' as const, text: `Mã chia sẻ bill "${normalized.name}":\n${code}` }],
          structuredContent: { code },
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    'import_bill',
    {
      title: 'Mở bill từ mã chia sẻ',
      description:
        'Giải mã một mã chia sẻ (từ export_bill) hoặc link chia sẻ của bản web Chia Bill cũ (...?data=...) thành bill để tiếp tục dùng với settle_bill.',
      inputSchema: z.object({
        code: z.string().max(100_000).describe('Mã chia sẻ hoặc link chia sẻ đầy đủ.'),
      }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ code }) => {
      const decoded = decodeBill(code);
      if (!decoded) return errorResult(new Error('Mã chia sẻ không hợp lệ hoặc đã bị cắt mất một phần.'));
      const bill = toBillInput(decoded);
      return {
        content: [{ type: 'text' as const, text: JSON.stringify(bill, null, 2) }],
        structuredContent: { bill: bill as unknown as Record<string, unknown> },
      };
    },
  );

  server.registerPrompt(
    'chia-bill',
    {
      title: 'Chia bill nhóm',
      description: 'Hướng dẫn agent quy trình chia tiền bill nhóm với Chia Bill.',
    },
    async () => ({
      messages: [{ role: 'user' as const, content: { type: 'text' as const, text: SKILL_PROMPT } }],
    }),
  );

  (await loadSkillCatalog()).attach(server);

  return server;
}

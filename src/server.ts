import { RESOURCE_MIME_TYPE, registerAppResource, registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import { McpServer } from '@modelcontextprotocol/server';
import { SkillCatalog, memorySkillFiles } from '@modelcontextprotocol/server/ext/skills';
import * as z from 'zod';
import { REPORT_HTML, SKILL_FILES } from './generated/assets.js';
import { BankDirectory, resolveBank, searchBanks } from './domain/banks.js';
import { BillValidationError, normalizeBill, toBillInput, type BillInput } from './domain/bill-input.js';
import { billPdf, pdfFileName } from './domain/bill-pdf.js';
import { buildReport, formatReport } from './domain/report.js';
import { formatCurrency, parseAmount } from './domain/money.js';
import { qrPng, toBase64 } from './domain/png.js';
import { buildVietQrPayload, sanitizeContent } from './domain/vietqr.js';
import { decodeBill, encodeBill } from './domain/share.js';

export const SERVER_NAME = 'chia-bill';
export const SERVER_VERSION = '1.0.0';
export const REPORT_URI = 'ui://chia-bill/report.html';

const INSTRUCTIONS = `Chia Bill: chia tiền bill nhóm cho người Việt.
Server không lưu dữ liệu. Bạn giữ bill (tên bill, danh sách người, các khoản chi, tài khoản ngân hàng tùy chọn) trong cuộc trò chuyện và gửi nguyên bill mỗi lần gọi settle_bill.
Gọi người bằng tên. Số tiền ghi nguyên như người dùng nói ("450k", "1tr2"). participants bỏ trống nghĩa là chia đều cho tất cả.
Mỗi bill bắt buộc có người đại diện thu (collector): mọi người chuyển cho người này, rồi người này chuyển lại. Chưa biết thì hỏi người dùng trước khi gọi settle_bill, không tự chọn.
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
      .describe('Tài khoản của người đại diện thu (collector). Có thì mỗi người cần trả sẽ có mã QR riêng.'),
    collector: z
      .string()
      .max(200)
      .optional()
      .describe(
        'Bắt buộc khi đã có khoản chi. Tên người đại diện thu tiền của cả nhóm rồi chuyển lại cho ai cần nhận, phải có trong people. ' +
          'Người dùng cho tài khoản nhận tiền của ai thì đó là người này. Chưa biết thì hỏi người dùng, không tự chọn.',
      ),
  })
  .describe('Toàn bộ bill. Server không lưu nên mỗi lần gọi phải gửi đủ.');

function errorResult(error: unknown) {
  const message =
    error instanceof BillValidationError ? error.message : error instanceof Error ? error.message : 'Lỗi không xác định';
  return { isError: true, content: [{ type: 'text' as const, text: message }] };
}

// Danh sách ngân hàng lấy từ API VietQR, dùng chung cho mọi request trong cùng tiến trình / isolate.
const bankDirectory = new BankDirectory();

const SKILL_PROMPT = SKILL_FILES['chia-bill/SKILL.md'] ?? '';

// Skill không đổi lúc chạy: tính manifest (digest, kích thước) một lần rồi dùng lại cho mọi request.
// Giữ kết quả chứ không giữ promise, để request bị huỷ giữa chừng trên Workers không làm treo request sau.
let skillCatalog: SkillCatalog | undefined;
async function loadSkillCatalog(): Promise<SkillCatalog> {
  skillCatalog ??= await SkillCatalog.load(memorySkillFiles(SKILL_FILES), { strict: true });
  return skillCatalog;
}

/** Tạo một MCP server Chia Bill. Không giữ trạng thái nên tạo mới cho mỗi kết nối hoặc mỗi request đều được. */
export interface ChiaBillServerOptions {
  /** Nguồn danh sách ngân hàng. Mặc định gọi API VietQR, có cache và danh sách dự phòng. */
  banks?: BankDirectory;
}

export async function createChiaBillServer(options: ChiaBillServerOptions = {}): Promise<McpServer> {
  const directory = options.banks ?? bankDirectory;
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
          _meta: { ui: { prefersBorder: true } },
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
        'Tính ai trả bao nhiêu, ai nhận lại bao nhiêu và các lần chuyển khoản: một người đại diện thu rồi chuyển lại cho ai cần nhận. ' +
        'Trả về chi tiết từng người và mã QR chuyển khoản cho người cần trả (nếu bill có tài khoản ngân hàng). ' +
        'Gửi toàn bộ bill mỗi lần gọi; gọi lại sau mỗi lần sửa bill. ' +
        'Client hỗ trợ MCP Apps sẽ hiện bảng để người dùng tự sửa bill; muốn để người dùng tự nhập thì gọi với expenses rỗng.',
      inputSchema: z.object({ bill: billSchema }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: REPORT_URI } },
    },
    async ({ bill }: { bill: BillInput }) => {
      try {
        const { banks } = await directory.getBanks();
        const normalized = normalizeBill(bill, banks);
        const report = buildReport(normalized);
        return {
          content: [{ type: 'text' as const, text: formatReport(report) }],
          // Bỏ chi tiết từng khoản của từng người: bill đông người sẽ nặng tới vài MB. Bảng tự tính lại từ _meta.bill.
          structuredContent: { ...report, people: report.people.map(({ paidExpenses: _paid, shares: _shares, ...person }) => person) },
          // Bill gốc cho bảng trong khung chat để người dùng sửa tại chỗ. _meta không đưa vào ngữ cảnh của model.
          _meta: { bill: toBillInput(normalized.bill) },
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
      description:
        'Danh sách ngân hàng Việt Nam hỗ trợ chuyển khoản qua QR, lấy trực tiếp từ VietQR (có danh sách dự phòng khi API lỗi). ' +
        'Lọc theo mã, tên hoặc BIN.',
      inputSchema: z.object({
        query: z.string().max(60).optional().describe('Từ khoá, ví dụ "vietcom", "tech", "MB", "970436". Bỏ trống để lấy tất cả.'),
      }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
    },
    async ({ query }) => {
      const { banks: all, source } = await directory.getBanks();
      const banks = searchBanks(all, query);
      const note = source === 'snapshot' ? '\n(Không gọi được API VietQR, đang dùng danh sách dự phòng.)' : '';
      const text = banks.length
        ? banks.map((b) => `${b.code} (${b.shortName}, BIN ${b.bin}): ${b.name}`).join('\n') + note
        : `Không tìm thấy ngân hàng nào khớp "${query}".${note}`;
      return { content: [{ type: 'text' as const, text }], structuredContent: { source, banks } };
    },
  );

  server.registerTool(
    'generate_qr',
    {
      title: 'Tạo ảnh QR chuyển khoản',
      description:
        'Tạo mã QR chuyển khoản ngân hàng chuẩn NAPAS, trả về ảnh PNG và nội dung mã. ' +
        'Truyền payload (lấy từ settle_bill) để vẽ lại ảnh, hoặc truyền bank + accountNumber (+ amount, content) để tạo mã mới.',
      inputSchema: z.object({
        payload: z.string().max(512).optional().describe('Nội dung mã QR có sẵn, ví dụ từ trường qr.payload của settle_bill.'),
        bank: z.string().max(60).optional().describe('Mã ngân hàng (VCB, TCB, MB...), tên hoặc BIN.'),
        accountNumber: z.string().max(40).optional().describe('Số tài khoản nhận.'),
        amount: amountSchema.optional().describe('Số tiền (tùy chọn). Bỏ trống để người chuyển tự nhập.'),
        content: z.string().max(200).optional().describe('Nội dung chuyển khoản (tùy chọn). Tự bỏ dấu, tối đa 25 ký tự.'),
      }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ payload, bank, accountNumber, amount, content }) => {
      try {
        let qrPayload = payload?.trim();
        let summary: string;
        if (qrPayload) {
          if (!/^000201/.test(qrPayload)) throw new Error('payload không phải mã QR chuẩn EMVCo.');
          summary = 'Ảnh QR từ payload đã cho.';
        } else {
          if (!bank || !accountNumber) throw new Error('Cần payload, hoặc cả bank và accountNumber.');
          const { banks } = await directory.getBanks();
          const found = resolveBank(banks, bank);
          if (!found) throw new Error(`Không nhận ra ngân hàng "${bank}". Dùng tool list_banks để tra mã.`);
          const parsedAmount = amount === undefined || amount === '' ? undefined : parseAmount(amount);
          const cleanContent = content ? sanitizeContent(content) : '';
          qrPayload = buildVietQrPayload({
            bankBin: found.bin,
            accountNumber: accountNumber.replace(/[\s.-]+/g, ''),
            amount: parsedAmount,
            content: cleanContent,
          });
          summary =
            `QR chuyển khoản ${found.shortName} - ${accountNumber}` +
            (parsedAmount ? `, số tiền ${formatCurrency(parsedAmount)}` : ', người chuyển tự nhập số tiền') +
            (cleanContent ? `, nội dung "${cleanContent}"` : '') +
            '.';
        }
        const png = await qrPng(qrPayload);
        return {
          content: [
            { type: 'image' as const, data: toBase64(png), mimeType: 'image/png' },
            { type: 'text' as const, text: `${summary}\nNội dung mã QR: ${qrPayload}` },
          ],
          structuredContent: { payload: qrPayload },
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    'export_pdf',
    {
      title: 'Xuất bill ra PDF',
      description:
        'Tạo file PDF khổ A4 của bill để gửi bạn bè hoặc lưu lại: mã QR từng người, ai chuyển cho ai, các khoản chi và số dư. ' +
        'Dùng khi người dùng muốn chia sẻ, in hoặc tải bill. Người nhận chỉ cần mở file, không cần cài gì.',
      inputSchema: z.object({ bill: billSchema }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ bill }: { bill: BillInput }) => {
      try {
        const { banks } = await directory.getBanks();
        const normalized = normalizeBill(bill, banks);
        const fileName = pdfFileName(normalized.bill.name);
        const blob = toBase64(await billPdf(normalized));
        return {
          content: [
            { type: 'text' as const, text: `Đã tạo file ${fileName}.` },
            { type: 'resource' as const, resource: { uri: `file:///${fileName}`, mimeType: 'application/pdf', blob } },
          ],
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    'export_bill',
    {
      title: 'Xuất mã chia sẻ bill',
      description:
        'Nén bill thành một mã để mở lại và sửa tiếp bằng import_bill, vì server không lưu bill. ' +
        'Muốn gửi cho người khác xem thì dùng export_pdf.',
      inputSchema: z.object({ bill: billSchema }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ bill }: { bill: BillInput }) => {
      try {
        const { banks } = await directory.getBanks();
        const { bill: normalized } = normalizeBill(bill, banks);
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
      const skipped = decoded.expenses.filter((e) => e.participantIds.length === 0).map((e) => `"${e.name}"`);
      const note = [
        ...(skipped.length ? [`Đã bỏ khoản không có ai chia: ${skipped.join(', ')}. Hỏi người dùng nếu cần thêm lại.`] : []),
        ...(bill.collector ? [] : ['Bill này chưa có người đại diện thu (collector). Hỏi người dùng rồi điền trước khi gọi settle_bill.']),
      ].map((text) => ({ type: 'text' as const, text }));
      return {
        content: [{ type: 'text' as const, text: JSON.stringify(bill, null, 2) }, ...note],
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

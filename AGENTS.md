# AGENTS.md

Hướng dẫn chung cho mọi agent lập trình (Claude Code, Codex, Antigravity...) khi sửa repo này. `CLAUDE.md` chỉ trỏ sang đây, nên mọi thay đổi ghi vào file này.

## Quy ước

- **Tiếng Việt**: Mọi text người dùng hoặc agent đọc được (mô tả tool, thông báo lỗi, skill, README) viết bằng tiếng Việt.
- **Ít emoji**: Không dùng emoji trong tài liệu, mô tả tool hay output.
- **Không lưu dữ liệu**: Server không có storage. Agent gửi nguyên bill mỗi lần gọi tool. Không thêm database, KV hay file lưu bill.

## Tổng quan

Chia Bill MCP là MCP server (TypeScript, `@modelcontextprotocol/server` v2) chia tiền bill nhóm. Chạy hai kiểu từ cùng một code:

- **stdio** (`src/index.ts`): chạy trên máy qua `npx`.
- **Cloudflare Workers** (`src/worker.ts`): Streamable HTTP tại `/mcp`, có giới hạn tần suất theo IP, phục vụ cả client dùng giao thức cũ (`legacy: 'stateless'`).

Server dùng hai extension của MCP. Đọc tài liệu gốc trước khi sửa phần liên quan:

- MCP Apps (`src/ui/`, `settle_bill`): https://modelcontextprotocol.io/extensions/apps/overview
- Skills (`skills/`): https://modelcontextprotocol.io/extensions/skills/overview

## Lệnh

```bash
npm test            # build assets + vitest
npm run typecheck   # tsc cho Node, Worker, UI
npm run build       # build bản Node ra dist/
npm run dev:worker  # wrangler dev
npm run deploy      # wrangler deploy
```

`npm run build:assets` (chạy tự động trong các lệnh trên) đóng gói `src/ui/report-app.ts` + `src/ui/report.html`, `src/ui/landing.html` và `skills/**` thành `src/generated/assets.ts`, và cắt gọn font PDF thành `src/generated/pdf-fonts.ts` (gitignore). Sửa UI hoặc skill thì chạy lại.

## Kiến trúc

- `src/domain/`: lõi thuần, không phụ thuộc MCP.
  - `money.ts`: `parseAmount` đọc "450k", "1tr2", "1.200.000"; `formatCurrency` ra "1.200.000₫".
  - `bill-input.ts`: `BillInput` (người gọi bằng tên) -> `Bill` nội bộ (id `p1`, `e1`...). Gom mọi lỗi vào `BillValidationError`. `toBillInput` làm ngược lại.
  - `settlement.ts`: `calculateSettlement`, `collectThrough` (một người đại diện thu rồi chuyển lại, theo yêu cầu của chủ dự án; không quay về cách ghép tối ưu số lần chuyển), `calculateDetails`.
  - `report.ts`: `buildReport` (structuredContent) và `formatReport` (text).
  - `share.ts`: nén/giải nén LZString, tương thích link `?data=` của bản web cũ.
  - `banks.ts`: `BankDirectory` lấy danh sách từ `https://api.vietqr.io/v2/banks` (cache 12 giờ, lỗi thì dùng `banks-snapshot.ts`). `npm run update:banks` cập nhật bản dự phòng.
  - `vietqr.ts`: payload NAPAS/EMVCo + CRC16, port từ vietnam-bank-qr-mcp; test khớp output bản Python. Nội dung tối đa 25 ký tự, bỏ dấu.
  - `qr-art.ts`: kiểu vẽ QR (ô bo tròn, ba góc theo màu ngân hàng nhận tiền, logo ngân hàng ở giữa; không rõ ngân hàng thì dùng màu và logo Chia Bill), dùng chung cho SVG, PNG và PDF. Sửa kiểu vẽ thì `test/qr-art.test.ts` phải quét lại được.
  - `bank-logo.ts`: nhận ra ngân hàng từ BIN trong payload. `bank-brands.ts`: logo và màu, do `npm run update:banks` sinh ra, không sửa tay. Màu sai hoặc logo nguồn gắn nhầm thì sửa `COLOR_OVERRIDES`, `WRONG_LOGOS` trong `scripts/update-banks.mjs`. Chạy lại script xong phải nhìn lại logo, vì nguồn từng gắn nhầm.
  - `logo.ts`: logo tờ bill xé đôi, dùng cho trang chủ, favicon, QR và PDF.
  - `png.ts`: vẽ PNG thuần (CompressionStream), dùng chung cho server và UI.
  - `pdf.ts`: bộ ghi PDF tối giản với font Be Vietnam Pro nhúng sẵn. `bill-pdf.ts`: trình bày bill khổ A4.
- `src/server.ts`: `createChiaBillServer()` khai báo tool `settle_bill` (MCP App, `ui://chia-bill/report.html`), `generate_qr`, `list_banks`, `export_pdf`, `export_bill`, `import_bill`, prompt `chia-bill`, skill qua `SkillCatalog`.
- `src/ui/`: giao diện MCP App, dùng `App` từ `@modelcontextprotocol/ext-apps`, theo theme sáng/tối của host. `report-app.ts` vẽ ba tab và cho sửa bill tại chỗ, `bill-edit.ts` là các thao tác sửa (hàm thuần, có test). Bảng tính lại bằng chính lõi `src/domain/`, rồi báo bill mới cho agent qua `updateModelContext` (không có thì dùng `sendMessage`). Bill gốc nhận từ `_meta.bill` của `settle_bill`. Không dùng sự kiện `submit` vì sandbox của host có thể chặn. PDF tạo bằng cách gọi tool `export_pdf`.
- `src/landing.ts` + `src/ui/landing.html`: trang chủ của bản Worker. Số liệu trên tờ bill mẫu do lõi tính ra, không gõ tay. Client không xin `text/html` thì nhận bản text.
- Deploy: push lên `main` là Cloudflare Workers Builds chạy `npm test` rồi `npx wrangler deploy` lên https://chiabill.khoinda.vn.

## Quy tắc với MCP Apps và Skills

- Tool có giao diện vẫn phải trả `content` dạng text đầy đủ cho client không hiện được bảng.
- Giữ `structuredContent` gọn: một số host đưa cả phần này vào ngữ cảnh của model. Chi tiết từng khoản của từng người để bảng tự tính từ `_meta.bill`.
- `structuredContent` để vẽ bảng, `_meta.bill` là bill gốc để bảng cho sửa. Không đặt vào `_meta` thứ model cần biết.
- Giao diện là một file HTML tự chứa, không tải gì từ ngoài, không dựa vào `localStorage` hay sự kiện `submit`.
- Kiểm tra `app.getHostCapabilities()` trước khi dùng tính năng của host. Không có thì ẩn nút hoặc dùng cách khác.
- Người dùng sửa bill trên bảng thì phải báo bill mới cho agent. Chỉ gửi tin nhắn vào khung chat (`sendMessage`) khi người dùng bấm nút, không tự gửi sau mỗi lần sửa.
- Chuỗi từ bill đưa vào HTML phải qua `esc()`.
- Prompt `chia-bill` dùng chung nội dung `SKILL.md`, chỉ sửa một nơi. Quy tắc bắt buộc về dữ liệu phải nằm trong code, không chỉ trong skill.

## Lưu ý quan trọng

- Luôn dùng `big.js` cho tiền, lưu số tiền dạng chuỗi số nguyên đồng. `Big.min()` không tồn tại, dùng `a.lt(b) ? a : b`.
- `collector` (người đại diện thu) bắt buộc khi bill có khoản chi, ở cả tool lẫn bảng. Không thêm giá trị mặc định hay tự đoán.
- Lỗi do dữ liệu bill trả về `isError: true` kèm danh sách lỗi tiếng Việt, không throw.
- Thêm hoặc đổi tool: cập nhật `skills/chia-bill/SKILL.md`, `README.md` và `test/server.test.ts`.
- Skill phải giữ frontmatter `name` trùng tên thư mục (`chia-bill`).
- Tài khoản, số tiền và tên trong test hay ví dụ phải là dữ liệu giả. Mã QR hiện công khai không được chứa số tài khoản.

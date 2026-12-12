# CLAUDE.md

Hướng dẫn cho Claude Code khi làm việc với repo này.

## Quy ước

- **Tiếng Việt**: Mọi text người dùng hoặc agent đọc được (mô tả tool, thông báo lỗi, skill, README) viết bằng tiếng Việt.
- **Ít emoji**: Không dùng emoji trong tài liệu, mô tả tool hay output.
- **Không lưu dữ liệu**: Server không có storage. Agent gửi nguyên bill mỗi lần gọi tool. Không thêm database, KV hay file lưu bill.

## Tổng quan

Chia Bill MCP là MCP server (TypeScript, `@modelcontextprotocol/server` v2) chia tiền bill nhóm. Chạy hai kiểu từ cùng một code:

- **stdio** (`src/index.ts`): chạy trên máy qua `npx`.
- **Cloudflare Workers** (`src/worker.ts`): Streamable HTTP tại `/mcp`, có giới hạn tần suất theo IP, phục vụ cả client dùng giao thức cũ (`legacy: 'stateless'`).

## Lệnh

```bash
npm test            # build assets + vitest
npm run typecheck   # tsc cho Node, Worker, UI
npm run build       # build bản Node ra dist/
npm run dev:worker  # wrangler dev
npm run deploy      # wrangler deploy
```

`npm run build:assets` (chạy tự động trong các lệnh trên) đóng gói `src/ui/report-app.ts` + `src/ui/report.html` và `skills/**` thành `src/generated/assets.ts` (gitignore). Sửa UI hoặc skill thì chạy lại.

## Kiến trúc

- `src/domain/`: lõi thuần, không phụ thuộc MCP.
  - `money.ts`: `parseAmount` đọc "450k", "1tr2", "1.200.000"; `formatCurrency` ra "1.200.000₫".
  - `bill-input.ts`: `BillInput` (người gọi bằng tên) -> `Bill` nội bộ (id `p1`, `e1`...). Gom mọi lỗi vào `BillValidationError`. `toBillInput` làm ngược lại.
  - `settlement.ts`: `calculateSettlement`, `optimizeTransactions` (tham lam), `calculatePersonDetails`.
  - `report.ts`: `buildReport` (structuredContent) và `formatReport` (text).
  - `share.ts`: nén/giải nén LZString, tương thích link `?data=` của bản web cũ.
  - `banks.ts`, `qr.ts`: mã ngân hàng và link VietQR.
- `src/server.ts`: `createChiaBillServer()` khai báo tool `settle_bill` (MCP App, `ui://chia-bill/report.html`), `list_banks`, `export_bill`, `import_bill`, prompt `chia-bill`, skill qua `SkillCatalog`.
- `src/ui/`: giao diện MCP App, dùng `App` từ `@modelcontextprotocol/ext-apps`, hỗ trợ theme sáng/tối của host. Ảnh QR tải từ `https://img.vietqr.io` (khai báo trong CSP `resourceDomains`).

## Lưu ý quan trọng

- Luôn dùng `big.js` cho tiền, lưu số tiền dạng chuỗi số nguyên đồng. `Big.min()` không tồn tại, dùng `a.lt(b) ? a : b`.
- Lỗi do dữ liệu bill trả về `isError: true` kèm danh sách lỗi tiếng Việt, không throw.
- Thêm hoặc đổi tool: cập nhật `skills/chia-bill/SKILL.md`, `README.md` và `test/server.test.ts`.
- Skill phải giữ frontmatter `name` trùng tên thư mục (`chia-bill`).

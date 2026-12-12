# Chia Bill MCP

MCP server chia tiền bill nhóm cho AI Agent, viết cho thói quen của người Việt.

Kể cho agent nghe ai đã trả khoản gì trong buổi đi ăn, đi chơi, chuyến du lịch. Agent gọi Chia Bill để tính ai cần trả thêm, ai được nhận lại, cách chuyển khoản ít lần nhất, và tạo QR VietQR với đúng số tiền cho từng người.

- Miễn phí, không cần tài khoản.
- **Không lưu dữ liệu.** Server chỉ tính toán. Bill nằm trong cuộc trò chuyện của bạn.
- Tính bằng `big.js`, làm tròn tới từng đồng, không sai số dấu phẩy động.
- Hiểu cách viết tiền quen thuộc: `450k`, `1tr2`, `1.200.000`, `2 triệu`.
- Tự tạo QR chuyển khoản chuẩn NAPAS/VietQR (EMVCo), quét được bằng mọi app ngân hàng, không phụ thuộc dịch vụ tạo ảnh bên ngoài.
- Danh sách ngân hàng lấy trực tiếp từ API VietQR, có danh sách dự phòng khi API lỗi.
- Hỗ trợ [MCP Apps](https://modelcontextprotocol.io/extensions/apps/overview): client hỗ trợ sẽ hiện bảng quyết toán kèm QR ngay trong khung chat.
- Kèm skill `chia-bill` theo [extension Skills](https://modelcontextprotocol.io/extensions/skills/overview) để agent biết quy trình chia bill.

## Ví dụ

> Đi Đà Lạt 3 người An, Bình, Chi. An trả khách sạn 1tr8, Bình trả lẩu 450k nhưng chỉ An với Bình ăn. Chia giúp, tài khoản nhận tiền là Vietcombank 0123456789 của An.

Agent sẽ trả lời kiểu:

```
Tổng chi: 2.250.000₫ | 3 người | 2 khoản chi

Chuyển khoản tối ưu
- Chi chuyển cho An: 600.000₫
- Bình chuyển cho An: 375.000₫
```

kèm mã QR cho Chi và Bình.

## Kết nối

### Dùng bản public (Streamable HTTP)

Thêm MCP server với địa chỉ:

```
https://chiabill.khoinda.vn/mcp
```

- **Claude (web, desktop, mobile)**: Settings > Connectors > Add custom connector, dán địa chỉ trên.
- **Claude Code**: `claude mcp add --transport http chia-bill https://chiabill.khoinda.vn/mcp`
- **VS Code / Cursor / client khác**: thêm server kiểu `http` với địa chỉ trên.

Bản public giới hạn 120 request mỗi phút cho mỗi IP để chống lạm dụng.

### Chạy trên máy (stdio)

Cần Node.js 20 trở lên.

```json
{
  "mcpServers": {
    "chia-bill": {
      "command": "npx",
      "args": ["-y", "github:ndanhkhoi/chia-bill-mcp"]
    }
  }
}
```

Hoặc với Claude Code: `claude mcp add chia-bill -- npx -y github:ndanhkhoi/chia-bill-mcp`

## Tool

Server không lưu gì, nên agent giữ bill trong cuộc trò chuyện và gửi kèm mỗi lần gọi.

| Tool | Việc làm |
| --- | --- |
| `settle_bill` | Tính số dư từng người, chi tiết đã trả và phần phải chịu, danh sách chuyển khoản tối ưu, mã QR VietQR cho người cần trả. Có giao diện MCP App. |
| `generate_qr` | Tạo ảnh QR chuyển khoản (PNG) từ payload của `settle_bill`, hoặc từ ngân hàng + số tài khoản + số tiền + nội dung. |
| `list_banks` | Tra ngân hàng theo mã, tên hoặc BIN. Lấy từ API VietQR, cache 12 giờ, có danh sách dự phòng. |
| `export_bill` | Nén bill thành mã chia sẻ để gửi bạn bè hoặc lưu lại. |
| `import_bill` | Mở bill từ mã chia sẻ, hoặc từ link chia sẻ của bản web Chia Bill cũ (`...?data=...`). |

Ngoài ra có prompt `chia-bill` và skill `skill://chia-bill/SKILL.md` với cùng nội dung hướng dẫn, cho client chưa hỗ trợ Skills.

### Dạng bill

```json
{
  "name": "Đà Lạt tháng 12",
  "people": ["An", "Bình", "Chi"],
  "expenses": [
    { "name": "Khách sạn", "amount": "1tr8", "payer": "An" },
    { "name": "Lẩu", "amount": "450k", "payer": "Bình", "participants": ["An", "Bình"] }
  ],
  "bank": { "bank": "VCB", "accountNumber": "0123456789", "accountName": "NGUYEN VAN AN" }
}
```

- Gọi người bằng tên. Tên không phân biệt hoa thường và dấu, nhưng không được trùng nhau.
- `participants` bỏ trống nghĩa là chia đều cho tất cả.
- `bank` không bắt buộc. Có thì mỗi người cần trả nhận một QR chuyển đúng phần của mình vào tài khoản này.
- Bill sai (tên lạ, số tiền không đọc được, tên trùng) thì tool trả về toàn bộ lỗi một lần để agent sửa.

## Cách tính

1. Mỗi khoản chi chia đều cho những người cùng chia.
2. Số dư mỗi người = tổng đã trả - tổng phần phải chịu. Dương là cần nhận lại, âm là cần trả thêm.
3. Ghép người cần trả với người cần nhận theo thuật toán tham lam để số lần chuyển khoản ít nhất.

## QR chuyển khoản

Mã QR theo chuẩn NAPAS QR IBFTTA / EMVCo: dịch vụ `QRIBFTTA`, tiền tệ `704`, quốc gia `VN`, CRC16-CCITT. Nội dung chuyển khoản tự bỏ dấu và cắt còn 25 ký tự. Phần tạo payload port từ [vietnam-bank-qr-mcp](https://github.com/ndanhkhoi/vietnam-bank-qr-mcp) và được test khớp với bản gốc. Ảnh PNG tạo bằng code thuần, chạy được cả trên Node lẫn Cloudflare Workers.

Cập nhật danh sách ngân hàng dự phòng: `npm run update:banks`.

## Tự deploy lên Cloudflare Workers

```bash
npm install
npx wrangler login
npm run deploy
```

Server chạy trên gói miễn phí của Workers, không cần database. File cấu hình: [`wrangler.jsonc`](wrangler.jsonc). Đổi `routes` thành domain của bạn, hoặc xoá dòng đó để dùng địa chỉ `workers.dev`.

Repo có sẵn GitHub Action [`deploy.yml`](.github/workflows/deploy.yml) tự deploy khi push lên `main`. Cần thêm hai secret trong Settings > Secrets and variables > Actions:

- `CLOUDFLARE_API_TOKEN`: token có quyền "Edit Cloudflare Workers".
- `CLOUDFLARE_ACCOUNT_ID`: Account ID trong trang Workers & Pages.

## Phát triển

```bash
npm install
npm test             # test lõi tính toán và test MCP server
npm run typecheck    # kiểm tra kiểu cho bản Node, Worker và giao diện
npm run dev          # chạy bản stdio
npm run dev:worker   # chạy bản Worker tại http://localhost:8787/mcp
npm run inspect      # mở MCP Inspector
```

Cấu trúc:

```
src/
├── domain/          # Lõi: tính quyết toán, đọc số tiền, ngân hàng, QR VietQR + PNG, mã chia sẻ
├── ui/              # Giao diện MCP App (bảng quyết toán + QR)
├── server.ts        # Khai báo tool, prompt, resource, skill
├── index.ts         # Bản stdio (Node)
└── worker.ts        # Bản Cloudflare Workers (Streamable HTTP)
skills/chia-bill/    # Skill hướng dẫn agent
scripts/             # Đóng gói giao diện và skill vào code
test/
```

## Lịch sử

Chia Bill từng là một web app React. Từ bản 1.0, dự án được viết lại hoàn toàn thành MCP server, bỏ giao diện web nhưng giữ nguyên phần tính toán. Link chia sẻ của bản web cũ vẫn mở được bằng `import_bill`.

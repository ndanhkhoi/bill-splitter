# Chia Bill MCP

MCP server chia tiền bill nhóm cho AI Agent, viết cho thói quen của người Việt.

Kể cho agent nghe ai đã trả khoản gì trong buổi đi ăn, đi chơi, chuyến du lịch. Agent gọi Chia Bill để tính ai cần trả thêm, ai được nhận lại, ai chuyển tiền cho người đại diện thu, người đó chuyển lại cho ai, và tạo mã QR với đúng số tiền cho từng người.

- Miễn phí, không cần tài khoản.
- **Không lưu dữ liệu.** Server chỉ tính toán. Bill nằm trong cuộc trò chuyện của bạn.
- Tính bằng `big.js`, làm tròn tới từng đồng, không sai số dấu phẩy động.
- Hiểu cách viết tiền quen thuộc: `450k`, `1tr2`, `1.200.000`, `2 triệu`.
- Tự tạo QR chuyển khoản chuẩn NAPAS (EMVCo), quét được bằng mọi app ngân hàng, không phụ thuộc dịch vụ tạo ảnh bên ngoài.
- Danh sách ngân hàng lấy trực tiếp từ API VietQR, có danh sách dự phòng khi API lỗi.
- Hỗ trợ [MCP Apps](https://modelcontextprotocol.io/extensions/apps/overview): client hỗ trợ sẽ hiện bảng quyết toán ngay trong khung chat. Trên bảng có thể thêm, sửa, xoá khoản chi và người, đổi tài khoản nhận tiền, lưu PDF; bill mới được báo lại cho agent. Bấm "Sửa xong, hỏi agent" để agent xem lại các thay đổi và trả lời ngay.
- Kèm skill `chia-bill` theo [extension Skills](https://modelcontextprotocol.io/extensions/skills/overview) để agent biết quy trình chia bill.

## Ví dụ

> Đi Đà Lạt 3 người An, Bình, Chi. An trả khách sạn 1tr8, Bình trả lẩu 450k nhưng chỉ An với Bình ăn. Chia giúp, tài khoản nhận tiền là Vietcombank 0123456789 của An.

Agent sẽ trả lời kiểu:

```
Tổng chi: 2.250.000₫ | 3 người | 2 khoản chi

Chuyển khoản (An đại diện thu)
- Chi: 600.000₫
- Bình: 375.000₫
```

kèm mã QR cho Chi và Bình.

## Kết nối

### Dùng bản public (Streamable HTTP)

Thêm MCP server với địa chỉ:

```
https://chiabill.khoinda.vn/mcp
```

- **Claude (web, desktop, mobile)**: Settings > Connectors > Add custom connector, dán địa chỉ trên.
- **ChatGPT (web)**: mở chatgpt.com/plugins > dấu `+` > **Add custom MCP server**, dán địa chỉ vào **Server URL**, chọn **No authentication**, rồi **Create as a plugin**. OpenAI ghi tính năng này dành cho gói Business, Enterprise và Edu.
- **Gemini (web)**: Settings > Connected Apps (hoặc Personal Intelligence > Connected Apps) > Custom apps > **Add a custom app**, dán địa chỉ trên. Google hiện chỉ mở cho tài khoản cá nhân từ 18 tuổi ở Mỹ, dùng tiếng Anh và bật lưu lịch sử.
- **Codex**: `codex mcp add chia-bill --url https://chiabill.khoinda.vn/mcp`
- **Antigravity CLI**: `agy mcp add chia-bill https://chiabill.khoinda.vn/mcp`
- **Antigravity IDE**: thêm `"chia-bill": { "serverUrl": "https://chiabill.khoinda.vn/mcp" }` vào `mcpServers` trong `mcp_config.json`.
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
| `settle_bill` | Tính số dư từng người, chi tiết đã trả và phần phải chịu, các lần chuyển khoản qua người đại diện thu, mã QR cho người cần trả. Có giao diện MCP App. |
| `generate_qr` | Tạo ảnh QR chuyển khoản (PNG) từ payload của `settle_bill`, hoặc từ ngân hàng + số tài khoản + số tiền + nội dung. |
| `list_banks` | Tra ngân hàng theo mã, tên hoặc BIN. Lấy từ API VietQR, cache 12 giờ, có danh sách dự phòng. |
| `export_pdf` | Tạo file PDF khổ A4 để gửi bạn bè: mã QR từng người, ai chuyển cho ai, các khoản chi, số dư. |
| `export_bill` | Nén bill thành mã để mở lại và sửa tiếp bằng `import_bill`. |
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
  "bank": { "bank": "VCB", "accountNumber": "0123456789", "accountName": "NGUYEN VAN AN" },
  "collector": "An"
}
```

- Gọi người bằng tên. Tên không phân biệt hoa thường và dấu, nhưng không được trùng nhau.
- `participants` bỏ trống nghĩa là chia đều cho tất cả.
- `collector` là người đại diện thu tiền rồi chuyển lại cho ai cần nhận. **Bắt buộc** khi đã có khoản chi: thiếu thì tool báo lỗi để agent hỏi người dùng, không tự chọn thay.
- `bank` không bắt buộc, là tài khoản của người đại diện thu. Có thì mỗi người cần trả nhận một QR chuyển đúng phần của mình.
- Bill sai (tên lạ, số tiền không đọc được, tên trùng) thì tool trả về toàn bộ lỗi một lần để agent sửa.

## Cách tính

1. Mỗi khoản chi chia đều cho những người cùng chia.
2. Số dư mỗi người = tổng đã trả - tổng phần phải chịu. Dương là cần nhận lại, âm là cần trả thêm. Số lẻ làm tròn tới đồng: người cùng phần trả bằng nhau, vài đồng chênh lệch do người nhận nhiều nhất chịu.
3. Mọi người cần trả chuyển cho một người đại diện thu, rồi người đó chuyển lại cho ai cần nhận. Mỗi người khác chỉ chuyển hoặc nhận đúng một lần.

## QR chuyển khoản

Mã QR theo chuẩn NAPAS QR IBFTTA / EMVCo: dịch vụ `QRIBFTTA`, tiền tệ `704`, quốc gia `VN`, CRC16-CCITT. Nội dung chuyển khoản tự bỏ dấu và cắt còn 25 ký tự. Phần tạo payload port từ [vietnam-bank-qr-mcp](https://github.com/ndanhkhoi/vietnam-bank-qr-mcp) và được test khớp với bản gốc. Ảnh PNG tạo bằng code thuần, chạy được cả trên Node lẫn Cloudflare Workers.

Ba góc mã QR theo màu ngân hàng nhận tiền, ở giữa là logo ngân hàng. Ngân hàng chưa có logo thì dùng logo Chia Bill. Logo lấy từ VietQR, thuộc về từng ngân hàng và chỉ dùng để nhận biết nơi nhận tiền; Chia Bill không liên kết với ngân hàng nào.

Cập nhật danh sách ngân hàng dự phòng, logo và màu: `npm run update:banks`.

## PDF

`export_pdf` tạo file PDF bằng code thuần, không gọi dịch vụ ngoài. Font [Be Vietnam Pro](https://github.com/bettergui/BeVietnamPro) (giấy phép SIL OFL 1.1) được nhúng sẵn nên tiếng Việt hiển thị đúng trên mọi máy. Emoji trong tên bị bỏ, ký tự ngoài bảng Latin hiện thành "?".

## Kiến trúc MCP

Server dùng hai extension chính thức của MCP, chung một lõi tính toán ở `src/domain/`:

- **[MCP Apps](https://modelcontextprotocol.io/extensions/apps/overview)**: `settle_bill` trả về bảng quyết toán tương tác (`ui://chia-bill/report.html`, code ở `src/ui/`). Người dùng sửa bill ngay trên bảng, bảng tính lại tại chỗ rồi báo bill mới cho agent. Client không hỗ trợ vẫn nhận kết quả dạng text.
- **[Skills](https://modelcontextprotocol.io/extensions/skills/overview)**: `skills/chia-bill/SKILL.md` hướng dẫn agent quy trình chia bill, phục vụ tại `skill://chia-bill/SKILL.md`. Client không hỗ trợ dùng prompt `chia-bill` với cùng nội dung.

```mermaid
flowchart LR
  user([Người dùng])

  subgraph host [MCP Host]
    direction TB
    agent["LLM Agent<br/>(MCP Client)"]
    app["MCP App<br/>(iframe sandbox)"]
    agent <-->|"tool result / model context"| app
  end

  subgraph server ["MCP Server (stateless)"]
    skill[Skill]
    tools[Tools]
    ui[UI Resource]
    core[[Core logic]]
  end

  user <-->|chat| agent
  user <-->|thao tác| app
  agent -->|đọc quy trình| skill
  agent <-->|tool call| tools
  app -.->|tải HTML| ui
  tools --> core
```

Host và server nói chuyện bằng JSON-RPC qua Streamable HTTP hoặc stdio. MCP App trao đổi với host qua `postMessage`, không gọi thẳng server, và dùng chung core logic để tính lại ngay khi người dùng sửa bill.

Sửa code thì đọc [AGENTS.md](AGENTS.md), hướng dẫn dùng chung cho mọi agent lập trình.

## Tự deploy lên Cloudflare Workers

```bash
npm install
npx wrangler login
npm run deploy
```

Server chạy trên gói miễn phí của Workers, không cần database. File cấu hình: [`wrangler.jsonc`](wrangler.jsonc). Đổi `routes` thành domain của bạn, hoặc xoá dòng đó để dùng địa chỉ `workers.dev`.

Muốn tự deploy khi push lên `main`: trong Cloudflare, mở Worker > Settings > Builds, nối với repo GitHub, đặt build command là `npm test` và deploy command là `npx wrangler deploy`. Bản public dùng cách này, không cần secret trong GitHub.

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
├── domain/          # Lõi: tính quyết toán, đọc số tiền, ngân hàng, mã QR, PNG, PDF, mã bill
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

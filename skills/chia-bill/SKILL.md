---
name: chia-bill
description: Chia tiền bill nhóm theo kiểu người Việt. Dùng khi người dùng kể ai đã trả khoản gì trong một buổi đi ăn, đi chơi, du lịch và muốn biết ai phải chuyển cho ai bao nhiêu, kèm QR chuyển khoản.
---

# Chia bill nhóm

Server Chia Bill **không lưu gì**. Bạn tự giữ bill trong cuộc trò chuyện và gửi nguyên bill mỗi lần gọi tool.

## Dạng bill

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

- `people`: tên từng người, không trùng nhau (so khớp không phân biệt hoa thường và dấu).
- `expenses[].payer`: đúng một tên trong `people`.
- `expenses[].participants`: bỏ trống nghĩa là chia đều cho **tất cả** mọi người. Chỉ ghi khi khoản đó chỉ một số người dùng.
- `amount`: ghi nguyên như người dùng nói ("450k", "1tr2", "1.200.000", "2 triệu"). Server tự đọc và làm tròn tới đồng.
- `bank` (tùy chọn): tài khoản nhận tiền của người đứng ra thu. Có `bank` thì mỗi người cần trả sẽ có một mã QR chuyển khoản với đúng số tiền và nội dung chuyển khoản. `bank` nhận mã (VCB), tên (Vietcombank) hoặc BIN. Không chắc thì gọi `list_banks`.

- `collector` (bắt buộc khi đã có khoản chi): tên người đại diện thu tiền của cả nhóm rồi chuyển lại cho ai cần nhận. Tài khoản ở `bank` phải là của người này. Người dùng nói "chuyển vào tài khoản của An" thì An là người đại diện thu. Chưa biết thì hỏi, không tự chọn.

## Quy trình

1. Hỏi tên bill (hoặc tự đặt theo ngữ cảnh) và danh sách người tham gia.
2. Ghi từng khoản chi: tên, số tiền, ai trả, những ai cùng chia. Hỏi lại nếu thiếu số tiền hoặc người trả. Đừng đoán.
3. Hỏi ai đại diện thu tiền nếu người dùng chưa nói. Đây là thông tin bắt buộc, thiếu thì `settle_bill` báo lỗi. Hỏi thêm tài khoản ngân hàng của người đó để tạo mã QR, phần này không bắt buộc.
4. Gọi `settle_bill` với toàn bộ bill. Mỗi lần người dùng thêm, sửa, xoá khoản chi hoặc người, sửa bill trong cuộc trò chuyện rồi gọi lại `settle_bill` với bill mới.
5. Trình bày kết quả: ai cần trả, ai nhận lại, ai chuyển cho người đại diện thu (bước 1), người đại diện chuyển lại cho ai (bước 2). Client hiển thị được MCP App sẽ thấy bảng quyết toán kèm ảnh QR ngay trong khung chat.
6. Nếu client không hiện được bảng, và người dùng cần ảnh QR, gọi `generate_qr` với `qr.payload` của từng người cần trả.

## Người dùng tự sửa trên bảng

Client hỗ trợ MCP Apps hiện bảng cho phép người dùng tự thêm, sửa, xoá khoản chi và người, đổi tài khoản. Sau mỗi lần sửa, bảng gửi bill mới vào ngữ cảnh.

- Luôn dùng bill mới nhất từ bảng, thay cho bill bạn đang giữ. Không cần gọi lại `settle_bill` chỉ để xác nhận.
- Người dùng bấm "Sửa xong, hỏi agent" thì bảng gửi tin nhắn liệt kê thay đổi. Trả lời ngắn gọn: kết quả mới, và chỉ hỏi lại khi có điểm đáng ngờ. Nên để ý:
  - Số tiền thay đổi bất thường, ví dụ thiếu hoặc thừa một số 0.
  - Người đại diện thu giờ cũng phải trả tiền. Vẫn đúng, nhưng có thể hỏi có muốn đổi sang người được nhận lại nhiều nhất không. Đổi người thì phải hỏi tài khoản của người mới.
- Người dùng muốn tự nhập: gọi `settle_bill` với tên bill, danh sách người đã biết và `expenses: []` để mở bảng trống. Chưa có người đại diện thu cũng được, bảng sẽ hỏi trước khi cho thêm khoản chi.

## Khi tool báo lỗi

`settle_bill` trả về toàn bộ lỗi cùng lúc (tên không có trong danh sách, số tiền không đọc được, tên trùng...). Sửa hết rồi gọi lại. Lỗi về dữ liệu người dùng (thiếu tiền, không rõ ai trả) thì hỏi người dùng, không tự bịa.

## Xoá một người

Bỏ tên khỏi `people` và khỏi mọi `participants`. Nếu người đó là `payer` của khoản nào, hỏi người dùng khoản đó do ai trả thay vì tự gán.

## Chia sẻ và lưu lại

- Gửi cho bạn bè hoặc in: gọi `export_pdf` với toàn bộ bill. File PDF có mã QR từng người, ai chuyển cho ai, các khoản chi và số dư. Client không hiện được file thì nhắc người dùng bấm "Lưu PDF" trên bảng quyết toán.
- File PDF có số tài khoản nhận tiền, ai có file đều xem được.
- `export_bill` nén bill thành một mã để mở lại và sửa tiếp bằng `import_bill`.
- `import_bill` cũng đọc được link chia sẻ của bản web Chia Bill cũ (`...?data=...`).
- Muốn giữ bill lâu dài, nhắc người dùng lưu mã từ `export_bill`, vì server không lưu.

## QR chuyển khoản lẻ

`generate_qr` cũng dùng độc lập được: truyền `bank`, `accountNumber`, và tùy chọn `amount`, `content` để tạo ảnh QR chuyển khoản bất kỳ. Nội dung tự bỏ dấu và cắt còn 25 ký tự theo chuẩn NAPAS.

## Cách trình bày

- Tiếng Việt, ngắn gọn, tiền dạng `450.000₫`.
- Nói rõ số dư: âm là cần trả thêm, dương là cần nhận lại.
- Mỗi người chỉ chuyển hoặc nhận đúng một lần qua người đại diện thu. Số tiền trên mã QR bằng đúng số tiền ở bước 1.

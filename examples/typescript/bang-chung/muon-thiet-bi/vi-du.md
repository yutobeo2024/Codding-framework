# Mượn thiết bị

Hôm nay trong các ví dụ là 10/03/2026. Phòng có Máy chiếu, Micro không dây và Chân máy ảnh, chưa ai mượn gì.

## V1. Mượn một thiết bị đang rảnh
Lan chọn ngày trả 15/03/2026 rồi mượn Máy chiếu.
- Phải thấy: "Đang đăng nhập: Lan"
- Phải thấy: "Máy chiếu, hạn 15/03/2026, đang mượn"

## V2. Trả thiết bị
Lan mượn Máy chiếu rồi trả lại.
- Phải thấy: "Máy chiếu, hạn 17/03/2026, đã trả"
- Không được thấy: "hạn 17/03/2026, đang mượn"

## V3. Hẹn trả quá 14 ngày
Lan chọn ngày trả 25/03/2026 rồi bấm mượn.
- Phải thấy: "Ngày trả phải từ hôm nay tới 14 ngày nữa"
- Phải thấy: "Chưa mượn gì."

## K1. Thấy lượt mượn của người khác
Lan mượn Máy chiếu, sau đó Minh mở trang.
- Phải thấy: "Đang đăng nhập: Minh"
- Phải thấy: "Chưa mượn gì."
- Không được thấy: "Máy chiếu"

## K2. Hai người cùng mượn được một thiết bị
Minh mở trang lúc Máy chiếu còn rảnh, Lan mượn trước, rồi Minh mới bấm mượn.
- Phải thấy: "Thiết bị vừa có người khác mượn"
- Phải thấy: "Đang đăng nhập: Minh"
- Phải thấy: "Chưa mượn gì."

## K3. Bấm đúp thì mượn luôn cả món kế bên
Lan bấm đúp nút Mượn ở Micro không dây. Mượn xong, Chân máy ảnh trượt lên đúng chỗ vừa bấm.
- Phải thấy: "Micro không dây, hạn 17/03/2026, đang mượn"
- Không được thấy: "Chân máy ảnh, hạn"

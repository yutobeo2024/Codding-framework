# Ai thấy gì

Chủ dự án duyệt bảng này. Máy thử từng ô trên app thật với dữ liệu giả, mỗi lần `node harness/check.mjs --full`.
Mỗi ô ghi một trong bốn giá trị: `không`, `chỉ của mình`, `được`, `được, gồm dữ liệu của người khác`.

| Việc | Đường | Chưa đăng nhập | Chủ của dữ liệu | Người dùng khác |
|---|---|---|---|---|
| Xem tên mình | GET /api/me | không | chỉ của mình | chỉ của mình |
| Xem lượt mượn | GET /api/loans | không | chỉ của mình | chỉ của mình |
| Xem thiết bị rảnh | GET /api/loans/free-devices | không | được | được |
| Mượn thiết bị | POST /api/loans | không | được | được |
| Trả thiết bị | POST /api/loans/:id/return | không | được | không |

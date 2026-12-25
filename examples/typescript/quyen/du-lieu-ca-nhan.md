# Dữ liệu cá nhân

Chủ dự án duyệt bảng này trước khi ra mắt. Máy đọc các tệp migration rồi so: bảng hay cột nào chưa khai thì
`node harness/check.mjs --launch` nêu tên. Sửa bảng này là phải duyệt lại.
Bảng không có dữ liệu cá nhân thì ghi `không có`, bốn ô sau để trống được.

| Bảng | Cột cá nhân | Cột khác | Thu để làm gì | Giữ bao lâu | Ai xem | Xóa thế nào |
|---|---|---|---|---|---|---|
| users | name | id | hiện tên người đang mượn | tới khi nghỉ việc | chính người đó, người phụ trách kho | người phụ trách kho xóa khi có yêu cầu |
| sessions | token_hash, user_id | expires_at | giữ đăng nhập | tới khi phiên hết hạn | không ai | xóa cùng tài khoản |
| devices | không có | id, name | | | | |
| loans | borrower_id | id, device_id, borrowed_at, due_on, returned_at | biết ai đang giữ thiết bị | 1 năm sau khi trả | chính người mượn, người phụ trách kho | xóa cùng tài khoản |

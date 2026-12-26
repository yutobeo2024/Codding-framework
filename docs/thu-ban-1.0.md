# Dùng thử bản 1.0

Bản thử `v1.0.0-beta.1`. Chưa phải bản ổn định: cách khai trong `harness.json` còn có thể đổi trước 1.0. Cần chắc chắn thì dùng `v0.3.1` theo README.

Bản 1.0 khác hẳn 0.3.1: thay vì dặn agent, nó cài một bộ máy kiểm vào repo, chạy lúc commit và trên CI. Chưa thử cài cả hai bản vào cùng một repo, nên hãy thử trên repo chưa cài 0.3.1.

## Cần có
- Git và Node từ 22.12.
- `gitleaks`, để tìm khóa, token và mật khẩu trong code. Thiếu thì máy ghi "CHƯA KIỂM" phần bí mật và vẫn cho commit. CI tự cài công cụ này.
- Kiểm được nhiều nhất với repo TypeScript một package. Repo khác vẫn cài được, nhưng ít phép kiểm hơn.

## Cài
Tải bộ khung ra một thư mục nằm ngoài dự án:

```bash
git clone --branch v1.0.0-beta.1 https://github.com/yutobeo2024/Codding-framework.git bo-khung-1.0
```

Đứng trong thư mục dự án, xem trước sẽ đổi những gì. Lệnh này chưa ghi gì:

```bash
node ../bo-khung-1.0/init/init.mjs --root .
```

Thấy mục "PHẢI XỬ LÝ TRƯỚC" thì làm theo từng dòng rồi chạy lại. Repo TypeScript hay gặp hai việc: `package.json` thiếu lệnh kiểm kiểu, lint, test hoặc build, và chưa cài `dependency-cruiser`. Dùng TypeScript từ 7.1 (mẫu Vite mới dùng bản này) thì cần `dependency-cruiser` từ 18.8: `npm install -D dependency-cruiser@18`.

Đồng ý thì thêm `--apply`, rồi commit các tệp nó vừa thêm. Nên làm trong một PR riêng.

## Dùng
| Lệnh | Khi nào |
|---|---|
| `node harness/check.mjs --fast` | Trước khi commit. Git hook tự chạy lệnh này |
| `node harness/check.mjs --full` | Trước khi mở PR. CI cũng chạy lệnh này |

Đỏ thì đọc dòng "Cách sửa" ngay dưới lỗi. Phần nào chưa chạy được thì máy ghi "CHƯA KIỂM", không tính là đạt.

Hai phần phải tự bật trong `harness.json`, cách khai ở [`v1-contract.md`](v1-contract.md):
- `evidence`: chạy app thật rồi dựng một trang có ảnh để người không đọc code tự xem.
- `heavy`: kiểm thêm khi thay đổi chạm tiền, quyền, dữ liệu khách hay cấu trúc cơ sở dữ liệu.

## Cần biết trước
- **Xanh không có nghĩa là hết lỗi.** Máy chỉ bắt những kiểu lỗi đã có luật. Việc chạm tiền, quyền và dữ liệu khách vẫn cần người xem.
- **CI đỏ chưa chắc đã chặn được gộp.** Muốn chặn thì khóa nhánh chính trên GitHub và bắt buộc phép kiểm `kiem`. Kho riêng tư cần gói Pro trở lên mới khóa được.
- **`tep-canh-gac` đỏ** nghĩa là PR sửa chính các tệp giữ luật, nên người phải xem rồi tự gộp. Đó không phải là lỗi. Ở kho công khai, GitHub có thể chặn phép kiểm này mà không báo; lệnh cài có in cách bật.
- **Test Postgres và SQLite** chạy trên cơ sở dữ liệu trống, nên phải tự dựng cấu trúc trước. Tài khoản Postgres dùng để test cần quyền `CREATEDB`.
- **Mới thử thật với Postgres.** MySQL, SQLite, yarn và bun chưa được thử đầy đủ.

## Gỡ
```bash
node ../bo-khung-1.0/init/init.mjs --root . --remove
```

Thêm `--apply` để gỡ thật. `harness.json` bị xóa cùng, kể cả phần bạn khai thêm, nên cần thì chép ra trước. Code và các tệp khác của bạn được giữ nguyên.

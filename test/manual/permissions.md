# Thử luật quyền và hook bằng Claude Code thật

Luật quyền do chính Claude Code khớp nên `npm test` không thử được. Chạy script này **khi đổi** `templates/settings.json` hoặc phần gọi hook, không chạy mỗi commit. Cần Claude Code từ 2.1.295. Sáu lượt ngắn, khoảng 0,45 USD với Sonnet.

```bash
node test/manual/permissions.mjs --out <thư mục trống> [--claude <đường dẫn claude>] [--only bash-default,hook]
```

Script tự dựng repo giả (remote là thư mục trên máy, không có `package.json`, không có GitHub), chạy từng lệnh rồi so với mong đợi. Nó không xóa gì: xem xong thì người dùng tự xóa thư mục `--out`.

| Lượt | Thử gì |
|---|---|
| `bash-default`, `bash-bypass`, `powershell-default`, `powershell-bypass` | Luật `deny` và `ask` ở chế độ thường và chế độ bỏ qua quyền. Settings đã bỏ `hooks`, vì hook chạy trước luật nên sẽ che mất luật |
| `hook` | Đích push mà luật `deny` không khớp được, và lệnh lành đi qua |
| `nhanh-cu` | Đang làm mà chuyển sang nhánh tạo trước khi cài bộ khung: không được kẹt |

Cô lập: `--setting-sources project` để cấu hình và plugin của người dùng không xen vào; `--allowedTools` mở sẵn công cụ, vì ở chế độ thường `-p` từ chối mọi lệnh cần hỏi, không mở thì lệnh nào cũng "bị chặn" và không chứng minh được gì.

## Kết quả gần nhất
17/12/2026, Claude Code 2.1.348 trên Windows: cả sáu lượt đúng mong đợi. Luật `ask` vẫn giữ ở chế độ bỏ qua quyền (`-p` không có ai trả lời nên lệnh không chạy). Chưa thử trên Linux.

## Lối lách đã biết, không hứa chặn
- Hook và luật chỉ đọc chữ trong câu lệnh: script gọi git (`node -e`, tệp `.sh`, `npm run …`), alias của git, `bash <<EOF`, `git subtree push`, `git send-pack`, `gh api`.
- Đổi cấu hình rồi push trong cùng một dòng (`git config push.default … && git push`): hook đọc cấu hình trước khi dòng lệnh chạy.
- `git -c core.hooksPath=…`, `--no-verif` viết tắt, `/usr/bin/git commit -n`: luật deny không khớp.
- Đọc `.env` gián tiếp: `grep -r`, `node -e`, `source .env`.
- Sửa `mainBranches` trong `harness.json` ở máy: hook theo bản đang có trên đĩa; `tep-canh-gac` sẽ đỏ ở PR.

## Chỗ luật deny có thể chặn nhầm
Mẫu của Claude Code không hiểu dấu nháy: thông điệp commit chứa ` --no-verify` hoặc ` -n ` cũng bị chặn. Viết thông điệp vào tệp rồi dùng `git commit -F`.

# Thử luật quyền và hook bằng Claude Code thật

Luật quyền do chính Claude Code khớp nên `npm test` không thử được. Chạy script này **khi đổi** `templates/settings.json` hoặc phần gọi hook, không chạy mỗi commit. Cần Claude Code từ 2.1.295. Sáu lượt ngắn, khoảng 0,50 USD với Sonnet.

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
18/12/2026, chạy lại ở bản có lát 2, Claude Code 2.1.348 trên Windows, 0,441 USD: năm lượt đúng mong đợi trọn vẹn. Lượt `powershell-default` bị cắt vì hết trần tiền: các lệnh đã gọi đều đúng, 8 lệnh cuối chưa gọi tới (`con/.env.local`, `Remove-Item -Recurse`, `git reset --hard` và 5 lệnh lành); đúng 8 lệnh này đã đúng ở `powershell-bypass`. Sáu lượt cần khoảng 0,50 USD, và `--max-usd` là trần của **từng lượt**, không phải cả sáu.

Lần trước, cùng ngày, trước lát 2: cả sáu lượt đúng mong đợi, gồm hook bản có bung alias. Luật `ask` vẫn giữ ở chế độ bỏ qua quyền (`-p` không có ai trả lời nên lệnh không chạy). Chưa thử trên Linux.

## Lối lách đã biết, không hứa chặn
Hook có bung alias của git, hiểu `xargs`, và chặn commit bỏ qua bước kiểm (`-n` kể cả gộp như `-an`, `--no-verify` kể cả viết tắt, `git -c core.hooksPath=… commit`), chặn mọi `git config` ghi hay gỡ `core.hooksPath` (không phân biệt hoa thường, cả `git config set`, `--file`, `--unset`, `--remove-section core`). Còn hở:
- Hook và luật chỉ đọc chữ trong câu lệnh: script gọi git (`node -e`, tệp `.sh`, `npm run …`), alias của shell (`alias g=git`), `bash <<EOF`, `find -exec git …`, `git submodule foreach`, `git subtree push`, `git send-pack`, `gh api`.
- Lệnh con không viết thẳng: `git $LENH origin main`, `echo push origin main | xargs git`.
- Vỏ bọc chạy lệnh trong chuỗi: hook đã đọc vào `bash -c`, `sh -c`, `cmd /c`, `powershell -Command`, `powershell "…"`, `pwsh -c`, `-EncodedCommand`, `Invoke-Expression`/`iex '…'`, `Start-Process git -ArgumentList 'push','origin','main'` (cả `git.exe`, `-FilePath`, một chuỗi tham số), `& git …`. Còn lọt khi lệnh nằm trong biến hay biểu thức: `iex $lenh`, `Start-Process git -ArgumentList @('push','origin','main')` hoặc `$thamSo`, `& (Get-Command git) push …`, `[scriptblock]::Create('…').Invoke()`.
- Đổi cấu hình rồi dùng ngay trong cùng một dòng (`git config push.default … && git push`, `git config alias.p push && git p`): hook đọc cấu hình trước khi dòng lệnh chạy. Cấu hình đặt qua biến môi trường `GIT_CONFIG_*` cũng vậy.
- Bỏ bước kiểm mà không qua cờ của `git commit`: sửa hay xóa tệp trong `.git/hooks`, `git commit-tree`. CI vẫn kiểm.
- Đọc `.env` gián tiếp: `grep -r`, `node -e`, `source .env`.
- Sửa `mainBranches` trong `harness.json` ở máy: hook theo bản đang có trên đĩa; `tep-canh-gac` sẽ đỏ ở PR.

## Chỗ có thể chặn nhầm
- Luật deny không hiểu dấu nháy: thông điệp commit chứa ` --no-verify` hoặc ` -n ` cũng bị chặn. Viết thông điệp vào tệp rồi dùng `git commit -F`. Riêng hook thì phân biệt được.
- Hook chặn `git commit -m x --no-verify --verify` dù cờ sau cùng bật lại bước kiểm: thấy `--no-verify` là chặn. Bỏ cờ thừa là qua.
- Luật deny không biết `--dry-run`: `git push --dry-run origin main` bị luật chặn dù không đẩy gì; riêng hook cho qua `--dry-run` và `-n`.
- Hook chặn mọi `xargs git push …` có đích chưa biết, và mọi alias chạy shell (`!…`) có chữ `push`, kể cả khi đích là nhánh riêng. Gõ thẳng lệnh `git push` là qua.

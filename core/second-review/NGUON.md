# Nguồn của hai tệp chữ gửi cho người soát thứ hai

`method.md` và `attack-classes.md` chép có sửa từ skill `security-audit` của Cloudflare, bản ghim `ff8913ca900023b4b50b7d0db54fb9c321d7d29f`, giấy phép MIT ở `LICENSE` cạnh tệp này. Không chép và không chạy script nào của họ.

| Tệp | Từ | Đã đổi |
|---|---|---|
| `method.md` | `diff-review/instructions.md`, `prompt-parts.md` | Bỏ mọi câu bảo đọc thêm tệp hay dùng công cụ, bỏ phần mô hình đe dọa, phần kết quả của lần soát trước và phần ngân sách. Thêm: chỉ dùng chữ trong gói, xem trước tệp ghi SENSITIVE, dạng trả lời của bộ khung, trả lời bằng tiếng Việt |
| `attack-classes.md` | `ATTACK-CLASSES.md` | Chỉ giữ các lớp hợp với app web TypeScript và Postgres. Bỏ dòng "Signals", chữ dành cho việc chia agent, và chỗ dẫn sang tệp khác |
| `schema.json` | không | Tự viết |

Đổi hai tệp chữ là đổi điều người soát thứ hai tìm: sửa ở kho bộ khung, có người xem, không sửa lúc đang soát.

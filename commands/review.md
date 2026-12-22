---
description: "Giai đoạn 5 (Deploy): một người soát độc lập tìm cách phá thay đổi, đối chiếu với ví dụ nghiệm thu hoặc spec và plan"
argument-hint: "[việc hoặc slug] [nhánh gốc, mặc định main]"
---
Tham số: $ARGUMENTS

1. Giao cho một subagent `reviewer` **mới**. Chỉ đưa: tên việc, nhánh gốc để nó tự lấy diff, và đường dẫn các tệp có thật trong số này: `bang-chung/<việc>/vi-du.md`, trang `bang-chung/ket-qua/<việc>.html`, `sdlc/<slug>/spec.md`, `plan.md`, `REVIEW.md`. **Không** kể vì sao viết như vậy, không nói chỗ nào bạn thấy chắc hay thấy lo: người soát biết trước là mất tác dụng.
2. `check` báo "MỨC NẶNG": commit code trước, rồi mới giao soát. Lưu **nguyên văn** báo cáo vào `soat/<tên>.md` (tên ngắn, không dấu), commit, chạy lại `node harness/check.mjs --full`. Bạn **không** tự viết hay sửa mã nội dung, mục "Tệp Nặng chưa xem" và lời phân xử, kể cả khi máy báo sai dạng: giao lại cho chính người soát đó. Sửa code Nặng sau khi soát thì phải soát lại; chỉ thêm test thì không.
   Việc thường mà repo có `bang-chung/<việc>/`: lưu **nguyên văn** báo cáo vào `bang-chung/<việc>/soat.md`, không tóm tắt, không bỏ phát hiện mình không đồng ý, rồi commit. Trang bằng chứng sẽ hiện nguyên văn đó ở lần chạy `check` kế tiếp.
3. Trình lại cho người dùng: số phát hiện theo mức, rồi từng phát hiện. Không đồng ý phát hiện nào thì nói lý do ngay cạnh nó.

Bạn KHÔNG phê duyệt PR; phát hiện là thông tin cho người quyết định. Sửa xong một phát hiện thì chạy lại đúng cách tái hiện của nó. Nếu cùng một lỗi xuất hiện lần thứ hai, ghi mục "Ma sát cho người bảo trì" (triệu chứng, ở đâu, mấy lần) và đề xuất chạy `/sdlc:improve`; không tự sửa CLAUDE.md hay AGENTS.md. Nếu diff làm CLAUDE.md, `docs/product/` hoặc `docs/runbook.md` lỗi thời, nói rõ.

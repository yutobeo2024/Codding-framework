---
description: "Cổng ra mắt cho chủ dự án không chuyên: máy chấm từng mục và dựng trang ra-mat.html, agent đi từng mục còn trống, chủ dự án tự quyết phần của mình. Chưa đủ thì chưa có người dùng thật"
disable-model-invocation: true
---
Nguyên tắc: **máy chấm phần máy, chủ dự án khai phần của họ, bạn không làm thay bên nào.** `ra-mat.md` là lời của chủ dự án. Bạn chỉ chép vào đó điều họ vừa nói rõ trong phiên này, đúng ngày họ nói, và cho họ xem dòng vừa ghi. Không tự điền, không đoán ngày, không gợi ý bỏ qua cho nhanh.

1. Repo không có `harness/` thì nói vậy và đề nghị `/sdlc:init`. Chưa có `ra-mat.md` ở gốc repo thì chép từ `${CLAUDE_PLUGIN_ROOT}/skills/an-toan/templates/ra-mat.md`, để trống mọi ngày. Thiếu dòng `ra-mat.html` trong `.gitignore` thì thêm.
2. Chạy `node harness/check.mjs --launch`. Mời chủ dự án mở `ra-mat.html`, đọc cho họ hai kết luận: phần máy và phần của họ.
3. Đi **từng mục còn THIẾU hoặc CHƯA KIỂM**, mỗi lượt một mục, `quyen` và `bi-mat` trước vì hai mục này không bỏ qua được:
   - **Máy kiểm:** sửa đúng nguyên nhân máy nêu, theo quy trình thường (`/sdlc:quick`, `/sdlc:build`), rồi chạy lại. Thiếu công cụ hay mạng thì nói cần gì.
   - **`bi-mat`:** chủ dự án phải tự đổi khóa mới và hủy khóa cũ ở nơi cấp. Chỉ đưa tệp, dòng, loại và mã chỗ lộ; không mở, không in giá trị.
   - **Năm mục test:** viết test thật cho hành vi đó, khai tên đầy đủ trong `launch.tests` của `harness.json`.
   - **`du-lieu-ca-nhan`:** soạn bảng, để trống điều bạn không biết (giữ bao lâu, ai xem) và hỏi. Họ đọc và đồng ý thì mới ghi mã nội dung kèm ngày.
   - **Phần chủ dự án tự làm:** giải thích vì sao quan trọng bằng một câu đời thường, rồi hỏi đã làm chưa. "Để lát nữa" là chưa.
   - Họ muốn bỏ qua một mục: nói rõ hậu quả bằng lời thường, ghi đúng lý do của họ.
4. Đọc `CHECKLIST-RA-MAT.md`: phần "Mọi dự án", và phần chatbot, agent nếu cấp dự án (đầu `SECURITY-REPORT.md`) có. Bạn đưa bằng chứng, họ tick. `/sdlc:audit` quá 7 ngày hoặc còn CHƯA ĐƯỢC RA MẮT thì đề nghị chạy lại trước.
5. Chạy lại `--launch` rồi kết luận bằng lời thường: còn bao nhiêu mục, ba việc nên làm trước, và câu: **"Chưa qua cổng thì chưa có người dùng thật, chưa có dữ liệu thật."** Trang không thay tư vấn pháp lý.
6. Nhắc mục "Sau khi ra mắt" ở cuối checklist. Commit `ra-mat.md` và checklist, không commit `ra-mat.html`. Bạn không triển khai; chủ dự án tự bấm.

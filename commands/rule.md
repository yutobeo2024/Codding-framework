---
description: "Biến một quy tắc nói bằng lời (\"không bao giờ được…\") thành thứ máy giữ: ràng buộc, test hoặc luật lint có sẵn"
argument-hint: "<quy tắc bằng lời thường>"
---
Quy tắc người dùng muốn giữ: $ARGUMENTS

1. **Viết lại cho rõ, bằng lời thường:** áp dụng cho cái gì, một ví dụ được phép, một ví dụ bị cấm. Câu gốc có hai cách hiểu cho ra hành vi khác nhau thì hỏi người dùng chọn, không đoán. Repo có `docs/decisions/` thì ghi quyết định vào đó theo mẫu của repo.
2. **Tìm chỗ code đang trái luật, sửa nó trước.** Agent chép theo code có sẵn: đoạn mẫu còn sai thì thêm luật chỉ làm mọi việc sau đỏ. Nhiều chỗ quá thì liệt kê và hỏi, không tự nới luật cho vừa.
3. **Chọn tầng mạnh nhất làm được,** theo thứ tự:
   - ràng buộc trong cơ sở dữ liệu (`CHECK`, `UNIQUE`, khóa ngoại) hoặc kiểu dữ liệu, để việc sai không thể xảy ra;
   - test hành vi, đi qua đúng đường người dùng đi (API, màn hình), không soi chữ trong mã nguồn;
   - luật lint có sẵn của công cụ repo đang dùng, khi luật nói về cách viết code.

   Không tự viết linter, không thêm công cụ, không thêm script riêng. Ràng buộc đổi cấu trúc dữ liệu thì theo cách làm migration của repo, và nói trước nếu dữ liệu đang có có thể vi phạm.
4. **Bằng chứng hai chiều nằm lại trong repo** dưới dạng test: một ca vi phạm bị từ chối đúng lý do, một ca hợp lệ vẫn qua. Trước khi có luật, ca vi phạm phải đỏ; chạy cho thấy điều đó. Luật lint thì tạm viết một vi phạm, chạy cho đỏ, rồi bỏ đi.
5. **Lời báo lỗi** nói đủ ba điều: vi phạm gì, luật nào, sửa thế nào.
6. **Báo đúng mức đang giữ:** chỉ ở máy khi chạy test, ở CI, hay chưa chắc. Chưa thấy CI chạy thì không nói "đã chặn được". Không sửa CI, hook hay cấu hình nhánh nếu người dùng không yêu cầu riêng.
7. Commit `rule(<tên>): <luật bằng lời thường>`.

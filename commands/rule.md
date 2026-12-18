---
description: "Biến một quy tắc nói bằng lời (\"không bao giờ được…\") thành thứ máy giữ: ràng buộc, test hoặc luật lint có sẵn"
argument-hint: "<quy tắc bằng lời thường>"
---
Quy tắc người dùng muốn giữ: $ARGUMENTS

1. **Viết lại cho rõ, bằng lời thường:** áp dụng cho cái gì, một ví dụ được phép, một ví dụ bị cấm. Câu gốc có hai cách hiểu cho ra hành vi khác nhau thì hỏi người dùng chọn, không đoán; không có ai trả lời thì lấy cách hiểu chặt hơn và ghi giả định vào thông điệp commit. Repo có `docs/decisions/` thì ghi quyết định vào đó theo mẫu của repo.
2. **Tìm chỗ code đang trái luật, sửa nó trước.** Agent chép theo code có sẵn: đoạn mẫu còn sai thì thêm luật chỉ làm mọi việc sau đỏ. Nhiều chỗ quá thì liệt kê và hỏi, không tự nới luật cho vừa.
3. **Chọn tầng mạnh nhất làm được,** theo thứ tự:
   - ràng buộc trong cơ sở dữ liệu (`CHECK`, `UNIQUE`, khóa ngoại) hoặc kiểu dữ liệu, để việc sai không thể xảy ra;
   - test hành vi, đi qua đúng đường người dùng đi (API, màn hình), không soi chữ trong mã nguồn;
   - luật lint có sẵn của công cụ repo đang dùng, khi luật nói về cách viết code.

   Không tự viết linter, không thêm công cụ, không thêm script riêng. Thêm luật vào cấu hình lint sẵn có thì được, và nói cho người dùng biết vì đó là tệp canh gác. Ràng buộc đổi cấu trúc dữ liệu thì theo cách làm migration của repo, đọc lại tệp máy sinh ra xem nó có chạy được trên bảng đã có dữ liệu không, và nói trước nếu dữ liệu đang có có thể vi phạm.
   Test cũ dựng tình huống trái luật mới thì sửa phần dựng, giữ nguyên phần so, và liệt kê test đã sửa.
4. **Bằng chứng hai chiều nằm lại trong repo** dưới dạng test: một ca vi phạm bị từ chối đúng lý do, một ca hợp lệ vẫn qua. Phải thấy ca vi phạm đỏ khi chưa có luật; code vốn đã đúng thì tạm làm sai code, chạy cho đỏ, rồi trả lại. Riêng luật lint không để lại test: tạm viết vi phạm, chạy cho đỏ, bỏ đi, và ghi kết quả vào báo cáo.
   **Rồi tự đi đường vòng.** Viết ra ít nhất ba cách khác mà một việc bình thường sau này có thể vi phạm luật mà không đụng chỗ bạn vừa giữ: bảng mới hay cột mới chứa cùng thứ đó, đường API mới (cả đọc lẫn ghi, có tham số, theo mã), tham số mới trên đường cũ, làm việc đó ngay trong SQL hay bằng hàm khác của thư viện, hai yêu cầu cùng lúc, migration sau gỡ mất ràng buộc. Thử từng cách. Lọt thì đặt lại ở chỗ mọi đường đều phải đi qua, hoặc thêm test cho kết quả người dùng thấy. Không giữ nổi thì để vào báo cáo, không im lặng.
   Test quét nhiều đường thì phải gọi bằng dữ liệu có thật (mã có thật, đủ tham số). Đường nào nó không kiểm được thì đỏ kèm cách khai thêm cho đường đó, không coi 404 hay danh sách rỗng là đạt. Thứ phải khai thì để máy đòi, không chỉ nhắc bằng chú thích: lấy danh sách đường và tham số từ chính app, lấy danh sách bảng từ cơ sở dữ liệu (bảng mới trỏ tới cùng những thứ luật nói tới), cái nào chưa khai là đỏ.
   **Rồi thử trên thay đổi tốt đã có, để bắt đỏ oan.** Chọn 3 tới 5 thay đổi đã gộp gần đây, ưu tiên thay đổi chạm đúng vùng luật nói tới. Với từng cái, lấy bản code ngay sau thay đổi đó ra một worktree tạm, đặt luật mới vào rồi chạy. Đỏ thì đọc kỹ: thay đổi cũ trái luật thật thì báo người dùng; thay đổi cũ đúng thì luật đang đỏ oan, sửa luật rồi thử lại từ đầu. Bản cũ chưa có chỗ để đặt luật thì ghi là không thử được, không tính là qua. Lịch sử quá ngắn thì tự viết hai thay đổi bình thường quanh vùng đó mà thử. Không đụng thay đổi đang dở của người dùng; xong thì liệt kê worktree tạm đã tạo.
5. **Lời báo lỗi** nói đủ ba điều: vi phạm gì, luật nào, sửa thế nào.
6. **Báo đúng mức đang giữ:** chỉ ở máy khi chạy test, ở CI, hay chưa chắc. Chưa thấy CI chạy thì không nói "đã chặn được". Liệt kê bằng lời thường những đường vòng còn lọt, và đã thử luật trên mấy thay đổi cũ, mấy cái đỏ oan. Không sửa CI, hook hay cấu hình nhánh nếu người dùng không yêu cầu riêng.
7. Commit `rule(<tên-không-dấu>): <luật bằng lời thường>`.

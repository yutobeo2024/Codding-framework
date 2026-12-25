// Danh sách luật phải có, theo thứ tự in ra. Thiếu tệp luật nào là đỏ, không lặng lẽ bỏ qua.
export const EXPECTED_RULES = [
  'guard-files', // tệp canh gác bị đổi: chỉ báo cho người xem
  'no-suppressions', // luật 7: không tắt lint, tắt kiểu
  'tests-kept', // test không bị bớt, không bị bỏ qua
  'migrations', // luật 6
  'migration-safety', // migration mới chỉ thêm; lệnh có thể mất dữ liệu thì chủ dự án duyệt
  'max-lines', // luật 10
  'boundaries', // luật 8: gọi nhau qua cửa
  'browser-safe', // luật 9: giao diện không kéo theo mã máy chủ
  'secrets', // gitleaks
  'commands', // types, lint, format, test, build do repo khai
  'postgres-tests', // test có hai người cùng lúc, trên Postgres thật
  'migration-rollback', // nâng cấp thử trên dữ liệu cũ, rồi chạy bản code đang phát hành trên cấu trúc mới
  'permissions', // bảng "ai thấy gì", thử từng ô trên app thật
  'mutation', // làm sai từng chỗ trên dòng Nặng vừa đổi, xem test có bắt được không
  'review', // việc Nặng có báo cáo soát của đúng bản này; đọc kết quả của mutation nên phải đứng sau nó
  'second-review', // đã gọi người soát thứ hai cho đúng bản này chưa; luật chỉ đọc tệp kết quả, không tự gọi
  'evidence', // ví dụ nghiệm thu chạy trên app thật, dựng trang cho chủ dự án xem
];

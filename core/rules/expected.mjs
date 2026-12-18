// Danh sách luật phải có, theo thứ tự in ra. Thiếu tệp luật nào là đỏ, không lặng lẽ bỏ qua.
export const EXPECTED_RULES = [
  'guard-files', // tệp canh gác bị đổi: chỉ báo cho người xem
  'no-suppressions', // luật 7: không tắt lint, tắt kiểu
  'tests-kept', // test không bị bớt, không bị bỏ qua
  'migrations', // luật 6
  'max-lines', // luật 10
  'boundaries', // luật 8: gọi nhau qua cửa
  'browser-safe', // luật 9: giao diện không kéo theo mã máy chủ
  'secrets', // gitleaks
  'commands', // types, lint, format, test, build do repo khai
  'postgres-tests', // test có hai người cùng lúc, trên Postgres thật
  'permissions', // bảng "ai thấy gì", thử từng ô trên app thật
  'evidence', // ví dụ nghiệm thu chạy trên app thật, dựng trang cho chủ dự án xem
];

# Tính năng mẫu: mượn thiết bị

Viết tính năng mới thì làm theo `src/features/loans/`: `data/` gọi cơ sở dữ liệu, `api/` nhận yêu cầu, `ui/` là màn hình. Code bên ngoài chỉ vào qua `index.ts` (máy chủ) và `ui/index.ts` (giao diện).

Chạy thử trên máy, không cần Postgres:
1. `pnpm install`, rồi `pnpm db:seed` và đặt biến `DEV_SESSION_TOKEN` như nó in ra.
2. `pnpm dev` ở một cửa sổ, `pnpm dev:web` ở cửa sổ khác.

`*.pg.test.ts` chỉ chạy khi `DATABASE_URL_TEST` trỏ tới Postgres thật, dành riêng cho test.

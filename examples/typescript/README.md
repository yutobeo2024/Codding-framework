# Tính năng mẫu: mượn thiết bị

Viết tính năng mới thì làm theo `src/features/loans/`: `data/` gọi cơ sở dữ liệu, `api/` nhận yêu cầu, `ui/` là màn hình. Code bên ngoài chỉ vào qua `index.ts` (máy chủ) và `ui/index.ts` (giao diện).

Muốn bấm thử: `pnpm install` một lần, rồi `node src/server/try.ts`. Lệnh in ra địa chỉ để vào làm Lan hay Minh. Dữ liệu là giả, tắt đi là mất.

Viết code thì chạy hai phần riêng để sửa là thấy ngay:
1. `pnpm db:seed` và đặt biến `DEV_SESSION_TOKEN` như nó in ra.
2. `pnpm dev` ở một cửa sổ, `pnpm dev:web` ở cửa sổ khác.

Ví dụ nghiệm thu ở `bang-chung/<việc>/vi-du.md`, kịch bản làm lại từng ví dụ ở `vi-du.spec.ts` cạnh đó. `node harness/check.mjs --evidence <việc>` chạy chúng trên app thật rồi dựng trang `bang-chung/ket-qua/<việc>.html`.

`*.pg.test.ts` chỉ chạy khi `DATABASE_URL_TEST` trỏ tới Postgres thật, dành riêng cho test.

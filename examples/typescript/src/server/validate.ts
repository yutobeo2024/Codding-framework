import type { MiddlewareHandler } from 'hono';
import { validator } from 'hono/validator';
import { z } from 'zod';
import type { AppEnv } from './context.ts';
import { AppError } from './errors.ts';

type Validated<T extends z.ZodType, K extends string> =
  MiddlewareHandler<AppEnv, string, { in: Record<K, z.input<T>>; out: Record<K, z.output<T>> }>;

/** Kiểm đầu vào bằng Zod trước khi vào hàm xử lý; sai thì 400 kèm chỗ sai. */
export function validate<T extends z.ZodType, K extends 'json' | 'query' | 'param'>(target: K, schema: T) {
  // Hono tự suy kiểu gửi lên từ kiểu đã đổi (số thay vì chuỗi), nên khai lại theo đúng schema cho phía gọi.
  return validator(target, (value) => {
    const result = schema.safeParse(value);
    if (!result.success) throw new AppError(400, 'invalid_input', `Dữ liệu không hợp lệ. ${z.prettifyError(result.error)}`);
    return result.data;
  }) as unknown as Validated<T, K>;
}

/** Mã số nằm trong cột integer của Postgres. */
export const id = z.int32().positive();
/** Mã số lấy từ đường dẫn hoặc tham số truy vấn, vốn là chuỗi. */
export const idText = z.coerce.number<string>().pipe(id);

export const pageSize = z.coerce.number<string>().pipe(z.int().min(1).max(50)).default(20);

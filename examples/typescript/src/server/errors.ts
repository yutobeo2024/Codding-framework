import type { ContentfulStatusCode } from 'hono/utils/http-status';

/** Lỗi được phép cho người dùng thấy. Lỗi khác thì chỉ ghi ở máy chủ. */
export class AppError extends Error {
  readonly status: ContentfulStatusCode;
  readonly code: string;

  constructor(status: ContentfulStatusCode, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

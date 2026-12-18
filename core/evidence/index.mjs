// Kịch bản bằng chứng import tệp này. Nó chỉ chuyển sang phần trợ giúp mà bản check đang chạy chỉ định:
// trên CI đó là bản của nhánh gốc, không phải bản trong thay đổi đang xét.
// Playwright nạp tệp này theo kiểu của repo (ESM hay CommonJS), nên ở đây không dùng import.meta,
// và phần trợ giúp là .cjs, thứ kiểu nào cũng nạp thẳng được.
import { createRequire } from 'node:module';
import own from './helper.cjs';

const given = process.env.HARNESS_EVIDENCE_HELPER;
export const { evidence } = given ? createRequire(given)(given) : own;

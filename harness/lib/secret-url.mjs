// Mật khẩu viết thẳng trong địa chỉ kết nối, thứ gitleaks không nhận ra. Chỉ trả tệp và dòng, không trả giá trị.
import { bothSides, minus } from './added.mjs';

const ADDRESS = /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@"'`<>]*:([^\s/@"'`]+)@(\[[^\]\s]*\]|[^\s/:?#"'`)]+)/gi;
// Chỗ để điền sau: biến, dấu ngoặc nhọn, dấu sao, hay chữ ai cũng dùng làm mẫu.
const BLANK = /[$<>*{}%]|^(?:pass(?:word)?|pwd|secret|user|postgres|root|admin|test|changeme|x+|mat-?khau)$/i;
// Tên không có dấu chấm là máy này hoặc tên dịch vụ trong Docker. Ba đuôi cuối không bao giờ là máy thật.
const isLocal = (host) => !host.includes('.') || /^127\.|^0\.0\.0\.0$|^\[|\.(?:localhost|invalid|test)$/i.test(host);

const parse = (text) => text.split(/\r?\n/).flatMap((line, n) => [...line.matchAll(ADDRESS)]
  .filter(([, password, host]) => !BLANK.test(password) && !isLocal(host))
  .map(([key]) => ({ key, line: n + 1 })));

/** Các chỗ mới so với mốc: [{ file, line }]. Địa chỉ y hệt dời từ tệp khác sang thì không tính. */
export function newSecretUrls(ctx) {
  const sides = bothSides(ctx, () => true, parse);
  let gone = sides.flatMap((s) => minus(s.before(), s.after()));
  return sides.flatMap((s) => {
    const fresh = minus(s.after(), s.before());
    const left = minus(fresh, gone);
    gone = minus(gone, fresh);
    return left.map(({ line }) => ({ file: s.path, line }));
  });
}

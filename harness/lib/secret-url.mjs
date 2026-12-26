// Mật khẩu viết thẳng trong địa chỉ kết nối, thứ gitleaks không nhận ra. Chỉ trả tệp và dòng, không trả giá trị.
import { bothSides, minus } from './added.mjs';

const ADDRESS = /\b[a-z][a-z0-9+.-]{0,40}:\/\/[^\s:/@"'`<>]*:([^\s/@"'`]+)@(\[[^\]\s]*\]|[^\s/:?#"'`)]+)/gi;
// Chỗ để điền sau: ${…}, $(…), {…}, <…>, dãy dấu sao, cả mật khẩu là một biến ($TEN, %TEN%, %s), hay chữ ai cũng dùng làm mẫu.
// Có mặt "$", "%", "*" thôi thì chưa phải: "@" và "/" trong mật khẩu thật bắt buộc viết thành %40, %2F.
/**
 * Tên biến viết HOA: dev-$DB_PASS, $$DB_PASS, __DB_PASS__, !DB_PASS!. Dấu "$" dính liền sau chữ hay số thì tên phải có "_",
 * và chữ đầu của __…__, !…! không có số, vì người ta hay đặt mật khẩu kiểu Kho$HANG9, !WELCOME2026!.
 */
const VARIABLE = /(?<![A-Za-z0-9])\$[A-Z][A-Z0-9_]{2,}(?!\w)|\$(?=[A-Z0-9]+_)[A-Z][A-Z0-9_]+(?!\w)|^(__|!)[A-Z]+(?:_[A-Z0-9]+)*\1$/;
const BLANK = /[<>]|\$[({]|^\{[^{}]*\}$|#\{[^{}]*\}|\{\{[^{}]+\}\}|\{[a-z_][\w.]*\}|\*{3}|^\*+$|^\(?\.[*+]\??\)?$|^(?:\$(?:(?:env|script|global|using|local|private):)?\w+(?:->\w+|::\w+|\[\w*\])*)+$|^%{1,2}[a-z_]\w*%{1,2}$|^%(?:\(\w+\)|\d+\$)?[sdvqr]$|^%\d$|^\[[a-z_-]{0,40}(?:pass|pwd|secret|redacted|your|mat[-_]?khau)[a-z_-]{0,40}\]$|^your[-_]?pass(?:word)?$|^(?:pass(?:word)?|pwd|secret|user|postgres|root|admin|test|changeme|x+|mat-?khau)$/i;
// Tên không có dấu chấm là máy này hoặc tên dịch vụ trong Docker. Ba đuôi cuối không bao giờ là máy thật.
const isLocal = (host) => !host.includes('.') || /^127\.|^0\.0\.0\.0$|^\[|\.(?:localhost|invalid|test)$/i.test(host);

export const secretAddresses = (text) => text.split(/\r?\n/).flatMap((line, n) => [...line.matchAll(ADDRESS)]
  .filter(([, password, host]) => !BLANK.test(password) && !VARIABLE.test(password) &&!isLocal(host))
  .map(([key]) => ({ key, line: n + 1 })));

/** Các chỗ mới so với mốc: [{ file, line }]. Địa chỉ y hệt dời từ tệp khác sang thì không tính. */
export function newSecretUrls(ctx) {
  const sides = bothSides(ctx, () => true, secretAddresses);
  let gone = sides.flatMap((s) => minus(s.before(), s.after()));
  return sides.flatMap((s) => {
    const fresh = minus(s.after(), s.before());
    const left = minus(fresh, gone);
    gone = minus(gone, fresh);
    return left.map(({ line }) => ({ file: s.path, line }));
  });
}

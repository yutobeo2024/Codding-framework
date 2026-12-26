// Mật khẩu viết thẳng trong địa chỉ kết nối, thứ gitleaks không nhận ra. Chỉ trả tệp và dòng, không trả giá trị.
import { bothSides, minus } from './added.mjs';

const ADDRESS = /\b[a-z][a-z0-9+.-]{0,40}:\/\/[^\s:/@"'`<>]*:([^\s/@"'`]+)@(\[[^\]\s]*\]|[^\s/:?#"'`)]+)/gi;
// Chỗ để điền sau thì không phải mật khẩu. Mỗi kiểu phải đúng dạng của nó; có mặt "$", "%", "*", ngoặc thôi thì chưa đủ,
// vì mật khẩu thật cũng có, và "@", "/" trong mật khẩu thật bắt buộc viết thành %40, %2F.
const BLANKS = [
  /[<>]|\$[({]|\*{3}|^\*+$/, // <…>, ${…}, $(…), dãy dấu sao
  /^(?:\{[^{}]*\})+$|#\{[^{}]*\}|\{\{[^{}]+\}\}|\{\$?[a-z_][\w.]*(?:![rsa]|\[\w+\])?\}|^[a-z]+[-_.]\{\d?\}$/i, // {ten}, #{ten}, {{ten}}, dev-{0}
  /^\^?\(?(?:\?:)?\.(?:[*+]\??|\{\d+,\d*\})\)?\$?$/, // .*, (.+?), ^.*$
  /^(?:\$(?:(?:env|script|global|using|local|private):)?\w+(?:->\w+|::\w+|\[\w*\])*)+$/i, // $ten, $env:TEN, $dong->pass
  // $TEN viết hoa: dev-$DB_PASS, $$DB_PASS. Dính liền sau chữ hay số thì tên phải có "_", vì có mật khẩu kiểu Kho$HANG9.
  /(?<![A-Za-z0-9])\$[A-Z][A-Z0-9_]{2,}(?!\w)|\$(?=[A-Z0-9]+_)[A-Z][A-Z0-9_]{2,}(?!\w)/,
  /^%{1,2}[a-z_]\w*%{1,2}$|^%(?:\(\w+\)|\d+\$)?[sdvqr]$|^%\d$/i, // %TEN%, %s, %1
  // __TEN__, !TEN!, [TEN]: tên biến viết hoa, hoặc có chữ hay dùng làm mẫu. !Welcome2026! và !WELCOME2026! là mật khẩu.
  /^(?=__\w+__$|!\w+!$|\[\w+\]$)(?:__|!|\[)(?:[A-Z]+|[A-Z][A-Z0-9]*(?:_[A-Z][A-Z0-9]*)+)(?:__|!|\])$/,
  /^(?=__\w+__$|!\w+!$|\[[\w-]+\]$)(?:__|!|\[)[a-z_-]{0,40}(?:pass|pwd|pw|secret|token|khau|your|redacted|filtered|hidden|masked|removed|change|replace|placeholder|xxx)[a-z_-]{0,40}\d?(?:__|!|\])$/i,
  /^(?:your[-_]?pass(?:word)?|pass(?:word)?|pwd|secret|user|postgres|root|admin|test|changeme|x+|mat-?khau)$/i,
];
// Tên không có dấu chấm là máy này hoặc tên dịch vụ trong Docker. Ba đuôi cuối không bao giờ là máy thật.
const isLocal = (host) => !host.includes('.') || /^127\.|^0\.0\.0\.0$|^\[|\.(?:localhost|invalid|test)$/i.test(host);

export const secretAddresses = (text) => text.split(/\r?\n/).flatMap((line, n) => [...line.matchAll(ADDRESS)]
  .filter(([, password, host]) => !BLANKS.some((blank) => blank.test(password)) && !isLocal(host))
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

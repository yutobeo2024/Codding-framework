// Mẫu đường dẫn dùng trong harness.json. Hỗ trợ *, **, ?, {a,b}. Đường dẫn dùng "/".
// Mẫu không có "/" khớp theo tên tệp ở mọi thư mục, ví dụ "*.pg.test.ts".
const cache = new Map();

function toRegExp(pattern) {
  let re = '';
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === '*') {
      if (pattern[i + 1] !== '*') { re += '[^/]*'; continue; }
      i++;
      if (pattern[i + 1] === '/') { i++; re += '(?:.*/)?'; } else re += '.*';
    } else if (c === '?') re += '[^/]';
    else if (c === '{') re += '(?:';
    else if (c === '}') re += ')';
    else if (c === ',') re += '|';
    else re += c.replace(/[.+^$()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`, 's');
}

export function matchGlob(path, pattern) {
  const key = pattern.includes('/') ? pattern : `**/${pattern}`;
  if (!cache.has(key)) cache.set(key, toRegExp(key));
  return cache.get(key).test(path);
}

export function matchAny(path, patterns) {
  return patterns.some((p) => matchGlob(path, p));
}

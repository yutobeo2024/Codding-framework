// Đề xuất chỗ nào là mức Nặng, chỉ dựa vào tên thư mục, tên tệp và tên bảng. Người quyết, máy không tự khai.
import { EVIDENCE_DIR } from '../core/lib/config.mjs';
import { matchGlob } from '../core/lib/glob.mjs';

const GROUPS = [
  {
    id: 'money', label: 'Tiền (giá, đơn hàng, hóa đơn, thu chi, lương)',
    words: 'payment billing bill invoice receipt price pricing checkout refund order wallet fee tax discount coupon voucher salary payroll revenue transaction subscription deposit debt expense '
      + 'thanh-toan hoa-don phieu-thu phieu-chi hoc-phi vien-phi doanh-thu cong-no so-tien hoan-tien don-hang bang-gia gia-ban khuyen-mai tien-luong bang-luong',
  },
  {
    id: 'access', label: 'Đăng nhập và quyền',
    words: 'auth authentication authorization oauth sso login logout signin signup sign-in sign-up session password credential permission role acl rbac account '
      + 'dang-nhap dang-ky mat-khau tai-khoan phan-quyen quyen vai-tro',
  },
  {
    id: 'people', label: 'Dữ liệu khách và người dùng',
    words: 'customer user member patient contact profile person personal employee student guest address '
      + 'khach khach-hang benh-nhan benh-an ho-so nguoi-dung thanh-vien hoc-sinh nhan-vien so-dien-thoai',
  },
].map((g) => ({ ...g, words: g.words.split(' ') }));

const CODE = /\.([cm]?[jt]sx?|vue|svelte|py|go|rs|java|kt|cs|php|rb)$/;
const NOT_APP = /\.(test|spec|stories)\.|\.config\.[cm]?[jt]s$|\.d\.[cm]?ts$|(^|\/)(node_modules|harness)\/|^\./;
const UI = /\.([jt]sx|vue|svelte)$|(^|\/)(ui|components|views|styles|assets)\//;
const TABLE_IN_CODE = /\b(?:pg|mysql|sqlite)Table\(\s*['"`]([^'"`]+)/g;
const TABLE_IN_SQL = /\bcreate\s+table\s+(?:if\s+not\s+exists\s+)?(?:["`]?\w+["`]?\.)?["`]?([\p{L}\p{N}_-]+)/giu;
const TABLE_IN_PRISMA = /^model\s+(\w+)/gm;
const TABLE_USED = /\b(?:from|into|update|join)\s+(?:["`]?\w+["`]?\.)?["`]?([\p{L}\p{N}_]+)/giu;

const singular = (w) => w.replace(/ies$/, 'y').replace(/(x|ch|sh|ss)es$/, '$1').replace(/([^s])s$/, '$1');

/** "phanQuyen", "phân-quyền", "Phan_Quyens" đều thành "-phan-quyen-". */
const wordsOf = (name) => `-${name.replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1-$2').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replaceAll('đ', 'd')
  .split(/[^a-z0-9]+/).filter(Boolean).map(singular).join('-')}-`;
const hits = (name, { words }) => { const own = wordsOf(name); return words.some((w) => own.includes(`-${w}-`)); };
const all = (text, re) => [...(text ?? '').matchAll(re)].map((m) => m[1]);
const byName = (list) => [...new Set(list)].sort();

/** Phủ thư mục bằng ít mẫu nhất mà không dính tệp giao diện: sửa chữ trên nút bấm không phải việc Nặng. */
function cover(dir, files, isUi) {
  const under = files.filter((f) => f.startsWith(`${dir}/`));
  if (!under.some(isUi)) return [`${dir}/**`];
  const next = new Set(under.filter((f) => !isUi(f)).map((f) => f.slice(0, `${f}/`.indexOf('/', dir.length + 1))));
  return [...next].flatMap((p) => (files.includes(p) ? [p] : cover(p, files, isUi)));
}

/** Bỏ mẫu đã nằm trong một mẫu rộng hơn. */
const widest = (paths) => byName(paths).filter((p, _, list) => !list.some((q) => q !== p && q.endsWith('/**') && p.startsWith(q.slice(0, -2))));

/**
 * read(p): nội dung tệp hoặc null. Trả { groups: [{ id, label, paths, tables }], paths }: chỉ những nhóm có gì đó,
 * và mọi mẫu gộp lại để dán vào heavy.paths.
 */
export function suggestHeavy({ files, browserRoots, read }) {
  const isUi = (f) => UI.test(f) || browserRoots.some((d) => f.startsWith(`${d}/`));
  const app = files.filter((f) => CODE.test(f) && !NOT_APP.test(f) && !f.startsWith(`${EVIDENCE_DIR}/`));
  const code = app.filter((f) => !isUi(f)).map((file) => {
    const text = read(file);
    return { file, declares: all(text, TABLE_IN_CODE), uses: all(text, TABLE_USED) };
  });
  const elsewhere = files.flatMap((f) => (f.endsWith('.sql') ? all(read(f), TABLE_IN_SQL) : f.endsWith('.prisma') ? all(read(f), TABLE_IN_PRISMA) : []));

  const groups = GROUPS.map((group) => {
    const tables = byName([...elsewhere, ...code.flatMap((c) => c.declares)]).filter((t) => hits(t, group));
    const paths = code.flatMap(({ file, declares, uses }) => {
      const parts = file.split('/');
      const at = parts.findIndex((p, i) => hits(i === parts.length - 1 ? p.replace(/\.[^.]+$/, '') : p, group));
      if (at >= 0 && at < parts.length - 1) return cover(parts.slice(0, at + 1).join('/'), app, isUi);
      return at >= 0 || [...declares, ...uses].some((t) => tables.includes(t)) ? [file] : [];
    });
    // Tên có { } hay dấu phẩy là ký hiệu của mẫu, không khớp chính nó; đề xuất mẫu chết thì check sẽ đỏ.
    return { id: group.id, label: group.label, tables, paths: widest(paths).filter((p) => app.some((f) => matchGlob(f, p))) };
  }).filter((g) => g.paths.length || g.tables.length);
  return { groups, paths: widest(groups.flatMap((g) => g.paths)) };
}

// Đọc bảng "ai thấy gì" mà chủ dự án duyệt, và so hai bản của nó. Ngữ pháp: docs/v1-contract.md, mục "Mức Nặng".
export const GUEST = 'Chưa đăng nhập';
export const OWNER = 'Chủ của dữ liệu';
export const OTHER = 'Người dùng khác';
const REQUIRED_ROLES = [GUEST, OWNER, OTHER];

export const DENIED = 'không';
export const OWN = 'chỉ của mình';
export const ALLOWED = 'được';
export const ALLOWED_ALL = 'được, gồm dữ liệu của người khác';
/** Xếp từ hẹp tới rộng: lên bậc là nới quyền. */
const VALUES = [DENIED, OWN, ALLOWED, ALLOWED_ALL];

const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'ALL'];
const ROUTE = new RegExp(`^(${METHODS.join('|')}) (/\\S*)$`);
const FIX = 'Sửa bảng theo mẫu: | Việc | Đường | Chưa đăng nhập | Chủ của dữ liệu | Người dùng khác |.';

const tidy = (s) => s.normalize('NFC').replace(/\s+/g, ' ').trim();
export const cellsOf = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(tidy);
export const isRule = (line) => /^\s*\|?[\s:|-]+$/.test(line) && line.includes('-');

/** Các khối dòng liền nhau bắt đầu bằng "|", bỏ qua khối code. */
export function tableBlocks(text) {
  const blocks = [];
  let current = null;
  let fence = null;
  text.replace(/^\uFEFF/, '').split(/\r?\n/).forEach((raw, i) => {
    const mark = /^\s*(```|~~~)/.exec(raw)?.[1];
    if (mark && (!fence || fence === mark)) fence = fence ? null : mark;
    if (fence || mark || !raw.trim().startsWith('|')) { current = null; return; }
    if (!current) blocks.push(current = []);
    current.push({ line: i + 1, raw });
  });
  return blocks;
}

const isHeader = ([a, b]) => a?.toLowerCase() === 'việc' && b?.toLowerCase() === 'đường';

/** Trả { roles, rows: [{ line, what, method, path, route, cells: { vai: giá trị } }], errors: [{ line, message, fix }] }. */
export function parseTable(text) {
  const errors = [];
  const error = (line, message, fix = FIX) => errors.push({ line, message, fix });
  const tables = tableBlocks(text).filter((b) => isHeader(cellsOf(b[0].raw)));
  if (tables.length !== 1) {
    error(tables[1]?.[0].line, tables.length ? 'có hai bảng quyền, máy không biết bảng nào có hiệu lực' : 'không thấy bảng quyền: cần một bảng có hai cột đầu là Việc và Đường');
    return { roles: [], rows: [], errors };
  }
  const [head, ...body] = tables[0];
  const roles = cellsOf(head.raw).slice(2);
  for (const r of REQUIRED_ROLES.filter((x) => !roles.includes(x))) error(head.line, `thiếu cột "${r}"`);
  if (new Set(roles).size !== roles.length || roles.includes('')) error(head.line, 'tên cột vai bị trùng hoặc để trống');
  if (!body.length || !isRule(body[0].raw)) error(head.line, 'ngay dưới dòng tiêu đề phải là dòng gạch |---|');

  const rows = [];
  for (const { line, raw } of body.filter((b) => !isRule(b.raw))) {
    const [what, rawRoute = '', ...values] = cellsOf(raw);
    const route = rawRoute.replace(/^`(.*)`$/, '$1');
    const [, method, path] = ROUTE.exec(route) ?? [];
    if (!what) error(line, 'thiếu tên việc');
    if (!method) { error(line, `đường "${route}" sai dạng`, 'Viết như app khai, ví dụ GET /api/loans/:id.'); continue; }
    if (rows.some((r) => r.route === route)) error(line, `đường ${route} có hai dòng`, 'Gộp thành một dòng.');
    if (values.length !== roles.length) { error(line, `có ${values.length} ô, cần ${roles.length}`); continue; }
    const cells = {};
    roles.forEach((role, i) => {
      const value = values[i].toLowerCase();
      if (VALUES.includes(value)) cells[role] = value;
      else error(line, `ô "${role}" ghi "${values[i]}"`, `Chỉ dùng một trong: ${VALUES.map((v) => `"${v}"`).join(', ')}.`);
    });
    rows.push({ line, what, method, path, route, cells });
  }
  if (!rows.length && !errors.length) error(head.line, 'bảng chưa có dòng nào');
  return { roles, rows, errors };
}

/** Người làm đối chứng của một dòng: chủ dữ liệu nếu họ được phép, không thì vai được phép đầu tiên, không có thì null. */
export function controlOf(row, roles) {
  return [OWNER, ...roles].find((r) => row.cells[r] && row.cells[r] !== DENIED) ?? null;
}

/** Các chỗ khác nhau giữa hai bảng đã đọc, nới quyền đứng đầu: [{ line, wider, message }]. */
export function compareTables(before, after) {
  const out = [];
  const add = (line, wider, message) => out.push({ line, wider, message });
  const show = (row) => `${row.what} (${row.route})`;
  const opens = (row) => Object.values(row.cells).some((v) => v !== DENIED);
  for (const row of after.rows) {
    const old = before.rows.find((r) => r.route === row.route);
    if (!old) {
      add(row.line, opens(row), `đường mới: ${show(row)}: ${Object.entries(row.cells).map(([r, v]) => `${r} ${v}`).join('; ')}`);
      continue;
    }
    if (old.what !== row.what) add(row.line, false, `${row.route}: đổi tên việc từ "${old.what}" thành "${row.what}"`);
    for (const role of new Set([...Object.keys(old.cells), ...Object.keys(row.cells)])) {
      const [a, b] = [old.cells[role], row.cells[role]];
      if (a === b) continue;
      const wider = VALUES.indexOf(b) > Math.max(VALUES.indexOf(a), 0);
      add(row.line, wider, `${wider ? 'NỚI QUYỀN' : 'đổi quyền'}: ${show(row)}, ${role}: từ "${a ?? 'chưa có cột'}" thành "${b ?? 'bỏ cột'}"`);
    }
  }
  for (const row of before.rows) if (!after.rows.some((r) => r.route === row.route)) add(undefined, false, `bỏ đường: ${show(row)}`);
  return out.sort((a, b) => Number(b.wider) - Number(a.wider));
}

// Bộ ghi của phép kiểm quyền: gọi từng đường của app bằng từng vai rồi ghi lại lời đáp thô. Không kết luận gì ở đây.
// check chạy nó bằng lệnh repo khai (permissions.command), ở gốc repo. Trên CI nó là bản của nhánh gốc.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

import { controlOf, DENIED, OWNER, parseTable } from '../lib/permission-table.mjs';

const { HARNESS_PERMISSIONS_RUN: run, HARNESS_PERMISSIONS_OUT: out, HARNESS_PERMISSIONS_SETUP: setupFile, HARNESS_PERMISSIONS_TABLE: tableFile } = process.env;
const reason = (e) => (e instanceof Error ? e.message : String(e));

/** Điền tham số vào đường: ":id", ":id?", ":id{[0-9]+}" và "*". */
function fillPath(route, params = {}) {
  return route.replace(/:(\w+)(?:\{[^}]*\})?\??|\*/g, (whole, name = '*') => {
    if (params[name] === undefined) throw new Error(`requests thiếu params.${name} cho đường ${route}`);
    return encodeURIComponent(params[name]);
  });
}

async function send(world, role, method, path, body) {
  const call = world.as?.[role];
  if (typeof call !== 'function') throw new Error(`tệp dựng dữ liệu không có cách gọi cho vai "${role}"`);
  const reply = await call(method, path, body);
  if (!Number.isInteger(reply?.status)) throw new Error('hàm gọi phải trả { status, body }');
  return { status: reply.status, text: typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body) ?? '' };
}

/** Một ô: dựng dữ liệu mới, đọc lại, gọi, đọc lại. Không dùng chung dữ liệu với ô nào khác. */
async function measure(setup, row, role, viewer) {
  const base = { route: row.route, role, method: row.method, reply: null, before: [], after: [], owner: null, marks: {}, shared: [], error: null };
  let world;
  try {
    world = await setup.open();
    const build = setup.requests?.[row.route];
    if (typeof build !== 'function') throw new Error(`chưa khai requests['${row.route}'] trong tệp dựng dữ liệu`);
    // Cố ý không cho biết đang gọi bằng vai nào: biết thì có thể đưa lời gọi sai cho riêng vai bị cấm.
    const request = await build(world.data);
    const method = row.method === 'ALL' ? request.method ?? 'GET' : row.method;
    const query = request.query ? `?${new URLSearchParams(request.query)}` : '';
    const path = `${fillPath(row.path, request.params)}${query}`;
    const readBack = async (by) => {
      const replies = [];
      for (const p of request.readBack ?? []) replies.push(await send(world, by, 'GET', p));
      return replies;
    };
    // Người khác đọc lại chỉ thấy dữ liệu của chính họ, nên phải hỏi thêm chủ xem dữ liệu của chủ có đổi không.
    const asOwner = role !== OWNER && row.cells[role] !== DENIED && !['GET', 'HEAD'].includes(method);
    const ownerBefore = asOwner ? await readBack(OWNER) : null;
    const before = await readBack(viewer);
    const reply = await send(world, role, method, path, request.body);
    const after = await readBack(viewer);
    const owner = asOwner ? { before: ownerBefore, after: await readBack(OWNER) } : null;
    return { ...base, method, reply, before, after, owner, marks: world.marks ?? {}, shared: request.shared ?? [] };
  } catch (e) {
    return { ...base, error: reason(e) };
  } finally {
    try { await world?.close?.(); } catch { /* dữ liệu giả đã bỏ đi, đóng hỏng không đổi kết quả */ }
  }
}

async function main() {
  const { roles, rows } = parseTable(fs.readFileSync(tableFile, 'utf8'));
  const setup = (await import(pathToFileURL(setupFile).href)).default;
  if (typeof setup?.open !== 'function') throw new Error('tệp dựng dữ liệu phải export default { middleware, open, requests }');
  const world = await setup.open();
  const routes = (world.routes ?? []).map(({ method, path }) => ({ method, path }));
  await world.close?.();
  const calls = [];
  for (const row of rows) {
    const control = controlOf(row, roles);
    for (const role of roles) calls.push(await measure(setup, row, role, row.cells[role] === DENIED ? control ?? role : role));
  }
  return { routes, middleware: setup.middleware ?? [], calls, errors: [] };
}

let result;
try { result = await main(); } catch (e) { result = { routes: [], middleware: [], calls: [], errors: [reason(e)] }; }
fs.writeFileSync(out, JSON.stringify({ version: 1, run, ...result }));
process.exit(0); // app có thể để lại kết nối mở

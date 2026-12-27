// Phần chấm của sao lưu, không cần Docker: khai báo, tệp máy, ghép cặp, soát giờ, chọn bản giữ, tệp trạng thái, báo động.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { parseConfig } from '../core/lib/config.mjs';
import { acceptLine, parseAccepted, readMachine } from '../core/lib/release-config.mjs';
import { alarms, beforeDrops, pairUp, planPrune, reminders, shrinkage, statusOf } from '../core/lib/release-judge.mjs';
import { watch } from '../core/lib/release-watch.mjs';
import { CONFIG, tmpDir, write } from './helpers.mjs';

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const NOW = Date.parse('2026-12-27T12:00:00Z');
const KEEP = { daily: 7, weekly: 4, monthly: 6 };
const LIMITS = { maxAgeHours: 26, drillDays: 35, maxDownHours: 4, keep: KEEP };
const id = (name) => Buffer.from(name).toString('hex').padEnd(64, '0');

/** Kho giả: mỗi lời gọi thêm một bản, có giờ ghi và giờ tới. */
function store() {
  const snapshots = [];
  const arrivals = new Map();
  const add = (name, tags, time, { arrived = time, host = 'cua-hang', tookMs = 1000 } = {}) => {
    const iso = new Date(time).toISOString();
    snapshots.push({ id: id(name), time: iso, hostname: host, tags, summary: { backup_start: iso, backup_end: new Date(time + tookMs).toISOString() } });
    arrivals.set(id(name), arrived);
  };
  const pair = (name, time, more) => {
    add(name, ['du-lieu'], time, more);
    add(`p-${name}`, ['phieu', `cua-${id(name)}`], time + 1000, more?.arrived ? { ...more, arrived: more.arrived + 1000 } : more);
  };
  const plan = (now = NOW) => planPrune({ snapshots, arrivals, keep: KEEP, project: 'cua-hang', now });
  return { snapshots, arrivals, add, pair, plan };
}
const names = (ids) => ids.map((i) => Buffer.from(i, 'hex').toString().replace(/\0+$/, '')).sort();

test('khai release: để trống thì như cũ, "backup": {} nhận đủ số mặc định, gõ sai thì đỏ', () => {
  const parse = (release) => parseConfig(JSON.stringify({ ...CONFIG, release }));
  assert.equal(parseConfig(JSON.stringify(CONFIG)).config.release, null);
  assert.equal(parse(null).config.release, null);
  assert.deepEqual(parse({ backup: {} }).config.release, { files: [], backup: LIMITS });
  assert.deepEqual(parse({ backup: { keep: { daily: 3 } } }).config.release.backup.keep, { daily: 3, weekly: 4, monthly: 6 });
  assert.equal(parse({ files: ['a'] }).config.release.backup, null);
  for (const [bad, at] of [[{ bakcup: {} }, /release\.bakcup: trường lạ/], [{ backup: { maxAgeHours: 0 } }, /release\.backup\.maxAgeHours/], [{ backup: { keep: { daily: 0 } } }, /keep\.daily/],
    [{ files: ['../ngoai'] }, /release\.files/], [{ files: ['a', 'a'] }, /release\.files/],[[], /release: phải là/]]) assert.match(parse(bad).errors.join('\n'), at);
});

test('tệp máy: chỉ nhận đường dẫn, đòi đúng trường của từng việc, không in nội dung tệp bí mật', () => {
  const dir = tmpDir('may');
  const secret = ['mat', 'khau', 'gia'].join('-');
  write(dir, { db: `postgres://a:${secret}@127.0.0.1/app\n`, kho: `rest:http://a:${secret}@127.0.0.1:8000/\n`, khoa: secret });
  for (const f of ['db', 'kho', 'khoa']) fs.chmodSync(path.join(dir, f), 0o600);
  const read = (task, value) => { write(dir, { 'may.json': value }); return readMachine(path.join(dir, 'may.json'), task, dir); };
  const full = { project: 'cua-hang', databaseUrlFile: 'db', repositoryUrlFile: 'kho', passwordFile: 'khoa' };

  const ok = read('backup', full);
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.machine.passwordFile, path.join(dir, 'khoa'));
  assert.equal(ok.machine.filesRoot, dir);
  assert.deepEqual(read('watch', { project: 'cua-hang', status: 'tt.json' }).errors, []);
  assert.equal(read('watch', { project: 'cua-hang', status: 'https://kho.invalid/tt.json' }).machine.status, 'https://kho.invalid/tt.json');

  const cases = [
    ['backup', { ...full, databaseUrlFile: undefined }, /databaseUrlFile: thiếu/],
    ['backup', { ...full, repositoryUrlFile: undefined, repositoryPath: 'kho' }, /repositoryUrlFile: thiếu/],
    ['prune', { ...full, status: 'tt.json' }, /repositoryPath: thiếu/],
    ['restore-drill', { project: 'cua-hang', passwordFile: 'khoa' }, /repositoryUrlFile hoặc repositoryPath/],
    ['backup', { ...full, project: 'Cửa hàng' }, /project/],
    ['backup', { ...full, passwordFile: 'khong-co' }, /passwordFile: không có tệp/],
    ['backup', { ...full, password: secret }, /password: trường lạ/],
    ['backup', { ...full, postgresImage: 'pgvector/pgvector:pg17' }, /postgresImage.*@sha256/],
    ['watch', { project: 'cua-hang', status: `https://a:${secret}@kho.invalid/tt.json` }, /status/],
  ];
  for (const [task, value, want] of cases) {
    const { errors } = read(task, value);
    assert.match(errors.join('\n'), want);
    assert.ok(!errors.join('\n').includes(secret), 'không được in bí mật');
  }
  assert.match(readMachine(path.join(dir, 'chua-co.json'), 'watch', dir).errors[0], /không có tệp/);
  if (process.platform !== 'win32') {
    fs.chmodSync(path.join(dir, 'khoa'), 0o644);
    assert.match(read('backup', full).errors.join('\n'), /passwordFile: .*chmod 600/);
  }
});

test('hợp lệ là có phiếu riêng; bản không phiếu, phiếu không bản, bản của dự án khác thì không tính', () => {
  const k = store();
  k.pair('tot', NOW - DAY);
  k.add('khong-phieu', ['du-lieu'], NOW - HOUR);
  k.add('phieu-mo-coi', ['phieu', `cua-${id('da-mat')}`], NOW - HOUR);
  k.pair('nha-khac', NOW - HOUR, { host: 'du-an-khac' });
  k.add('la', [], NOW - HOUR);
  const { valid, invalid } = pairUp(k.snapshots, 'cua-hang', k.arrivals);
  assert.deepEqual(names(valid.map((p) => p.data.id)), ['tot']);
  assert.deepEqual(names(invalid.map((s) => s.id)), ['khong-phieu', 'la', 'phieu-mo-coi']);
});

test('phiếu gửi thêm sau cho bản cũ: không làm bản cũ thành mới, cũng không làm nó hỏng', () => {
  const k = store();
  k.pair('cu', NOW - 5 * DAY);
  k.add('phieu-them', ['phieu', `cua-${id('cu')}`], NOW - HOUR);
  const { valid } = pairUp(k.snapshots, 'cua-hang', k.arrivals);
  assert.deepEqual(names([valid[0].ticket.id]), ['p-cu']);
  assert.equal(valid[0].arrived, NOW - 5 * DAY + 1000);
});

test('★ bản rác ghi giờ quá khứ: ngừng dọn, không bỏ bản nào', () => {
  const k = store();
  for (let d = 1; d <= 20; d++) k.pair(`tot-${d}`, NOW - d * DAY);
  assert.ok(k.plan().forget.length > 0, 'bình thường thì có bản để dọn');
  k.pair('rac', NOW - 3 * DAY + 10 * HOUR, { arrived: NOW - HOUR });
  const plan = k.plan();
  assert.match(plan.stopped, /lệch.*rac|lệch/);
  assert.deepEqual(plan.forget, []);
});

test('giờ tương lai, bản không rõ giờ tới, phiếu khai thời gian gửi dài: đều ngừng; bản dữ liệu gửi lâu thật thì không', () => {
  const future = store();
  future.pair('mai', NOW + 5 * HOUR, { arrived: NOW });
  assert.match(future.plan().stopped, /lệch/);
  const unknown = store();
  unknown.pair('a', NOW - HOUR);
  unknown.arrivals.delete(id('a'));
  assert.match(unknown.plan().stopped, /không rõ giờ/);
  const forged = store();
  forged.add('d', ['du-lieu'], NOW - HOUR);
  forged.add('p', ['phieu', `cua-${id('d')}`], NOW - 9 * HOUR, { arrived: NOW, tookMs: 9 * HOUR });
  assert.match(forged.plan().stopped, /lệch/);
  const slow = store();
  slow.add('d', ['du-lieu'], NOW - 9 * HOUR, { arrived: NOW - HOUR, tookMs: 8 * HOUR });
  slow.add('p', ['phieu', `cua-${id('d')}`], NOW - HOUR);
  assert.equal(slow.plan().stopped, null);
});

test('dọn theo ngày, tuần, tháng: bỏ cả cặp, giữ bản mới nhất mỗi mốc, không bao giờ bỏ hết', () => {
  const k = store();
  for (let d = 0; d < 60; d++) { k.pair(`s${d}`, NOW - d * DAY - 2 * HOUR); k.pair(`c${d}`, NOW - d * DAY - HOUR); }
  const { forget, stopped } = k.plan();
  assert.equal(stopped, null);
  const left = names(k.snapshots.map((s) => s.id).filter((i) => !forget.includes(i)));
  const kept = left.filter((n) => !n.startsWith('p-'));
  assert.deepEqual(left.filter((n) => n.startsWith('p-')), kept.map((n) => `p-${n}`), 'giữ hoặc bỏ cả cặp');
  assert.ok(kept.every((n) => n.startsWith('c')), 'mỗi ngày giữ bản mới hơn');
  for (let d = 0; d < 7; d++) assert.ok(kept.includes(`c${d}`));
  // 27/12/2026 là chủ nhật: bốn tuần gần nhất kết thúc ở 27, 20, 13, 6 tháng 12; ba tháng là 12, 11, 10 (bản cũ nhất 29/10).
  assert.deepEqual(kept.filter((n) => Number(n.slice(1)) >= 7).sort(), ['c14', 'c21', 'c27', 'c57', 'c7'].sort());
  const old = store();
  old.pair('duy-nhat', NOW - 400 * DAY);
  assert.deepEqual(old.plan().forget, []);
});

test('bản hỏng và kết quả thử cũ chỉ bỏ sau 7 ngày; kết quả đạt mới nhất và kết quả mới nhất luôn giữ', () => {
  const k = store();
  k.pair('tot', NOW - DAY);
  k.add('hong-moi', ['du-lieu'], NOW - 2 * DAY);
  k.add('hong-cu', ['du-lieu'], NOW - 9 * DAY);
  k.add('thu-1', ['khoi-phuc-thu', 'dat'], NOW - 40 * DAY);
  k.add('thu-2', ['khoi-phuc-thu', 'dat'], NOW - 20 * DAY);
  k.add('thu-3', ['khoi-phuc-thu', 'khong-dat'], NOW - 10 * DAY);
  k.pair('khac', NOW - 90 * DAY, { host: 'du-an-khac' });
  assert.deepEqual(names(k.plan().forget), ['hong-cu', 'thu-1']);
});

test('tệp trạng thái chỉ có giờ, số đếm, tên bảng; giờ là giờ tới kho', () => {
  const k = store();
  k.pair('tot', NOW - DAY, { arrived: NOW - DAY + 60000 });
  k.add('hong', ['du-lieu'], NOW - HOUR);
  k.add('thu-1', ['khoi-phuc-thu', 'dat'], NOW - 5 * DAY - 60000, { arrived: NOW - 5 * DAY });
  k.pair('tot-cu', NOW - 40 * DAY);
  k.add('hong-cu', ['du-lieu'], NOW - 6 * DAY);
  const [lost, dipped] = [[{ name: 'public.khach', was: 100, now: 1 }], [{ name: 'public.phien', was: 9, now: 0 }]];
  const status = statusOf({ plan: k.plan(), project: 'cua-hang', now: NOW, lost, dipped, disk: { repository: 40, server: 51 } });
  assert.deepEqual(status, {
    version: 1, project: 'cua-hang', at: '2026-12-27T12:00:00.000Z',
    valid: { count: 2, newestAt: '2026-12-26T12:01:01.000Z' }, invalid: 2, invalidRecent: 2, unreadable: 0, pruneStopped: null, shrunk: lost, dipped,
    disk: { repository: 40, server: 51 }, drill: { passedAt: '2026-12-22T12:00:00.000Z', lastFailed: false },
  });
});

/** Một bản trong kho: tới cách đây bấy nhiêu ngày, có bấy nhiêu dòng ở từng bảng và bấy nhiêu tệp ở từng thư mục. */
const copy = (daysAgo, tables, dirs = {}) => ({
  arrived: NOW - daysAgo * DAY,
  content: { tables: Object.fromEntries(Object.entries(tables).map(([k, n]) => [k, { rows: String(n), hash: '0' }])), files: { dirs: Object.fromEntries(Object.entries(dirs).map(([k, n]) => [k, { count: n, bytes: n }])) } },
});
const lost = (copies, accepted) => shrinkage(copies, accepted).lost;
const dipped = (copies, accepted) => shrinkage(copies, accepted).dipped;

test('mất gần hết, hay biến mất khỏi phiếu: tính là mất; tụt quá nửa mà chưa tới mức đó thì chỉ nhắc, kèm hai con số', () => {
  assert.deepEqual(shrinkage([copy(0, { a: 49 }), copy(1, { a: 1000 })]), { lost: [{ name: 'a', was: 1000, now: 49 }], dipped: [] });
  assert.deepEqual(shrinkage([copy(0, { a: 50 }), copy(1, { a: 1000 })]), { lost: [], dipped: [{ name: 'a', was: 1000, now: 50 }] }, 'đúng 1/20 thì chưa tới mức');
  assert.deepEqual(shrinkage([copy(0, { a: 0 }), copy(1, { a: 20 })]).lost, [{ name: 'a', was: 20, now: 0 }]);
  assert.deepEqual(shrinkage([copy(0, { a: 0 }), copy(1, { a: 19 })]), { lost: [], dipped: [{ name: 'a', was: 19, now: 0 }] }, 'dưới 20 dòng mà về 0 thì chỉ nhắc');
  assert.deepEqual(shrinkage([copy(0, { a: 0 }), copy(1, { a: 500 }), copy(2, { a: 3 })]), { lost: [], dipped: [{ name: 'a', was: 500, now: 0 }] }, 'so với lúc ít nhất, nên hàng đợi vọt lên rồi hết không tính là mất');
  assert.deepEqual(shrinkage([copy(0, {}, { tep: 1 }), copy(1, { a: 3 }, { tep: 50 })]).lost, [{ name: 'a', was: 3, now: null }, { name: 'thư mục tep', was: 50, now: 1 }]);
  assert.deepEqual(shrinkage([copy(0, { a: 50 }), copy(1, { a: 100 })]), { lost: [], dipped: [] });
  assert.deepEqual(shrinkage([copy(0, { a: 0, moi: 5 })]), { lost: [], dipped: [] });
  assert.deepEqual(shrinkage([]), { lost: [], dipped: [] });
});

test('mất dữ liệu: kêu tới khi về lại, không tự hết theo ngày; nghỉ sao lưu lâu vẫn so với bản liền trước', () => {
  assert.deepEqual(lost([copy(0, { a: 3 }), copy(20, { a: 3 }), copy(21, { a: 100 })]), [{ name: 'a', was: 100, now: 3 }]);
  assert.deepEqual(lost([copy(0, {}), copy(30, {}), copy(40, { a: 1 })]), [{ name: 'a', was: 1, now: null }]);
  assert.deepEqual(lost([copy(0, { a: 3 }), copy(9, { a: 100 })]), [{ name: 'a', was: 100, now: 3 }]);
  assert.deepEqual(lost([copy(0, { a: 3 }), copy(1, {}), copy(9, { a: 100 })]), [{ name: 'a', was: 100, now: 3 }], 'bảng vắng một bản rồi có lại');
  assert.deepEqual(lost([copy(0, { a: 90 }), copy(1, { a: 3 }), copy(2, { a: 100 })]), []);
  assert.deepEqual(dipped([copy(0, { a: 30 }), copy(20, { a: 50 }), copy(40, { a: 90 })]), []);
});

test('xác nhận theo từng tên: chỉ che đúng tên đó và chỉ tới giờ đó; ★ tụt lần nữa ngay sau đó vẫn báo', () => {
  const accepted = new Map([['a', NOW - 2 * DAY]]);
  const before = [copy(2, { a: 40, b: 1 }), copy(3, { a: 1000, b: 1000 })];
  assert.deepEqual(lost(before, accepted), [{ name: 'b', was: 1000, now: 1 }]);
  assert.deepEqual(lost([copy(1, { a: 1, b: 900 }), ...before], accepted), [{ name: 'a', was: 40, now: 1 }]);
  assert.deepEqual(lost([copy(1, { a: 1, b: 900 }), ...before], new Map([['a', NOW - DAY]])), []);
  const gone = [copy(1, { b: 1 }), copy(2, { a: 5, b: 1 })];
  assert.deepEqual(lost(gone, new Map([['a', NOW - DAY]])), []);
  assert.deepEqual(lost([copy(0, { b: 1 }), copy(0.5, { a: 5, b: 1 }), ...gone], new Map([['a', NOW - DAY]])), [{ name: 'a', was: 5, now: null }]);
});

test('★ vừa có lúc gần rỗng rồi đầy lại từ hai bản trở lên thì mất hết vẫn báo; vọt lên đúng một bản thì không', () => {
  assert.deepEqual(lost([copy(0, { a: 0 }), copy(1, { a: 900 }), copy(2, { a: 1000 }), copy(3, { a: 0 })]), [{ name: 'a', was: 900, now: 0 }]);
  assert.deepEqual(lost([copy(0, { a: 0 }), copy(1, { a: 900 }), copy(2, { a: 0 })]), []);
});

test('bản ngay trước mỗi lần tụt quá nửa, hay trước khi mất tên, được giữ riêng 30 ngày', () => {
  const named = (name, ...rest) => ({ id: id(name), ...copy(...rest) });
  const copies = [named('nay', 1, { a: 100 }), named('truoc-mat-b', 2, { a: 100, b: 1 }), named('sau', 3, { a: 100, b: 1 }), named('truoc-tut', 4, { a: 201, b: 1 }), named('dung-nua', 5, { a: 400, b: 1 }), named('qua-han', 31, { a: 9000, b: 1 })];
  assert.deepEqual(names([...beforeDrops(copies, NOW)]), ['truoc-mat-b', 'truoc-tut']);
  assert.deepEqual([...beforeDrops([named('moi', 0, { a: 0 }), named('it', 1, { a: 19 })], NOW)], [], 'bảng vài dòng thì không');
});

test('★ mọi lịch: ít dòng, rồi đủ dữ liệu vài ngày, rồi mất hết: 30 ngày sau vẫn còn bản đủ, và đủ từ hai ngày thì báo động ngay', () => {
  for (let start = 0; start < 31; start += 3) {
    for (const [full, confirmed] of [1, 2, 3, 5, 6, 7, 10].flatMap((n) => [[n, false], [n, true]])) {
      const early = confirmed ? [1000, 1000, 1000, 0] : [0];
      const rows = [...early, ...Array(full).fill(1001), ...Array(29).fill(0)];
      const accepted = new Map();
      let kept = [];
      let alarm = null;
      rows.forEach((n, day) => {
        const time = NOW + (start + day) * DAY;
        if (confirmed && day === early.length - 1) accepted.set('a', time);
        kept.push({ name: `n${day}`, id: id(`n${day}`), arrived: time, content: { tables: { a: { rows: String(n) } }, files: { dirs: {} } } });
        const k = store();
        for (const c of kept) k.pair(c.name, c.arrived - 1000);
        const copies = kept.toReversed();
        const spare = beforeDrops(copies, time);
        if (shrinkage(copies, accepted).lost.length) { alarm ??= day; return; }
        const { forget } = planPrune({ snapshots: k.snapshots, arrivals: k.arrivals, keep: KEEP, project: 'cua-hang', now: time, spare });
        kept = kept.filter((c) => !forget.includes(c.id));
      });
      const where = `bắt đầu ${start}, đủ ${full} ngày, ${confirmed ? 'đã xác nhận' : 'app mới'}`;
      assert.ok(kept.some((c) => c.content.tables.a.rows === '1001'), `mất hết bản tốt: ${where}`);
      if (full >= 2) assert.equal(alarm, early.length + full, `không báo ngay: ${where}`);
    }
  }
});

test('nhắc: tụt quá nửa và bản hỏng xen lẫn bản tốt được in ra mà không thành báo động', () => {
  const status = {
    version: 1, project: 'cua-hang', at: new Date(NOW - HOUR).toISOString(), valid: { count: 3, newestAt: new Date(NOW - 5 * HOUR).toISOString() },
    invalid: 5, invalidRecent: 2, unreadable: 3, pruneStopped: null, shrunk: [], dipped: [{ name: 'public.khach', was: 100, now: 40 }], disk: { repository: 40, server: 50 }, drill: { passedAt: new Date(NOW - DAY).toISOString(), lastFailed: false },
  };
  assert.deepEqual(alarms(status, { limits: LIMITS, project: 'cua-hang', now: NOW }), []);
  const said = reminders(status).join('\n');
  assert.match(said, /public\.khach.*100.*40/);
  assert.match(said, /2 bản.*7 ngày/);
  assert.match(said, /3 phiếu không đọc được/, 'phiếu hỏng thì nhắc mãi, dù cũ: không so được với bản đó');
  assert.deepEqual(reminders({ ...status, invalidRecent: 0, unreadable: 0, dipped: [] }), []);
  assert.deepEqual(reminders(null), []);
  for (const missing of ['dipped', 'unreadable']) assert.match(alarms({ ...status, [missing]: undefined }, { limits: LIMITS, project: 'cua-hang', now: NOW }).join(), /không đọc được/);
});

test('phiếu hỏng: mới thì ngừng dọn; cũ thì không làm kẹt kho, không thay chỗ bản tốt cùng ngày, và cũng không bị bỏ', () => {
  const k = store();
  k.pair('tot', NOW - 20 * DAY - 2 * HOUR);
  k.pair('phieu-hong', NOW - 20 * DAY - HOUR);
  k.pair('moi', NOW - HOUR);
  const plan = (name) => planPrune({ snapshots: k.snapshots, arrivals: k.arrivals, keep: { daily: 2, weekly: 1, monthly: 1 }, project: 'cua-hang', now: NOW, broken: new Map([[id(name), 'phiếu không đọc được']]) });
  const old = plan('phieu-hong');
  assert.equal(old.stopped, null);
  assert.deepEqual(old.forget, []);
  assert.deepEqual(names(old.valid.map((p) => p.data.id)), ['moi', 'tot']);
  const status = statusOf({ plan: old, project: 'cua-hang', now: NOW, lost: [], dipped: [], disk: {} });
  assert.deepEqual([status.invalid, status.invalidRecent, status.unreadable], [1, 0, 1]);
  assert.match(plan('moi').stopped, /phiếu không đọc được/);
  assert.deepEqual(plan('moi').forget, []);
});

test('watch in lời nhắc mà vẫn thoát êm, và ghi lời nhắc vào tệp kết quả', async () => {
  const dir = tmpDir('nhac');
  const status = {
    version: 1, project: 'cua-hang', at: new Date(NOW).toISOString(), valid: { count: 1, newestAt: new Date(NOW).toISOString() }, invalid: 1, invalidRecent: 1, unreadable: 0, pruneStopped: null,
    shrunk: [], dipped: [], disk: { repository: 1, server: 1 }, drill: { passedAt: new Date(NOW).toISOString(), lastFailed: false },
  };
  write(dir, { 'tt.json': status });
  const out = path.join(dir, 'ra.json');
  const r = await watch({ config: { release: { backup: LIMITS } }, machine: { project: 'cua-hang', status: path.join(dir, 'tt.json') }, out, now: () => NOW });
  assert.equal(r.ok, true);
  assert.match(r.text, /Sao lưu ổn\.[\s\S]*1 bản hỏng.*7 ngày/);
  const saved = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.deepEqual([saved.ok, saved.alarms.length, saved.reminders.length], [true, 0, 1]);
});

test('tệp xác nhận: chép nguyên dòng prune in ra là được; trùng tên lấy giờ mới nhất; giờ tương lai hay dòng sai thì nêu số dòng', () => {
  const [a, b] = ['2026-12-20T00:00:00.000Z', '2026-12-21T00:00:00.000Z'];
  const odd = 'riêng."lạ"\nthư mục # x\u2028y';
  const text = `\uFEFF# ghi chú\r\n\r\n${acceptLine('public.khach', Date.parse(b))}\r\n${acceptLine('public.khach', Date.parse(a))}\n  ${acceptLine(odd, Date.parse(a))}  \n`;
  assert.deepEqual(parseAccepted(text, NOW), { accepted: new Map([['public.khach', Date.parse(b)], [odd, Date.parse(a)]]), errors: [] });
  for (const bad of ['hôm qua "a"', '2999-01-01T00:00:00.000Z "a"', `${a}`, `${a} a`, `${a} "a" "b"`, `${a} ""`, '2026-13-41T00:00:00.000Z "a"', '2026-02-31T00:00:00.000Z "a"']) {
    const { errors } = parseAccepted(`# x\n${bad}`, NOW);
    assert.equal(errors.length, 1, bad);
    assert.match(errors[0], /dòng 2/);
  }
});

test('báo động khi thiếu số đo ổ đĩa, hay giờ của bản mới nhất, của lần thử nằm ở tương lai', () => {
  const good = {
    version: 1, project: 'cua-hang', at: new Date(NOW - HOUR).toISOString(), valid: { count: 3, newestAt: new Date(NOW - 5 * HOUR).toISOString() },
    invalid: 0, invalidRecent: 0, unreadable: 0, pruneStopped: null, shrunk: [], dipped: [], disk: { repository: 40, server: 50 }, drill: { passedAt: new Date(NOW - 10 * DAY).toISOString(), lastFailed: false },
  };
  const of = (change) => alarms({ ...good, ...change }, { limits: LIMITS, project: 'cua-hang', now: NOW }).join('\n');
  const later = new Date(NOW + 5 * HOUR).toISOString();
  assert.match(of({ disk: { repository: null, server: 50 } }), /Không đo được ổ đĩa của kho/);
  assert.match(of({ disk: { repository: 40, server: null } }), /Không đo được ổ đĩa của máy chủ/);
  assert.match(of({ valid: { count: 3, newestAt: later } }), /bản sao lưu.*tương lai/i);
  assert.match(of({ drill: { passedAt: later, lastFailed: false } }), /khôi phục thử.*tương lai/i);
});

test('tệp máy phía kho: thư mục cạnh tệp máy thắng tên ổ đĩa ảo; một giờ xác nhận chung cho mọi bảng không còn được nhận', () => {
  const dir = tmpDir('phia-kho');
  write(dir, { khoa: 'gia' });
  fs.chmodSync(path.join(dir, 'khoa'), 0o600);
  const read = (more) => { write(dir, { 'may.json': { project: 'cua-hang', passwordFile: 'khoa', repositoryPath: 'kho', status: 'tt.json', ...more } }); return readMachine(path.join(dir, 'may.json'), 'prune', dir); };
  assert.equal(read().machine.repositoryPath, 'kho');
  fs.mkdirSync(path.join(dir, 'kho'));
  assert.equal(read().machine.repositoryPath, path.join(dir, 'kho'));
  assert.match(read({ shrinkAcceptedAt: '2026-01-02T03:04:05.000Z' }).errors.join(), /shrinkAcceptedAt: trường lạ/);
});

test('báo động: ngừng sao lưu, chỉ bản hỏng là mới, trạng thái cũ, chưa thử khôi phục, ngừng dọn, tụt dòng, đầy ổ', () => {
  const good = {
    version: 1, project: 'cua-hang', at: new Date(NOW - HOUR).toISOString(), valid: { count: 3, newestAt: new Date(NOW - 5 * HOUR).toISOString() },
    invalid: 0, invalidRecent: 0, unreadable: 0, pruneStopped: null, shrunk: [], dipped: [], disk: { repository: 40, server: 85 }, drill: { passedAt: new Date(NOW - 10 * DAY).toISOString(), lastFailed: false },
  };
  const of = (change) => alarms({ ...good, ...change }, { limits: LIMITS, project: 'cua-hang', now: NOW }).join('\n');
  assert.equal(of({}), '');
  const old = new Date(NOW - 27 * HOUR).toISOString();
  const cases = [
    [{ valid: { count: 3, newestAt: old } }, /sao lưu hợp lệ mới nhất.*27 giờ/],
    [{ valid: { count: 3, newestAt: old }, invalid: 2 }, /2 bản không hợp lệ/],
    [{ valid: { count: 0, newestAt: null } }, /chưa có bản sao lưu hợp lệ nào/],
    [{ at: old }, /trạng thái.*27 giờ/],
    [{ drill: { passedAt: null, lastFailed: false } }, /chưa từng khôi phục thử/],
    [{ drill: { passedAt: new Date(NOW - 36 * DAY).toISOString(), lastFailed: false } }, /khôi phục thử.*36 ngày/],
    [{ drill: { ...good.drill, lastFailed: true } }, /khôi phục thử gần nhất không đạt/],
    [{ pruneStopped: 'giờ lệch' }, /ngừng dọn.*giờ lệch/],
    [{ shrunk: [{ name: 'public.khach', was: 1000, now: 3 }, { name: 'public.don', was: 7, now: null }] }, /public\.khach \(1000 → 3\), public\.don \(7 → không còn\)/],
    [{ shrunk: ['public.khach'] }, /không đọc được/],
    [{ disk: { repository: 86, server: 1 } }, /kho.*86%/],
    [{ disk: { repository: 1, server: 99 } }, /máy chủ.*99%/],
    [{ project: 'khac' }, /dự án "khac"/],
    [{ at: new Date(NOW + 3 * HOUR).toISOString() }, /tương lai/],
    [{ valid: { count: 3, newestAt: 'hỏng' } }, /không đọc được/],
    [{ version: 2 }, /không đọc được/],
    [{ drill: undefined }, /không đọc được/],
  ];
  for (const [change, want] of cases) assert.match(of(change), want, JSON.stringify(change));
  for (const value of [null, 'x', []]) assert.match(alarms(value, { limits: LIMITS, project: 'cua-hang', now: NOW }).join(), /không đọc được/);
});

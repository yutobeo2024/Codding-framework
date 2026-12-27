// Chạy restic và công cụ Postgres bằng ảnh Docker đã ghim. Luôn gọi docker bằng danh sách tham số, không qua shell.
// Tham số lệnh hiện ra trong danh sách tiến trình và "docker inspect", nên bí mật chỉ đi bằng tệp gắn chỉ đọc.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';

import { explain, ReleaseError } from './release-errors.mjs';

export const RESTIC_IMAGE = 'restic/restic@sha256:c907f4b76cf63e41517573a37b0319ff78b83db524aac3401a1cf54521d8f2a4'; // 0.20.0
const POSTGRES_IMAGES = {
  14: 'postgres@sha256:e7d9e6aac7fe3232f7661da103aebc0ce38b04105b46af5e9edd5ef6bc343f20',
  15: 'postgres@sha256:9b8a3e9df409af98166c2faa940273f65a7a09fe4d5639c12027106aaaf3f8c1',
  16: 'postgres@sha256:e7642ac3e515e24afb33f63eb6a21f3326e4c0ae6110129f5ef206ee48502c93',
  17: 'postgres@sha256:b0f9560a2de083e2cc7382e75f808c7381a32852a7ec49117deedb300e552b24',
  18: 'postgres@sha256:8b91ad9fee480dd9c050dd82285299bd6922db2a7cf19afb00fdb936ec561ce5',
};
/** Công cụ phải cùng số bản với máy nguồn: cũ hơn thì pg_dump từ chối, mới hơn thì bản sao lưu có thể không vào lại được máy cũ. */
export function postgresImage(major, own = null) {
  if (own) return own;
  if (!POSTGRES_IMAGES[major]) throw new ReleaseError(`chưa hỗ trợ Postgres ${major}; khai postgresImage trong tệp máy`);
  return POSTGRES_IMAGES[major];
}

/** Từ trong container, "máy này" là chính container. Trả tên máy phải dùng và tham số mạng. */
export function route(host, platform = process.platform) {
  const name = host.replace(/^\[|\]$/g, '');
  if (!/^(?:localhost|127\.[\d.]+|::1)$/.test(name)) return { host: name, args: [] };
  return platform === 'linux' ? { host: name, args: ['--network', 'host'] } : { host: 'host.docker.internal', args: [] };
}

/** Tệp dịch vụ của libpq, chỗ duy nhất giữ mật khẩu. Không dùng .pgpass: tệp gắn từ Windows có quyền rộng nên libpq bỏ qua nó. */
export function serviceFile(address, platform) {
  let url;
  try { url = new URL(address.trim()); } catch { url = null; }
  const bad = (why) => { throw new ReleaseError(`databaseUrlFile: ${why}`); };
  if (!url || !/^postgres(ql)?:$/.test(url.protocol)) bad('phải là một địa chỉ postgres://…');
  if ([...url.searchParams.keys()].some((k) => /^(host|hostaddr|port|dbname|user|password)$/i.test(k))) bad('không nhận host, user, password… ở phần tham số');
  let parts;
  try { parts = [url.username, url.password, url.pathname.slice(1)].map(decodeURIComponent); } catch { bad('có ký tự % sai dạng'); }
  const [user, password, dbname] = parts;
  if (!url.hostname || !user || !dbname) bad('phải có đủ tên máy, tài khoản và tên cơ sở dữ liệu');
  const { host, args } = route(url.hostname, platform);
  const fields = { host, port: url.port || '5432', user, password, dbname, sslmode: url.searchParams.get('sslmode') };
  if (Object.values(fields).some((v) => /[\r\n\0]/.test(v ?? ''))) bad('có ký tự xuống dòng');
  const dropped = [...new Set(url.searchParams.keys())].filter((k) => k !== 'sslmode').map((k) => (/^\w{1,40}$/.test(k) ? k : 'một tham số tên lạ'));
  return { args, dbname, dropped, text: `[harness]\n${Object.entries(fields).filter(([, v]) => v).map(([k, v]) => `${k}=${v}\n`).join('')}` };
}

export function repositoryAddress(address, platform) {
  const [, web] = /^rest:(https?:\/\/\S+)$/.exec(address.trim()) ?? [];
  let url;
  try { url = new URL(web); } catch { throw new ReleaseError('repositoryUrlFile: phải là địa chỉ rest-server, dạng rest:https://…'); }
  const { host, args } = route(url.hostname, platform);
  if (host !== url.hostname.replace(/^\[|\]$/g, '')) url.hostname = host;
  return { args, text: `rest:${url.href}` };
}

/** source không có dấu gạch chéo là ổ đĩa ảo của Docker. Dùng --mount: khác với -v, nguồn không có thì báo lỗi chứ không tự tạo. */
export function mount(source, target, { write = false } = {}) {
  const type = /[\\/]/.test(source) ? 'bind' : 'volume';
  const quoted = (field) => `"${field.replaceAll('"', '""')}"`;
  const to = `target=${target}`;
  return ['--mount', `type=${type},${quoted(`source=${source}`)},${/[",]/.test(to) ? quoted(to) : to}${write ? '' : ',readonly'}`];
}

const PREFIX = `harness-sl-${randomBytes(4).toString('hex')}`;
/** Tên các container đang chạy mà lần chạy khác tạo. Không hỏi được Docker thì coi như không có: bước sau sẽ báo Docker hỏng. */
export function boxesOfOthers() {
  const r = spawnSync('docker', ['ps', '--filter', 'name=harness-sl-', '--format', '{{.Names}}'], { encoding: 'utf8', windowsHide: true, timeout: 30_000 });
  return (r.stdout ?? '').split('\n').map((n) => n.trim()).filter((n) => n && !n.startsWith(PREFIX));
}
let made = 0;
const running = new Set();

const MAX_OUT = 64 * 1024 * 1024;
const MAX_ERR = 64 * 1024;
function start(args, timeoutMs) {
  const child = spawn('docker', args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  let stderr = '';
  let timedOut = false;
  child.stderr.setEncoding('utf8').on('data', (t) => { stderr = (stderr + t).slice(-MAX_ERR); });
  child.stdin.on('error', () => {}); // bên nhận thoát sớm: mã thoát của nó đã nói lý do
  // Lệnh trong container còn chạy tiếp; container bị stopAll dừng khi việc kết thúc.
  const timer = timeoutMs ? setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs) : null;
  const done = new Promise((resolve) => {
    const end = (code, missing = false) => { clearTimeout(timer); resolve({ code, stderr, missing, timedOut }); };
    child.on('error', (e) => end(null, e.code === 'ENOENT'));
    child.on('close', (code) => end(code));
  });
  return { child, done };
}

/** Trả { code, stdout, stderr, missing, timedOut }, không ném lỗi. stderr không được in ra, chỉ đưa cho explain. */
export async function docker(args, { input = '', timeoutMs = null } = {}) {
  const { child, done } = start(args, timeoutMs);
  const chunks = [];
  let size = 0;
  child.stdout.on('data', (b) => { size += b.length; if (size <= MAX_OUT) chunks.push(b); });
  child.stdin.end(input);
  const r = await done;
  // Cắt bớt mà im lặng thì danh sách bản sao lưu thiếu mà không ai biết.
  if (size > MAX_OUT) return { ...r, code: r.code || 1, stdout: '' };
  return { ...r, stdout: Buffer.concat(chunks).toString('utf8') };
}

/** Như docker, nhưng hỏng thì ném ReleaseError đã dịch. Trả stdout. */
export async function mustDocker(tool, args, options) {
  const r = await docker(args, options);
  if (r.code !== 0) throw new ReleaseError(explain(tool, r));
  return r.stdout;
}

/** Nối đầu ra của lệnh này vào lệnh kia; bên nào hỏng cũng là hỏng. from, to: { tool, args }. */
export async function pipeDocker(from, to) {
  const [a, b] = [start(from.args), start(to.args)];
  a.child.stdin.end();
  b.child.stdout.resume();
  a.child.stdout.pipe(b.child.stdin);
  // Bên nhận hỏng giữa chừng thì không còn ai đọc: bỏ phần còn lại để bên gửi thoát được.
  b.child.on('close', () => { a.child.stdout.unpipe(); a.child.stdout.resume(); });
  const [ra, rb] = await Promise.all([a.done, b.done]);
  if (ra.code !== 0) throw new ReleaseError(explain(from.tool, ra)); // bên gửi đứt thì bên nhận hỏng theo, nên nói gốc trước
  if (rb.code !== 0) throw new ReleaseError(explain(to.tool, rb));
}

/**
 * Bật một container nền, tên có mã ngẫu nhiên để dừng đúng cái mình tạo. Mỗi việc bật một lần cho mỗi công cụ rồi gọi
 * nhiều lệnh trong đó: đo trên Docker Desktop, bật mới mất 3,5 giây còn gọi thêm lệnh mất 0,25 giây.
 * Trả hàm (lệnh) → tham số docker.
 */
export async function box(image, { args = [], command = [] } = {}) {
  const name = `${PREFIX}-${++made}`;
  running.add(name);
  await mustDocker('docker', ['run', '--rm', '-d', '--name', name, ...args, image, ...command]);
  return (cmd) => ['exec', '-i', name, ...cmd];
}
/** Giây. Mọi container tự tắt sau một ngày, phòng khi tiến trình này bị giết ngang không kịp dừng nó. */
export const LIFE = 86_400;
/** Hộp công cụ chỉ ngồi chờ lệnh. */
export const toolBox = (image, args) => box(image, { args: [...args, '--entrypoint', 'sleep'], command: [String(LIFE)] });

/** Dừng mọi container của lần chạy này; dữ liệu trong đó mất theo. Đồng bộ, để gọi được cả khi bị ngắt giữa chừng. */
export function stopAll() {
  if (running.size) spawnSync('docker', ['kill', ...running], { windowsHide: true, timeout: 60_000 });
  running.clear();
}

// Kho sao lưu restic: gửi, liệt kê, đọc lại, và ở phía kho thì xem giờ tới và dọn.
import fs from 'node:fs';
import path from 'node:path';

import { docker, mount, mustDocker, repositoryAddress, RESTIC_IMAGE, toolBox } from './release-docker.mjs';
import { explain, ReleaseError } from './release-errors.mjs';
import { pairUp, TAGS } from './release-judge.mjs';

/** restic tự thử lại 15 phút khi kho im lặng; hỏi danh sách mà lâu thế này là kho không trả lời. */
const ASK_MS = 2 * 60 * 1000;
const FULL_ID = /^[0-9a-f]{64}$/;
/** Chỗ dữ liệu nằm trong bản sao lưu. */
export const INSIDE = '/sao-luu';

const parse = (text, what) => { try { return JSON.parse(text); } catch { throw new ReleaseError(`${what}: nội dung không phải JSON`); } };

/** Chủ của thư mục kho trên Linux; null là không cần đổi người chạy. Ổ đĩa ảo thì rest-server cũng ở trong container nên không lệch. */
export function ownerOf(repositoryPath, platform = process.platform) {
  if (platform !== 'linux' || !path.isAbsolute(repositoryPath)) return null;
  const { uid, gid } = fs.statSync(repositoryPath);
  return { uid, gid };
}

/** Khóa mà chủ của kho đọc được: tệp khóa thường chỉ tài khoản đang chạy việc này đọc được. */
function keyFor(owner, file, secrets) {
  if (process.getuid?.() === owner.uid) return file;
  const copy = path.join(secrets, 'khoa-kho');
  fs.copyFileSync(file, copy);
  fs.chmodSync(copy, 0o600);
  try { fs.chownSync(copy, owner.uid, owner.gid); } catch { throw new ReleaseError('repositoryPath thuộc tài khoản khác; chạy việc này bằng chính tài khoản đó hoặc root'); }
  return copy;
}

/** Đọc kết quả "restic backup --json". Chỉ mã thoát đúng 0 mới là xong: mã 3 vẫn để lại một bản thiếu tệp trong kho. */
export function readSent(r) {
  if (r.code !== 0) throw new ReleaseError(r.code === 3 ? 'restic: có tệp nguồn không đọc được, nên bản này thiếu và không được tính là hợp lệ' : explain('restic', r));
  const last = r.stdout.trim().split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((m) => m?.message_type === 'summary');
  if (!FULL_ID.test(last?.snapshot_id ?? '')) throw new ReleaseError('restic: gửi xong mà không báo mã bản');
  return { id: last.snapshot_id, files: last.total_files_processed };
}

/** Một dòng lệnh trên Windows dài tối đa 32.767 ký tự, mỗi mã dài 64. */
export const forgetBatches = (ids, size = 200) => Array.from({ length: Math.ceil(ids.length / size) }, (_, i) => ids.slice(i * size, (i + 1) * size));

/**
 * secrets: thư mục tạm quyền hạn chế của lần chạy này. local: dùng thẳng thư mục kho, chỉ ở phía kho. args: thư mục gắn thêm.
 * writes: việc này có để lại tệp trong kho; khi đó chạy bằng chủ của kho, để rest-server còn đọc được tệp mới. platform: để test.
 */
export async function openStore(machine, secrets, { local = !machine.repositoryUrlFile, args: extra = [], writes = true, platform = process.platform } = {}) {
  const owner = local && writes ? ownerOf(machine.repositoryPath, platform) : null;
  const key = owner ? keyFor(owner, machine.passwordFile, secrets) : machine.passwordFile;
  // Gửi lâu mà restic in tiến độ liên tục thì đầu ra phình mãi; một phút một dòng là đủ.
  const options = [...mount(key, '/bi-mat/khoa'), '-e', 'RESTIC_PASSWORD_FILE=/bi-mat/khoa', '-e', 'RESTIC_PROGRESS_FPS=0.016', ...extra];
  if (owner) options.push('--user', `${owner.uid}:${owner.gid}`);
  if (local) options.push('--network', 'none', ...mount(machine.repositoryPath, '/kho', { write: true }), '-e', 'RESTIC_REPOSITORY=/kho');
  else {
    const { text, args } = repositoryAddress(fs.readFileSync(machine.repositoryUrlFile, 'utf8'));
    const file = path.join(secrets, 'kho');
    fs.writeFileSync(file, text, { mode: 0o600 });
    options.push(...args, ...mount(file, '/bi-mat/kho'), '-e', 'RESTIC_REPOSITORY_FILE=/bi-mat/kho');
  }
  const inBox = await toolBox(RESTIC_IMAGE, options);
  const restic = (args) => inBox(['restic', '--no-cache', '--retry-lock', '10m', ...args]);
  const shell = (script, ...params) => inBox(['sh', '-c', script, 'sh', ...params]);
  const { project } = machine;

  const send = async (tags, source, input) => readSent(await docker(restic(['backup', '--json', '--host', project, ...tags.flatMap((t) => ['--tag', t]), ...source]), { input }));

  return {
    /**
     * Đếm liên kết, tệp và byte của một thư mục tệp đã gắn vào INSIDE. Hỏi trong container vì đó đúng là thứ restic sẽ thấy,
     * và tài khoản chạy việc này có thể không đọc được thư mục của app.
     */
    async scan(folder) {
      const script = 'cd "$1" && find . -type l | wc -l && find . ! -type d ! -type l | wc -l && find . -type f -exec stat -c %s {} + | awk \'{ s += $1 } END { printf "%.0f\\n", s }\'';
      const [links, count, bytes] = (await mustDocker('restic', shell(script, `${INSIDE}/files/${folder}`))).trim().split('\n').map(Number);
      return { links, count, bytes };
    },
    /** Gửi thứ đã gắn vào INSIDE lúc mở kho. */
    sendFolder: () => send([TAGS.data], [INSIDE]),
    sendJson: (tags, name, value) => send(tags, ['--stdin', '--stdin-filename', name], JSON.stringify(value)),
    async snapshots() {
      return parse(await mustDocker('restic', restic(['snapshots', '--json', '--host', project]), { timeoutMs: ASK_MS }), 'danh sách bản trong kho') ?? [];
    },
    dumpArgs: (id, file) => restic(['dump', id, `${INSIDE}/${file}`]),
    readText: (id, file) => mustDocker('restic', restic(['dump', id, `${INSIDE}/${file}`])),
    /** Đọc phiếu và kiểm nó đúng là của bản này. */
    async readTicket({ data, ticket }) {
      const value = parse(await mustDocker('restic', restic(['dump', ticket.id, '/phieu.json'])), 'phiếu');
      if (value?.version !== 1 || value.backup !== data.id || value.project !== project || !value.tables) throw new ReleaseError(`phiếu ${ticket.id.slice(0, 8)} không phải của bản ${data.id.slice(0, 8)}`);
      return value;
    },
    /** Lấy tệp tải lên ra thư mục trong container; muốn ra ngoài thì gắn thư mục đó lúc mở kho. */
    restoreFiles: (id, target) => mustDocker('restic', restic(['restore', `${id}:${INSIDE}/files`, '--target', target])),
    /** Lấy mọi tệp ra trong chính container rồi đếm: restic kiểm mã từng khúc khi lấy, và tệp của khách mất theo container. */
    async countFiles(id) {
      await this.restoreFiles(id, '/tmp/tam'); // /tmp: chỗ duy nhất ghi được khi container không chạy bằng root
      return Number(await mustDocker('restic', shell('find /tmp/tam ! -type d | wc -l')));
    },
    /** Chỉ ở phía kho: giờ từng bản tới, và ổ đĩa của kho đã dùng bao nhiêu phần trăm. */
    async arrivals() {
      const script = 'df -P /kho | tail -1 | sed "s/.* \\([0-9]*\\)%.*/\\1/" && find /kho/snapshots -type f -exec stat -c "%Y %n" {} +';
      const [percent, ...lines] = (await mustDocker('restic', shell(script), { timeoutMs: ASK_MS })).trim().split('\n');
      return { diskPercent: /^\d+$/.test(percent) ? Number(percent) : null, times: new Map(lines.map((l) => [path.posix.basename(l), Number(l.split(' ')[0]) * 1000])) };
    },
    async forget(ids) {
      if (!ids.every((id) => FULL_ID.test(id))) throw new ReleaseError('mã bản sai dạng, không dọn');
      for (const batch of forgetBatches(ids)) await mustDocker('restic', restic(['forget', ...batch]));
      if (ids.length) await mustDocker('restic', restic(['prune']));
    },
  };
}

/** Chọn bản để khôi phục: bản hợp lệ mới nhất, hoặc đúng bản có mã đã đưa. */
export function pickPair(snapshots, project, wanted = null) {
  const { valid, invalid } = pairUp(snapshots, project);
  if (!wanted) {
    if (!valid.length) throw new ReleaseError(`kho không có bản hợp lệ nào${invalid.length ? `, chỉ có ${invalid.length} bản hỏng` : ''}`);
    return valid[0];
  }
  const found = /^[0-9a-f]{8,64}$/.test(wanted) ? valid.filter((p) => p.data.id.startsWith(wanted)) : [];
  if (found.length !== 1) throw new ReleaseError('không có bản hợp lệ nào mang mã đã đưa');
  return found[0];
}

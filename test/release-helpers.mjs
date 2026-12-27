// Đồ dùng cho test sao lưu bằng Docker: một Postgres nguồn và một rest-server chỉ ghi thêm, dữ liệu đều nằm trong RAM.
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { runFile } from '../core/lib/run.mjs';
import { postgresImage, RESTIC_IMAGE } from '../core/lib/release-docker.mjs';
import { EXAMPLE } from './feature-repo.mjs';
import { makeRepo, tmpDir, write } from './helpers.mjs';

const REST_SERVER = 'restic/rest-server@sha256:5922067eb6f1ed8a632bc56101677ab4968a3b88a28806423e95ebb5eeecdebb'; // 0.15.0
/** Bí mật giả, ghép lúc chạy. Có ký tự phải mã hóa trong địa chỉ để thử luôn đường đó. */
export const SECRETS = { db: `gia#${randomBytes(6).toString('hex')}`, repo: `gia${randomBytes(6).toString('hex')}`, key: `gia${randomBytes(8).toString('hex')}` };

/** Vì sao máy này không chạy được; null là chạy được. */
export function noDocker() {
  const r = runFile('docker', ['info', '--format', '{{.OSType}}'], { timeoutMs: 20_000 });
  if (r.missing) return 'máy không có Docker';
  if (r.code !== 0) return 'Docker chưa chạy';
  return r.stdout.trim() === 'linux' ? null : 'Docker không chạy container Linux';
}

const portOf = (name, port) => runFile('docker', ['port', name, String(port)]).stdout.trim().split('\n')[0].split(':').at(-1);
const sleep = (ms) => new Promise((ok) => { setTimeout(ok, ms); });

/** Trả { root, config, machine(việc) → đường dẫn tệp máy, volume, sql(câu, cơ sở dữ liệu), restic(tham số, đầu vào), stop }. */
export async function startStage() {
  const id = `harness-sl-${randomBytes(4).toString('hex')}`;
  const names = ['nguon', 'kho', 'phia-kho'].map((n) => `${id}-${n}`);
  const stop = () => runFile('docker', ['kill', ...names]);
  const start = (name, args) => {
    const r = runFile('docker', ['run', '-d', '--rm', '--name', name, ...args], { timeoutMs: 180_000 });
    if (r.code !== 0) throw new Error(`không bật được ${name}: ${r.stderr.slice(0, 500)}`);
  };
  try {
    start(names[0], ['--tmpfs', '/var/lib/postgresql/data', '-p', '127.0.0.1::5432', '-e', `POSTGRES_PASSWORD=${SECRETS.db}`, postgresImage(17)]);
    const login = `may:{SHA}${createHash('sha1').update(SECRETS.repo).digest('base64')}`;
    // Ổ đĩa ảo không tên nằm trong RAM: container thử của phía kho gắn chung được, và --rm bỏ luôn nó.
    start(names[1], ['--mount', 'type=volume,dst=/data,volume-opt=type=tmpfs,volume-opt=device=tmpfs', '-p', '127.0.0.1::8000', '--entrypoint', 'sh', REST_SERVER,
      '-c', 'printf "%s\\n" "$1" > /tmp/ai; exec rest-server --path /data --htpasswd-file /tmp/ai --append-only', 'sh', login]);
    const volume = runFile('docker', ['inspect', names[1], '--format', '{{(index .Mounts 0).Name}}']).stdout.trim();
    const pgPort = portOf(names[0], 5432);
    const sql = (text, database = 'app') => {
      const r = runFile('docker', ['exec', '-i', names[0], 'psql', '-XqAt', '-v', 'ON_ERROR_STOP=1', '-h', '127.0.0.1', '-U', 'postgres', '-d', database], { input: text });
      if (r.code !== 0) throw new Error(r.stderr);
      return r.stdout.trim();
    };
    for (let n = 0; ; n++) { try { sql('select 1', 'postgres'); break; } catch (e) { if (n > 100) throw e; await sleep(300); } }

    const root = makeRepo({ '.gitignore': 'node_modules\n', 'package.json': '{"type":"module"}', 'tai-len/a/anh.txt': 'tệp giả 1', 'tai-len/hồ sơ.txt': 'tệp giả 2' }, { release: { files: ['tai-len'], backup: {} } });
    fs.symlinkSync(path.join(EXAMPLE, 'node_modules'), path.join(root, 'node_modules'), 'junction');
    const dir = tmpDir('may-chu');
    write(dir, { db: `postgres://postgres:${encodeURIComponent(SECRETS.db)}@127.0.0.1:${pgPort}/app\n`, kho: `rest:http://may:${SECRETS.repo}@127.0.0.1:${portOf(names[1], 8000)}/\n`, khoa: `${SECRETS.key}\n` });
    for (const f of ['db', 'kho', 'khoa']) fs.chmodSync(path.join(dir, f), 0o600);
    const files = { project: 'cua-hang', passwordFile: 'khoa', databaseUrlFile: 'db', repositoryUrlFile: 'kho' };
    write(dir, { 'may-chu.json': files, 'phia-kho.json': { project: 'cua-hang', passwordFile: 'khoa', repositoryPath: volume, status: 'trang-thai.json' }, 'canh.json': { project: 'cua-hang', status: 'trang-thai.json' } });
    start(names[2], ['--mount', `type=volume,source=${volume},target=/kho`, '--mount', `type=bind,"source=${path.join(dir, 'khoa')}",target=/khoa,readonly`,
      '-e', 'RESTIC_PASSWORD_FILE=/khoa', '-e', 'RESTIC_REPOSITORY=/kho', '--entrypoint', 'sleep', RESTIC_IMAGE, '3600']);
    const restic = (args, input) => {
      const r = runFile('docker', ['exec', '-i', names[2], 'restic', '--no-cache', ...args], { input });
      if (r.code !== 0) throw new Error(r.stderr);
      return r.stdout;
    };
    restic(['init']);
    return { root, dir, sql, restic, stop, machine: (name) => path.join(dir, `${name}.json`), url: fs.readFileSync(path.join(dir, 'db'), 'utf8').trim() };
  } catch (e) { stop(); throw e; }
}

// Đồ dùng cho test sao lưu bằng Docker: một Postgres nguồn và một rest-server chỉ ghi thêm, dữ liệu đều nằm trong RAM.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseConfig } from '../core/lib/config.mjs';
import { loadPg } from '../core/lib/pg-temp.mjs';
import { readMachine } from '../core/lib/release-config.mjs';
import { postgresImage, RESTIC_IMAGE, stopAll } from '../core/lib/release-docker.mjs';
import { runFile } from '../core/lib/run.mjs';
import { tempFolder } from '../core/release.mjs';
import { EXAMPLE } from './feature-repo.mjs';
import { makeRepo, tmpDir, write } from './helpers.mjs';

export const RELEASE = fileURLToPath(new URL('../core/release.mjs', import.meta.url));
const REST_SERVER = 'restic/rest-server@sha256:5922067eb6f1ed8a632bc56101677ab4968a3b88a28806423e95ebb5eeecdebb'; // 0.15.0
/** Bí mật giả, ghép lúc chạy. Có ký tự phải mã hóa trong địa chỉ để thử luôn đường đó. */
export const SECRETS = { db: `gia#${randomBytes(6).toString('hex')}`, repo: `gia${randomBytes(6).toString('hex')}`, key: `gia${randomBytes(8).toString('hex')}` };

export const PERSON = 'Nguyễn Thị Giả';
/** Bảng khach có n dòng, dòng nào cũng có tên khách giả. */
export const customers = (n) => `create table khach (id int, gia int, ten text); insert into khach select g, g, '${PERSON}' from generate_series(1, ${n}) g;`;

/** Vì sao máy này không chạy được; null là chạy được. */
export function noDocker() {
  const r = runFile('docker', ['info', '--format', '{{.OSType}}'], { timeoutMs: 20_000 });
  if (r.missing) return 'máy không có Docker';
  if (r.code !== 0) return 'Docker chưa chạy';
  return r.stdout.trim() === 'linux' ? null : 'Docker không chạy container Linux';
}

const portOf = (name, port) => runFile('docker', ['port', name, String(port)]).stdout.trim().split('\n')[0].split(':').at(-1);
export const sleep = (ms) => new Promise((ok) => { setTimeout(ok, ms); });

/** Trả { root, dir, machine(việc) → đường dẫn tệp máy, sql(câu, cơ sở dữ liệu), restic(tham số, đầu vào), shell(script), stop, url, volume }. */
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
    const workDir = tmpDir('ban-tam');
    write(dir, { db: `postgres://postgres:${encodeURIComponent(SECRETS.db)}@127.0.0.1:${pgPort}/app\n`, kho: `rest:http://may:${SECRETS.repo}@127.0.0.1:${portOf(names[1], 8000)}/\n`, khoa: `${SECRETS.key}\n` });
    for (const f of ['db', 'kho', 'khoa']) fs.chmodSync(path.join(dir, f), 0o600);
    const files = { project: 'cua-hang', passwordFile: 'khoa', databaseUrlFile: 'db', repositoryUrlFile: 'kho', workDir };
    write(dir, { 'may-chu.json': files, 'phia-kho.json': { project: 'cua-hang', passwordFile: 'khoa', repositoryPath: volume, status: 'trang-thai.json', workDir }, 'canh.json': { project: 'cua-hang', status: 'trang-thai.json' } });
    start(names[2], ['--mount', `type=volume,source=${volume},target=/kho`, '--mount', `type=bind,"source=${path.join(dir, 'khoa')}",target=/khoa,readonly`,
      '-e', 'RESTIC_PASSWORD_FILE=/khoa', '-e', 'RESTIC_REPOSITORY=/kho', '--entrypoint', 'sleep', RESTIC_IMAGE, '3600']);
    const inside = (command, input) => {
      const r = runFile('docker', ['exec', '-i', names[2], ...command], { input });
      if (r.code !== 0) throw new Error(r.stderr);
      return r.stdout;
    };
    const restic = (args, input) => inside(['restic', '--no-cache', ...args], input);
    restic(['init']);
    /** Thư mục tạm và container mà các lần chạy trên workDir này để lại. */
    const strays = () => {
      const boxes = runFile('docker', ['ps', '--filter', 'name=harness-sl-', '--format', '{{.Names}}']).stdout.trim().split('\n').filter((n) => n && !names.includes(n));
      const ours = boxes.filter((n) => runFile('docker', ['inspect', n, '--format', '{{json .Mounts}}']).stdout.includes(path.basename(workDir)));
      return [...fs.readdirSync(workDir), ...ours];
    };
    return { root, dir, workDir, volume, names, strays, sql, restic, shell: (script) => inside(['sh', '-ec', script]), stop, machine: (name) => path.join(dir, `${name}.json`), url: fs.readFileSync(path.join(dir, 'db'), 'utf8').trim() };
  } catch (e) { stop(); throw e; }
}

/** Các cách gọi dùng chung trên một lần dựng. said giữ mọi thứ đã in, để cuối tệp soát xem có lộ gì không. */
export function tools(stage) {
  const temps = [];
  const said = [];
  const cli = (task, machine, ...rest) => {
    const r = runFile(process.execPath, [RELEASE, task, '--root', stage.root, '--machine', stage.machine(machine), ...rest]);
    said.push(r.stdout, r.stderr);
    return { code: r.code, text: r.stdout + r.stderr };
  };
  /** Đầu vào cho lời gọi thẳng vào hàm, khi test cần chen vào giữa chừng. */
  const input = (task, name) => {
    const { config } = parseConfig(fs.readFileSync(path.join(stage.root, 'harness.json'), 'utf8'));
    const { machine, errors } = readMachine(stage.machine(name), task, stage.root);
    assert.deepEqual(errors, []);
    const temp = tempFolder(machine.workDir);
    temps.push(temp);
    return { root: stage.root, config, machine, temp, pg: loadPg(stage.root) };
  };
  const list = (project) => JSON.parse(stage.restic(['snapshots', '--json', ...(project ? ['--host', project] : [])])) ?? [];
  const tagged = (snapshots, tag) => snapshots.filter((s) => s.tags?.includes(tag));
  const newestTicket = (project) => {
    const [s] = tagged(list(project), 'phieu').sort((a, b) => (a.time < b.time ? 1 : -1));
    return JSON.parse(stage.restic(['dump', s.id, '/phieu.json']));
  };
  /**
   * Một dự án riêng trên cùng máy: cơ sở dữ liệu, thư mục tệp và ba tệp máy <tên>-may, <tên>-kho, <tên>-canh của riêng nó,
   * nên các ca không dẫm lên bản sao lưu của nhau. schema: câu SQL dựng bảng; null là không tạo cơ sở dữ liệu.
   */
  const project = (name, schema, { db = name.replaceAll('-', '_'), files = { a: '1', b: '2' } } = {}) => {
    const filesRoot = path.join(stage.dir, `tep-${name}`);
    const folder = path.join(filesRoot, 'tai-len');
    fs.mkdirSync(folder, { recursive: true });
    write(folder, files);
    const url = new URL(stage.url);
    url.pathname = `/${encodeURIComponent(db)}`;
    fs.writeFileSync(path.join(stage.dir, `db-${name}`), url.href, { mode: 0o600 });
    const shared = { project: name, passwordFile: 'khoa', workDir: stage.workDir };
    write(stage.dir, {
      [`${name}-may.json`]: { ...shared, databaseUrlFile: `db-${name}`, repositoryUrlFile: 'kho', filesRoot },
      [`${name}-kho.json`]: { ...shared, repositoryPath: stage.volume, status: `tt-${name}.json` },
      [`${name}-canh.json`]: { project: name, status: `tt-${name}.json` },
    });
    stage.sql(`create database "${db.replaceAll('"', '""')}"`, 'postgres');
    if (schema) stage.sql(schema, db);
    return { name, db, folder, filesRoot, url: url.href, sql: (text) => stage.sql(text, db) };
  };
  /** Ổ đĩa của máy chạy test đầy hay vơi không phải chuyện của các ca này. */
  const watch = (name) => {
    const file = path.join(stage.dir, `tt-${name}.json`);
    const status = JSON.parse(fs.readFileSync(file, 'utf8'));
    fs.writeFileSync(file, JSON.stringify({ ...status, disk: { repository: 1, server: 1 } }));
    return cli('watch', `${name}-canh`);
  };
  /** Gửi một bản dữ liệu dựng từ bản tốt mới nhất rồi bị sửa, kèm phiếu trông như thật. Trả mã bản dữ liệu. */
  const forge = (name, { script = '', ticket = {} } = {}) => {
    const good = newestTicket(name);
    const out = stage.shell(`if [ -e /sao-luu ]; then mkdir -p /cu; mv /sao-luu "$(mktemp -d /cu/XXXXXX)"; fi; restic --no-cache restore ${good.backup} --target / >/dev/null; ${script || ':'}; restic --no-cache backup --json --host ${name} --tag du-lieu /sao-luu | tail -1`);
    const { snapshot_id: id } = JSON.parse(out);
    stage.restic(['backup', '--stdin', '--stdin-filename', 'phieu.json', '--host', name, '--tag', 'phieu', '--tag', `cua-${id}`], JSON.stringify({ ...good, backup: id, ...ticket }));
    return id;
  };
  const clean = () => { stopAll(); for (const t of temps.splice(0)) t.drop(); };
  return { cli, input, list, tagged, newestTicket, project, watch, forge, clean, said };
}

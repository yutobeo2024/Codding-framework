// Bộ ghi cho Playwright: gom thứ phần trợ giúp đính kèm thành ket-qua.json và ảnh rời. Định dạng: docs/v1-contract.md
// của kho bộ khung. Chỉ ghi lại, không kết luận; check mới so với ví dụ. Không import Playwright.
import fs from 'node:fs';
import path from 'node:path';

const CODE = /^([VK][1-9]\d*)(?: |$)/;
const NO_BROWSER = /distribution '([^']+)' is not found|Executable doesn't exist at/;

const plain = (s) => String(s ?? '').replace(/\u001B\[[0-9;]*m/g, '').trim();
const real = (p) => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };

export default class EvidenceReporter {
  constructor() {
    this.out = process.env.HARNESS_EVIDENCE_OUT;
    this.items = [];
    this.errors = [];
    this.started = Date.now();
    this.tool = 'Playwright';
  }

  printsToStdio() { return false; }

  onBegin(config) { this.tool = `Playwright ${config.version}`; }

  onError(error) { this.errors.push(plain(error.message ?? error.value)); }

  onTestEnd(test, result) {
    if (!this.out) return;
    const [task, ...rest] = path.relative(real(path.dirname(this.out)), real(test.location.file)).replaceAll('\\', '/').split('/');
    const id = CODE.exec(test.title)?.[1] ?? null;
    const screen = test.parent.project()?.name ?? '';
    const found = new Map(result.attachments.filter((a) => a.name.startsWith('harness:')).map((a) => [a.name, a]));
    const bytes = (name) => { const a = found.get(name); return a ? a.body ?? fs.readFileSync(a.path) : null; };
    const json = (name) => { const b = bytes(name); return b && JSON.parse(b.toString('utf8')); };
    const image = (name, label) => {
      const body = bytes(name);
      if (!body) return null;
      const file = `anh/${task}/${[id ?? 'khac', screen, result.retry, label].join('-').replace(/[^\w-]/g, '_')}.png`;
      fs.mkdirSync(path.dirname(path.join(this.out, file)), { recursive: true });
      fs.writeFileSync(path.join(this.out, file), body);
      return file;
    };
    const steps = [];
    for (let n = 0; found.has(`harness:step:${n}`); n++) steps.push({ ...json(`harness:step:${n}`), image: image(`harness:step:${n}:image`, n + 1) });
    const final = json('harness:final');
    const errors = result.errors.map((e) => plain(e.message ?? e.value));
    this.items.push({
      task: rest.length ? task : null, id, title: test.title, file: [task, ...rest].join('/'), line: test.location.line,
      screen, attempt: result.retry,
      // Test được khai là "phải trượt" mà trượt thì Playwright coi là ổn; ở đây vẫn là trượt.
      status: result.status === 'passed' && test.expectedStatus !== 'passed' ? 'failed' : result.status,
      ms: result.duration, error: errors.join('\n') || null, server: json('harness:reset')?.run ?? null,
      steps, final: final && { ...final, image: image('harness:final:image', 'cuoi') },
    });
    this.noBrowser ??= [];
    // Lỗi mở trình duyệt đến từ chính Playwright. Vết gọi đi qua tệp của repo là kịch bản tự ném lỗi trông giống vậy.
    const evidenceDir = real(path.dirname(this.out)).replaceAll('\\', '/').toLowerCase();
    const fromScript = (e) => `${e.stack ?? ''}\n${e.location?.file ?? ''}`.replaceAll('\\', '/').toLowerCase().includes(`${evidenceDir}/`);
    this.noBrowser.push(result.errors.filter((e) => !fromScript(e)).map((e) => NO_BROWSER.exec(plain(e.message))).find(Boolean) ?? null);
  }

  onEnd() {
    if (!this.out) return;
    // Chỉ khi mọi ví dụ cùng hỏng vì thiếu trình duyệt; còn một ví dụ hỏng vì lý do khác thì phải là đỏ.
    const missing = this.noBrowser?.length && this.noBrowser.every(Boolean) ? this.noBrowser[0] : null;
    fs.mkdirSync(this.out, { recursive: true });
    fs.writeFileSync(path.join(this.out, 'ket-qua.json'), JSON.stringify({
      version: 1,
      run: process.env.HARNESS_EVIDENCE_RUN ?? null,
      tool: this.tool,
      startedAt: new Date(this.started).toISOString(),
      ms: Date.now() - this.started,
      unavailable: missing && `máy này chưa có trình duyệt mà cấu hình chọn${missing[1] ? ` (${missing[1]})` : ''}; bộ khung không tự cài`,
      errors: [...new Set(this.errors)],
      items: this.items,
    }));
  }
}

// Đọc các phần của kho bộ khung (sourceDir). Thiếu phần nào thì báo đúng tên phần đó rồi dừng.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { InitError } from './detect.mjs';

const WORKFLOWS = ['harness-check.yml', 'harness-guard.yml'];
const EXAMPLE = 'examples/typescript';

const lf = (text) => text.replaceAll('\r\n', '\n');
const load = (sourceDir, p) => import(pathToFileURL(path.join(sourceDir, p)).href);

function walk(dir, base = '') {
  return fs.readdirSync(path.join(dir, base), { withFileTypes: true }).flatMap((e) => {
    const p = base ? `${base}/${e.name}` : e.name;
    return e.isDirectory() ? walk(dir, p) : [p];
  }).sort();
}

const names = (v) => (Array.isArray(v) ? v.map((n) => [n, null]) : Object.entries(v ?? {}));

export async function loadKit(sourceDir) {
  const missing = [];
  const text = (p) => {
    const abs = path.join(sourceDir, p);
    if (fs.existsSync(abs)) return lf(fs.readFileSync(abs, 'utf8'));
    missing.push(p);
    return null;
  };
  const need = (p) => { if (!fs.existsSync(path.join(sourceDir, p))) missing.push(p); };

  for (const p of ['core/check.mjs', 'core/rules/expected.mjs', 'init/git-hook.mjs']) need(p);
  const settings = text('templates/settings.json');
  const workflows = WORKFLOWS.map((name) => ({ name, content: text(`templates/workflows/${name}`) }));
  const manifestText = text(`${EXAMPLE}/manifest.json`);
  if (!missing.includes('core/rules/expected.mjs')) {
    for (const id of (await load(sourceDir, 'core/rules/expected.mjs')).EXPECTED_RULES) need(`core/rules/${id}.mjs`);
  }
  const manifest = manifestText && JSON.parse(manifestText);
  for (const p of [...(manifest?.files ?? []), ...(manifest?.evidence.files ?? []), ...(manifest?.heavy.files ?? [])]) need(`${EXAMPLE}/${p}`);
  if (missing.length) throw new InitError(`Kho bộ khung thiếu: ${missing.join(', ')}. Tải lại kho đầy đủ rồi chạy lại; init chưa ghi gì.`);

  const { gitHookOperations, gitHookRemoval } = await load(sourceDir, 'init/git-hook.mjs');
  const { collectViolations } = await load(sourceDir, 'core/rules/boundaries.mjs');
  if (!collectViolations) throw new InitError('core/rules/boundaries.mjs của kho bộ khung không xuất collectViolations.');
  /** Điểm chung của tính năng mẫu, bằng chứng mẫu và mức Nặng mẫu:gói phải có sẵn, gói phải cài, tệp phải chép. */
  const part = (m) => ({
    requires: names(m.requires).map(([n]) => n),
    devDependencies: names(m.devDependencies).map(([name, range]) => ({ name, spec: range ? `${name}@${range}` : name })),
    files: m.files.map((p) => ({ path: p, content: text(`${EXAMPLE}/${p}`) })),
  });
  const { example, command, screens } = manifest.evidence;
  return {
    core: walk(path.join(sourceDir, 'core')).map((p) => ({ path: `harness/${p}`, content: text(`core/${p}`) })),
    settings: JSON.parse(settings),
    workflows,
    gitHookOperations,
    gitHookRemoval,
    example: { feature: manifest.feature, ...part(manifest) },
    evidence: { example, command, screens, ...part(manifest.evidence) },
    heavy: { config: manifest.heavy.config, ...part(manifest.heavy) },
    collectViolations,
  };
}

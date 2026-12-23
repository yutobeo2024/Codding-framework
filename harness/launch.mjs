// --launch: chạy cả --full, chấm từng mục trước khi ra mắt, in ra và dựng ra-mat.html ở gốc repo.
// Thoát 0 chỉ khi cả phần máy và phần chủ dự án đều đủ. Lời của chủ dự án chỉ đọc từ ra-mat.md, máy không ghi thay.
import fs from 'node:fs';
import path from 'node:path';

import { CONFIG_FILE, parseConfig } from './lib/config.mjs';
import { codeVersion, git, listFiles } from './lib/git.mjs';
import { ITEM_IDS, launchItems, LOCKED, OWN_IDS } from './lib/launch-items.mjs';
import { launchPage, STATE, verdicts } from './lib/launch-page.mjs';
import { readWords, WORDS_FILE } from './lib/launch-words.mjs';
import { EXIT } from './lib/report.mjs';
import { EXPECTED_RULES } from './rules/expected.mjs';

const PAGE = 'ra-mat.html';

/** runCheck do check.mjs đưa vào, vì nạp ngược lại tệp đang chạy thì hai bên chờ nhau. audit chỉ để test. */
export async function runLaunch({ root, ci = false, config: configPath = null, base = null, now = new Date(), rulesDir, runCheck, audit }) {
  // Bỏ trang cũ trước mọi việc: lần này mà hỏng giữa chừng thì trang cũ vẫn ghi "đủ điều kiện" cho một bản code khác.
  const page = path.join(root, PAGE);
  if (fs.existsSync(page)) fs.unlinkSync(page);
  const checked = await runCheck({ root, mode: 'full', launch: true, ci, config: configPath, base, now, rulesDir });
  const file = configPath ?? path.join(root, CONFIG_FILE);
  const { config } = fs.existsSync(file) ? parseConfig(fs.readFileSync(file, 'utf8')) : { config: null };
  if (!config) return { text: `${checked.text}\n\nCHƯA ĐƯỢC RA MẮT: ${CONFIG_FILE} chưa dùng được nên chưa chấm mục nào.`, exitCode: EXIT.red };

  const read = (p) => { const abs = path.join(root, p); return fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null; };
  const words = readWords(read(WORDS_FILE), { own: OWN_IDS, items: ITEM_IDS, locked: LOCKED, rules: EXPECTED_RULES, now });
  const version = codeVersion(root, [PAGE]);
  const tracked = listFiles(root, true);
  const items = await launchItems({
    root, config, words, read, audit, now, results: checked.results, exitCode: checked.exitCode, files: listFiles(root), tracked,
  });
  fs.writeFileSync(page, launchPage({ items, problems: words.problems, run: { at: now.toISOString(), ...version } }));

  const { ready, except, lines } = verdicts(items);
  const ignored = git(root, ['check-ignore', '-q', PAGE]).code === 0;
  const unsaved = fs.existsSync(path.join(root, WORDS_FILE))
    && (!tracked.includes(WORDS_FILE) || git(root, ['status', '--porcelain', '--', WORDS_FILE]).stdout.trim() !== '');
  const dirty = [
    ...(unsaved ? [`${WORDS_FILE} có lời chưa commit: lời của chủ dự án chưa vào git thì máy khác không thấy, và mất tệp là mất luôn.`] : []),
    ...(version.dirty ? [`Có ${version.dirty} tệp sửa dở chưa lưu vào bản code này, nên kết luận dưới đây không phải của bản đã commit.`] : []),
  ];
  const text = [
    checked.text, '', 'TRƯỚC KHI RA MẮT',
    ...items.flatMap((i) => [`  ${STATE[i.state]}: ${i.title} [${i.id}]`, ...i.reasons.map((r) => `      ${r.replaceAll('\n', '\n      ')}`)]),
    ...(words.problems.length ? ['', 'Dòng không có tác dụng:', ...words.problems.map((p) => `  - ${WORDS_FILE}:${p.line}: ${p.message}`)] : []),
    ...(ignored ? [] : ['', `Thêm vào .gitignore dòng ${PAGE}: trang này dựng lại mỗi lần chạy, không nên vào kho.`]),
    ...(dirty.length ? ['', ...dirty] : []),
    '', ...lines.map((l) => l.text), `KẾT LUẬN: ${ready ? `đủ điều kiện ra mắt${except}` :'CHƯA ĐƯỢC RA MẮT'}. Trang: ${PAGE}. Không thay tư vấn pháp lý.`,
  ].join('\n');
  return { text, exitCode: ready ? EXIT.green : EXIT.red, items };
}

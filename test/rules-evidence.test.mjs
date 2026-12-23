// Phép kiểm evidence với công cụ chạy giả. Phần mở trình duyệt thật: evidence-real.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { runCheck } from '../core/check.mjs';
import { parseConfig } from '../core/lib/config.mjs';
import { runTree } from '../core/lib/evidence-run.mjs';
import { commitAll, gitIn, gone, tmpDir, write } from './helpers.mjs';
import { EVIDENCE, SPEC, VI_DU, calls, check, evidenceRepo, only, page, replan, results } from './evidence-helpers.mjs';

const MD = 'bang-chung/muon/vi-du.md';
const SCRIPT = 'bang-chung/muon/vi-du.spec.ts';

test('đủ ví dụ, đủ cỡ màn hình, đúng chữ: xanh, trang ghi ĐẠT, in thời gian từng việc', async () => {
  const root = evidenceRepo();
  const r = await check(root);
  assert.equal(r.status, 'ok', r.red);
  assert.match(r.reason, /muon 4\.0 giây/);
  assert.match(page(root), /ĐẠT: 2 trên 2 ví dụ đạt/);
  assert.match(page(root, 'index'), /Mượn thiết bị/);
  assert.deepEqual(calls(root), ['']);
});

test('so chữ do bộ khung làm: kịch bản tự báo đạt mà màn hình cuối thiếu hay có chữ cấm thì vẫn đỏ', async () => {
  const root = evidenceRepo({ plan: { items: results(only('V1', 'may-tinh', { text: 'Có lỗi, thử lại sau' })) } });
  const lost = await check(root);
  assert.equal(lost.status, 'fail');
  assert.match(lost.red, /^bang-chung\/muon\/vi-du\.md:3 V1, may-tinh: "Phải thấy" mà không có: "Máy chiếu, đang mượn"\. Màn hình cuối của Lan có: Có lỗi, thử lại sau$/);
  assert.match(page(root), /KHÔNG ĐẠT: 1 trên 2 ví dụ đạt/);
  replan(root, { items: results(only('K1', 'dien-thoai', { text: 'Chưa mượn gì. MÁY\u00A0chiếu' })) });
  assert.match((await check(root)).red, /^bang-chung\/muon\/vi-du\.md:7 K1, dien-thoai: "Không được thấy" mà lại có: "Máy chiếu"/);
});

test('chữ chỉ có ở bước giữa, không có ở màn hình cuối: đỏ', async () => {
  const steps = [{ say: 'thấy Máy chiếu, đang mượn' }, { say: 'đóng lại' }];
  const root = evidenceRepo({ plan: { items: results(only('V1', 'may-tinh', { text: 'Trang chủ', steps })) } });
  assert.match((await check(root)).red, /V1, may-tinh: "Phải thấy" mà không có/);
});

test('thiếu bằng chứng: thiếu cỡ màn hình, bị bỏ qua, phải chạy lại, trượt, không có màn hình cuối, trang không yên: đỏ', async () => {
  const cases = [
    [only('V1', 'dien-thoai', null), /V1, dien-thoai: không có kết quả/, 'CHƯA ĐỦ BẰNG CHỨNG'],
    [only('V1', 'dien-thoai', { status: 'skipped', final: null }), /V1, dien-thoai: ví dụ bị bỏ qua/, 'CHƯA ĐỦ BẰNG CHỨNG'],
    [only('V1', 'may-tinh', { status: 'failed', error: 'không thấy nút Mượn', final: null }), /V1, may-tinh: kịch bản trượt: không thấy nút Mượn/, 'KHÔNG ĐẠT'],
    [only('V1', 'may-tinh', { final: null }), /V1, may-tinh: không có màn hình cuối/, 'KHÔNG ĐẠT'],
    [only('V1', 'may-tinh', { problem: 'quá 10 giây trang chưa yên' }), /V1, may-tinh: màn hình cuối không dùng được: quá 10 giây trang chưa yên/, 'KHÔNG ĐẠT'],
    [only('V1', 'may-tinh', { noImage: true }), /V1, may-tinh: thiếu ảnh màn hình cuối/, 'CHƯA ĐỦ BẰNG CHỨNG'],
    [only('V1', 'may-tinh', { server: 'lần khác' }), /V1, may-tinh: app vừa xem không phải bản do lần kiểm này bật/, 'CHƯA ĐỦ BẰNG CHỨNG'],
  ];
  const root = evidenceRepo();
  for (const [patch, pattern, verdict] of cases) {
    replan(root, { items: results(patch) });
    const r = await check(root);
    assert.equal(r.status, 'fail');
    assert.match(r.red, pattern);
    assert.equal(r.findings.length, 1, r.red);
    assert.match(page(root), new RegExp(`<title>${verdict}`));
  }
  const retried = results().flatMap((i) => (i.id === 'V1' && i.screen === 'may-tinh' ? [{ ...i, status: 'failed', final: null }, { ...i, attempt: 1 }] : [i]));
  replan(root, { items: retried });
  assert.match((await check(root)).red, /V1, may-tinh: phải chạy lại mới đạt/);
});

test('kết quả cũ: lệnh không ghi gì, hoặc tệp là của lần chạy khác: đỏ, và trang không còn chữ ĐẠT của lần trước', async () => {
  const root = evidenceRepo();
  assert.equal((await check(root)).status, 'ok');
  for (const plan of [{ silent: true, print: 'Error: No tests found' }, { run: 'mã khác' }]) {
    replan(root, plan);
    const r = await check(root);
    assert.match(r.red, /là của lần chạy khác/);
    assert.match(page(root), /<title>CHƯA ĐỦ BẰNG CHỨNG/);
    assert.doesNotMatch(page(root), /tag pass|verdict pass/);
  }
  const fresh = evidenceRepo({ plan: { silent: true, code: 1, print: 'Error: No tests found' } });
  const r = await check(fresh);
  assert.match(r.red, /không ghi kết quả nào[\s\S]*thoát mã 1[\s\S]*No tests found/);
  assert.match(r.findings[0].fix, /HARNESS_EVIDENCE_REPORTER/);
});

test('app không bật được: đỏ một lỗi, in phần cuối log; mọi ví dụ đạt mà lệnh thoát khác 0 cũng đỏ', async () => {
  const root = evidenceRepo({ plan: { items: [], errors: ['Process from config.webServer was not able to start'], print: 'Error: thiếu bảng loans', code: 1 } });
  const r = await check(root);
  assert.equal(r.findings.length, 1, r.red);
  assert.match(r.red, /app không bật được[\s\S]*webServer[\s\S]*thiếu bảng loans/);
  assert.match(page(root), /CHƯA ĐỦ BẰNG CHỨNG: 0 trên 2/);
  replan(root, { code: 1 });
  assert.match((await check(root)).red, /mọi ví dụ đạt nhưng lệnh thoát mã 1/);
});

test('không có trình duyệt: CHƯA KIỂM, không đỏ oan và không xanh giả; trên CI là đỏ', async () => {
  const root = evidenceRepo({ plan: { items: results((i) => ({ ...i, status: 'failed', final: null })), unavailable: 'máy chưa có trình duyệt msedge', code: 1 } });
  const r = await check(root);
  assert.equal(r.status, 'unchecked');
  assert.match(r.reason, /chưa có trình duyệt/);
  assert.match(page(root), /<title>CHƯA ĐỦ BẰNG CHỨNG/);
  assert.equal((await runCheck({ root, mode: 'evidence' })).exitCode, 3);
  assert.equal((await runCheck({ root, mode: 'evidence', ci: true })).exitCode, 1);
});

test('chưa áp dụng: không khai và không có ví dụ; đã khai mà chưa có việc nào', async () => {
  for (const evidence of [null, EVIDENCE]) {
    const root = evidenceRepo({ after: {}, evidence });
    for (const mode of ['fast', 'full', 'evidence']) {
      const r = await check(root, { mode });
      assert.equal(r.status, 'not-applicable');
      assert.match(r.reason, /bằng chứng chạy thật/);
    }
  }
});

test('có ví dụ mà chưa khai evidence: đỏ, chỉ cách bật hai bước', async () => {
  const r = await check(evidenceRepo({ evidence: null }), { mode: 'fast' });
  assert.match(r.red, /^bang-chung\/muon\/vi-du\.md .*chưa khai evidence/);
  assert.match(r.findings[0].fix, /hai bước[\s\S]*"evidence"[\s\S]*nhánh gốc/);
});

test('CI dùng harness.json của nhánh gốc: PR đầu chỉ khai thì xanh; PR vừa khai vừa thêm việc thì đỏ', async () => {
  const atBase = parseConfig(JSON.stringify({ version: '1.0.0', profile: 'none', packages: [], mainBranches: ['main'] })).config;
  assert.equal((await check(evidenceRepo({ after: {} }), { config: atBase })).status, 'not-applicable');
  assert.match((await check(evidenceRepo(), { config: atBase })).red, /chưa khai evidence/);
});

test('--fast: chỉ xét phần tĩnh, không gọi lệnh nào; sai tĩnh thì --full cũng không chạy và trang ghi chưa đủ', async () => {
  const root = evidenceRepo();
  const r = await check(root, { mode: 'fast' });
  assert.equal(r.status, 'deferred');
  assert.deepEqual(calls(root), []);
  assert.equal((await check(root)).status, 'ok');
  write(root, { [MD]: VI_DU.replace('- Phải thấy: "Máy', '- Phải thấy "Máy') });
  for (const mode of ['fast', 'full']) assert.match((await check(root, { mode })).red, /^bang-chung\/muon\/vi-du\.md:5 dòng so sai dạng/);
  assert.equal(calls(root).length, 1);
  assert.match(page(root), /<title>CHƯA ĐỦ BẰNG CHỨNG/);
  assert.match(page(root), /dòng so sai dạng/);
});

test('phần tĩnh: thiếu vi-du.md, thiếu kịch bản, giả lập mạng, reuseExistingServer, đặt sai chỗ, bị .gitignore: đỏ', async () => {
  const red = async (after, extra) => (await check(evidenceRepo({ after, ...extra }), { mode: 'fast' })).red;
  assert.match(await red({ [SCRIPT]: SPEC }), /bang-chung\/muon .*không có vi-du\.md/);
  assert.match(await red({ [MD]: VI_DU }), /V1 chưa có test[\s\S]*K1 chưa có test/);
  assert.match(await red({ [MD]: VI_DU, [SCRIPT]: SPEC.replace('=> {}', "=> { page.route('x', f); }") }), /vi-du\.spec\.ts:2 giả lập mạng/);
  const good = { [MD]: VI_DU, [SCRIPT]: SPEC };
  assert.match(await red({ ...good, 'playwright.config.ts': 'export default {\n  webServer: { reuseExistingServer: !process.env.CI } };\n' }), /playwright\.config\.ts:2 .*reuseExistingServer/);
  assert.equal(await red({ ...good, 'playwright.config.ts': '// không dùng reuseExistingServer\nexport default {};\n' }), '');
  assert.match(await red({ ...good, 'bang-chung/vi-du.md': VI_DU }), /bang-chung\/vi-du\.md tệp ví dụ phải là/);
  assert.match(await red({ ...good, 'bang-chung/tra/Ví dụ.md': VI_DU }), /Ví dụ\.md tệp ví dụ phải là/);
  assert.match(await red({ 'bang-chung/Mượn/vi-du.md': VI_DU, 'bang-chung/Mượn/a.spec.ts': SPEC }), /tên việc chỉ gồm/);
  assert.match(await red(good, { evidence: { ...EVIDENCE, dir: 'bang-chugn' } }), /nằm ngoài thư mục đã khai/);
  assert.match(await red(good, { before: { '.gitignore': 'bang-chung/\ngia.json\nda-goi.txt\n' } }), /\.gitignore nên không vào kho/);
});

const TWO = {
  [MD]: VI_DU, [SCRIPT]: SPEC,
  'bang-chung/muon-dai/vi-du.md': VI_DU.replace('# Mượn', '# Mượn dài'), 'bang-chung/muon-dai/a.spec.ts': SPEC,
};

test('chỉ một việc: truyền đường dẫn có "/" cuối, không xét việc khác; tên không có là đỏ', async () => {
  const root = evidenceRepo({ after: TWO, plan: { items: [...results(), ...results((i) => ({ ...i, text: 'sai' }), { task: 'muon-dai' })] } });
  const one = await check(root, { mode: 'evidence', task: 'muon' });
  assert.equal(one.status, 'ok', one.red);
  assert.deepEqual(calls(root), ['bang-chung/muon/']);
  assert.ok(!fs.existsSync(path.join(root, 'bang-chung/ket-qua/muon-dai.html')));
  assert.match((await check(root, { mode: 'evidence', task: 'muon-d' })).red, /không có việc "muon-d"; đang có: muon, muon-dai/);
  assert.equal(calls(root).length, 1, 'tên sai thì không chạy gì');
  const all = await check(root);
  assert.equal(all.findings.length, 4, all.red);
  assert.ok(all.findings.every((f) => f.file === 'bang-chung/muon-dai/vi-du.md'));
  assert.match(page(root), /<title>ĐẠT/);
  assert.match(page(root, 'muon-dai'), /<title>KHÔNG ĐẠT/);
  write(root, { 'bang-chung/muon-dai/vi-du.md': 'hỏng' });
  assert.equal((await check(root, { mode: 'evidence', task: 'muon' })).status, 'ok', 'việc khác đang viết dở không chặn việc này');
});

test('so với mốc: ví dụ bị xóa, dòng so bị đổi thì check in ra và trang hiện cả lời cũ lẫn mới', async () => {
  const before = { [MD]: `${VI_DU}\n## V2. Trả thiết bị\nLời cũ của V2.\n`, [SCRIPT]: `${SPEC}test('V2 Trả', async () => {});\n` };
  const root = evidenceRepo({ before, after: { [MD]: VI_DU.replace('"Máy chiếu, đang mượn"', '"đang mượn"'), [SCRIPT]: SPEC } });
  const r = await check(root);
  assert.equal(r.status, 'ok', r.red);
  const notes = r.notes.map((n) => n.message).join('\n');
  assert.match(notes, /V2: ví dụ bị xóa/);
  assert.match(notes, /V1: dòng so bị đổi: bỏ Phải thấy: "Máy chiếu, đang mượn"; thêm Phải thấy: "đang mượn"/);
  const html = page(root);
  assert.match(html, /Cần anh xem[\s\S]*V2[\s\S]*Lời cũ của V2\.[\s\S]*<h2>Ví dụ/);
  assert.match(html, /Trước[\s\S]*Máy chiếu, đang mượn[\s\S]*Bây giờ/);
  assert.match((await check(root, { mode: 'fast' })).notes.map((n) => n.message).join('\n'), /V2: ví dụ bị xóa/);
});

test('kịch bản của ví dụ đã có bị sửa mà lời ví dụ không đổi: nhắc người xem; chỉ thêm ví dụ mới hay đổi chú thích thì không', async () => {
  const before = { [MD]: VI_DU, [SCRIPT]: SPEC };
  const edited = evidenceRepo({ before, after: { [SCRIPT]: SPEC.replace("'V1 Mượn', async () => {}", "'V1 Mượn', async () => { await bamThem(); }") } });
  const r = await check(edited);
  assert.match(r.notes.map((n) => `${n.file} ${n.message}`).join('\n'), /vi-du\.spec\.ts V1: kịch bản bị sửa so với bản trước, lời ví dụ giữ nguyên/);
  assert.match(page(edited), /Cần anh xem[\s\S]*V1: kịch bản bị sửa[\s\S]*<h2>Ví dụ/);
  assert.doesNotMatch(page(edited), /K1: kịch bản bị sửa/);
  const harmless = evidenceRepo({ before, after: { [SCRIPT]: `// chú thích mới\n${SPEC.replace('async () => {});', 'async () => {\n  // ghi thêm\n});')}` } });
  assert.deepEqual((await check(harmless)).notes, []);
});

test('chữ bị cắt khỏi mắt người trên màn hình cuối: không đỏ, nhưng trang nói rõ chứ không chỉ ghi "có trên màn hình"', async () => {
  const items = results(only('V1', 'dien-thoai', { final: { who: 'Lan', text: 'Tôi đang mượn\nMáy chiếu, đang mượn', problem: null, image: 'anh/x.png', clipped: ['Máy chiếu, đang mượn'] } }));
  const root = evidenceRepo();
  replan(root, { items, extraImage: 'anh/x.png' });
  const r = await check(root);
  assert.equal(r.status, 'ok', r.red);
  assert.match(page(root), /Cần anh xem[\s\S]*V1, Điện thoại: chữ bị cắt[^<]*Máy chiếu, đang mượn[\s\S]*<h2>Ví dụ/);
  assert.match(r.notes.map((n) => n.message).join('\n'), /V1, dien-thoai: chữ bị cắt/);
});

test('không đổi ví dụ: mục "Cần anh xem" không hiện; việc mới thì ghi không có bản trước; xóa cả việc thì nhắc', async () => {
  const files = { [MD]: VI_DU, [SCRIPT]: SPEC };
  const root = evidenceRepo({ before: files, after: {} });
  assert.equal((await check(root)).notes.length, 0);
  assert.doesNotMatch(page(root), /Cần anh xem/);
  const fresh = evidenceRepo();
  await check(fresh);
  assert.match(page(fresh), /Cần anh xem[\s\S]*chưa có bản trước để so/);
  const gone = evidenceRepo({ before: files, after: {} });
  fs.unlinkSync(path.join(gone, MD));
  fs.unlinkSync(path.join(gone, SCRIPT));
  const r = await check(gone);
  assert.equal(r.status, 'not-applicable');
  assert.match(r.notes[0].message, /cả việc bị xóa cùng 2 ví dụ/);
});

test('bước hỏng mà kịch bản nuốt lỗi: KHÔNG ĐẠT dù màn hình cuối đủ chữ', async () => {
  const steps = [{ say: 'mở trang' }, { say: 'bấm Gia hạn', ok: false, error: 'locator.click: Timeout 500ms exceeded.' }];
  const root = evidenceRepo({ plan: { items: results(only('V1', 'dien-thoai', { steps })) } });
  const r = await check(root);
  assert.match(r.red, /V1, dien-thoai: bước 2 hỏng mà kịch bản vẫn đi tiếp \(Lan: bấm Gia hạn\): locator\.click: Timeout 500ms/);
  assert.equal(r.findings.length, 1, r.red);
  assert.match(page(root), /<title>KHÔNG ĐẠT/);
});

test('điều cấm nằm ngoài chữ của trang: trong khung nhúng là đỏ; ở cửa sổ khác hay hộp thoại thì nhắc người xem', async () => {
  const final = (outside) => ({ final: { who: 'Minh', text: 'Chưa mượn gì.', problem: null, image: 'anh/x.png', outside } });
  const root = evidenceRepo({ before: { [MD]: VI_DU, [SCRIPT]: SPEC }, after: {} });
  const run = (outside) => { replan(root, { items: results(only('K1', 'may-tinh', final(outside))), extraImage: 'anh/x.png' }); return check(root); };
  assert.match((await run([{ where: 'khung nhúng', text: 'MÁY chiếu' }])).red, /K1, may-tinh: "Không được thấy" mà lại có trong khung nhúng: "Máy chiếu"/);
  for (const where of ['cửa sổ khác', 'hộp thoại']) {
    const r = await run([{ where, text: 'Máy chiếu của Lan' }]);
    assert.equal(r.status, 'ok', r.red);
    assert.match(r.notes.map((n) => n.message).join('\n'), new RegExp(`K1, may-tinh: điều không được thấy có ở ${where}: "Máy chiếu"`));
    assert.match(page(root), new RegExp(`Cần anh xem[\\s\\S]*K1, Máy tính: điều không được thấy có ở ${where}`));
  }
  assert.deepEqual((await run([{ where: 'hộp thoại', text: 'Trả thiết bị?' }])).notes, [], 'hộp thoại không có chữ cấm thì không nhắc');
});

test('chữ bị cắt ở một chỗ mà còn hiện đủ ở chỗ khác: không nhắc', async () => {
  const text = 'Máy chiếu, đang mượn\nTôi đang mượn\nMáy chiếu, đang mượn';
  const root = evidenceRepo({ before: { [MD]: VI_DU, [SCRIPT]: SPEC }, after: {} });
  replan(root, { items: results(only('V1', 'may-tinh', { final: { who: 'Lan', text, problem: null, image: 'anh/x.png', clipped: ['Máy chiếu, đang mượn'] } })), extraImage: 'anh/x.png' });
  assert.deepEqual((await check(root)).notes, []);
});

test('cỡ thật của màn hình hiện cạnh ảnh, để người thấy "điện thoại" mà rộng như máy tính', async () => {
  const root = evidenceRepo();
  replan(root, { items: results(only('V1', 'dien-thoai', { final: { who: 'Lan', text: 'Máy chiếu, đang mượn', problem: null, image: 'anh/x.png', size: { width: 1280, height: 800 } } })), extraImage: 'anh/x.png' });
  await check(root);
  assert.match(page(root), /<h2>Điện thoại<\/h2>[\s\S]*màn hình 1280×800/);
});

test('lời mở đầu bị đổi: lên "Cần anh xem" kèm lời cũ và mới', async () => {
  const old = VI_DU.replace('# Mượn thiết bị\n', '# Mượn thiết bị\nAi cũng chỉ thấy lượt của mình.\n');
  const root = evidenceRepo({ before: { [MD]: old, [SCRIPT]: SPEC }, after: { [MD]: old.replace('Ai cũng', 'Trừ thủ kho, ai cũng') } });
  const r = await check(root);
  assert.equal(r.status, 'ok', r.red);
  assert.match(r.notes.map((n) => n.message).join('\n'), /Lời mở đầu: tên việc hoặc lời mở đầu bị đổi/);
  assert.match(page(root), /Cần anh xem[\s\S]*Ai cũng chỉ thấy[\s\S]*Trừ thủ kho[\s\S]*<h2>Ví dụ/);
});

test('vi-du.md bị dời ra ngoài thư mục bằng chứng: coi như việc bị xóa, check và trang mục lục đều nói', async () => {
  const other = { 'bang-chung/tra/vi-du.md': VI_DU.replace('# Mượn', '# Trả'), 'bang-chung/tra/a.spec.ts': SPEC };
  const root = evidenceRepo({ before: { [MD]: VI_DU, [SCRIPT]: SPEC, ...other }, after: {} });
  assert.equal((await check(root, { mode: 'evidence', task: 'muon' })).status, 'ok');
  fs.mkdirSync(path.join(root, 'ghi-chu'));
  fs.renameSync(path.join(root, MD), path.join(root, 'ghi-chu/vi-du.txt'));
  fs.unlinkSync(path.join(root, SCRIPT));
  gitIn(root, 'add', '-A');
  replan(root, { items: results((i) => i, { task: 'tra' }) });
  const r = await check(root);
  assert.equal(r.status, 'ok', r.red);
  assert.match(r.notes.map((n) => `${n.file} ${n.message}`).join('\n'), /bang-chung\/muon\/vi-du\.md cả việc bị xóa cùng 2 ví dụ/);
  assert.match(page(root, 'index'), /Cần anh xem[\s\S]*muon[\s\S]*cả việc bị xóa cùng 2 ví dụ/);
  assert.ok(!fs.existsSync(path.join(root, 'bang-chung/ket-qua/muon.html')), 'trang cũ của việc đã mất không được nằm lại với chữ ĐẠT');
});

test('không chạy được lần nào vì cấu hình hỏng hay không còn việc: trang cũ không được nằm lại', async () => {
  const breaks = [
    (root) => write(root, { 'harness.json': '{ hỏng' }),
    (root) => write(root, { 'harness.json': JSON.stringify({ version: '1.0.0', profile: 'none', packages: [], mainBranches: ['main'] }) }),
    (root) => { for (const f of [MD, SCRIPT]) fs.unlinkSync(path.join(root, f)); },
  ];
  for (const breakIt of breaks) {
    const root = evidenceRepo();
    assert.equal((await check(root)).status, 'ok');
    breakIt(root);
    await runCheck({ root, mode: 'fast' });
    assert.ok(fs.existsSync(path.join(root, 'bang-chung/ket-qua/muon.html')), '--fast không đụng tới trang');
    await runCheck({ root, mode: 'evidence' });
    assert.deepEqual(fs.readdirSync(path.join(root, 'bang-chung/ket-qua')).filter((f) => f.endsWith('.html')), []);
  }
});

test('tên tệp ví dụ sai hoa thường: báo sai tên ở đúng việc đó, không báo nhầm .gitignore cho mọi việc', async () => {
  const root = evidenceRepo({ after: { [MD]: VI_DU, [SCRIPT]: SPEC, 'bang-chung/tra/Vi-Du.md': VI_DU } });
  const r = await check(root, { mode: 'fast' });
  assert.match(r.red, /bang-chung\/tra\/Vi-Du\.md tệp ví dụ phải là/);
  assert.doesNotMatch(r.red, /gitignore/);
  assert.equal((await check(root, { mode: 'evidence', task: 'muon' })).status, 'ok');
});

// Trước đây đổi tên việc không được nhắc gì. Phép đo lát 2 cho thấy người duyệt không biết trang nào thay trang nào.
test('đổi tên thư mục việc: vẫn so được với bản trước, và nói rõ tên cũ', async () => {
  const root = evidenceRepo({ before: { [MD]: VI_DU, [SCRIPT]: SPEC }, after: {} });
  fs.renameSync(path.join(root, 'bang-chung/muon'), path.join(root, 'bang-chung/muon-moi'));
  commitAll(root);
  replan(root, { items: results((i) => i, { task: 'muon-moi' }) });
  const r = await check(root);
  assert.equal(r.status, 'ok', r.red);
  assert.deepEqual(r.notes.map((n) => n.message), ['việc này trước đây tên là muon']);
  assert.match(page(root, 'muon-moi'), /Cần anh xem[\s\S]*trước đây tên là muon/);
  assert.doesNotMatch(page(root, 'muon-moi'), /Ví dụ bị sửa|chưa có bản trước/);
});

test('trang: ví dụ không có kết quả vẫn hiện; có bước làm hộ, tệp sửa dở, người soát thì ghi rõ', async () => {
  const spec = SPEC.replace("'V1 Mượn', async () => {}", "'V1 Mượn', async ({ page }) => { await page.request.post('/api/loans'); await page.context().addCookies([]); }");
  const root = evidenceRepo({ before: { [MD]: VI_DU, [SCRIPT]: spec }, after: {}, plan: { items: results((i) => (i.id === 'K1' ? null : i)) } });
  await check(root);
  let html = page(root);
  assert.match(html, /CHƯA ĐỦ BẰNG CHỨNG: 1 trên 2 ví dụ đạt/);
  assert.match(html, /K1\. Không được: thấy lượt mượn của người khác[\s\S]*không có kết quả/);
  assert.match(html, /Cần anh xem[\s\S]*V1 có bước làm hộ: gọi thẳng API thay cho bước bấm\./);
  assert.match(html, /Lưu ý: đăng nhập sẵn bằng phiên/);
  assert.match(html, /Không có tệp sửa dở/);
  assert.match(html, new RegExp(`bản code ${gitIn(root, 'rev-parse', '--short', 'HEAD')}`));
  assert.match(html, /Chưa có người soát/);
  write(root, { 'bang-chung/muon/soat.md': 'Đã thử <b>hai</b> luồng kề.\nKhông thấy lỗi.', 'a.txt': 'dở' });
  await check(root);
  html = page(root);
  assert.match(html, /Có 2 tệp sửa dở/);
  assert.match(html, /Đã thử &#60;b&#62;hai&#60;\/b&#62; luồng kề\.\nKhông thấy lỗi\./);
});

test('trang: ngay dưới kết luận nói có ai soát chưa, và ĐẠT chỉ tính ví dụ đã viết; ảnh bước đủ lớn để đọc', async () => {
  const root = evidenceRepo({ plan: { items: results((i) => ({ ...i, steps: [{ say: 'bấm Mượn' }] })) } });
  const top = async () => { await check(root); return page(root).split('Chạy lúc')[0]; };
  assert.match(await top(), /ĐẠT: 2 trên 2[\s\S]*Chỉ tính các ví dụ đã viết\. Điều chưa có ví dụ thì máy chưa kiểm\.[\s\S]*Chưa có người soát/);
  assert.match(page(root), /class="steps wide"/);
  write(root, { 'bang-chung/muon/soat.md': 'Không thấy lỗi.' });
  assert.match(await top(), /<a href="#nguoi-soat">/);
  assert.doesNotMatch(page(root), /Chưa có người soát/);
  replan(root, { items: results(only('V1', 'may-tinh', { text: 'Trang chủ' })) });
  assert.doesNotMatch(await top(), /Chỉ tính các ví dụ đã viết/);
  const phone = evidenceRepo({ evidence: { ...EVIDENCE, screens: ['dien-thoai'] }, plan: { items: results((i) => (i.screen === 'dien-thoai' ? { ...i, steps: [{ say: 'bấm Mượn' }] } : null)) } });
  await check(phone);
  assert.match(page(phone), /class="steps"/);
});

test('trang của việc Nặng: hiện nguyên văn báo cáo soát đang có hiệu lực; báo cáo sai mã thì ghi là soát bản cũ', async () => {
  const root = evidenceRepo({ before: { 'harness.json': { version: '1.0.0', profile: 'none', packages: [], mainBranches: ['main'], evidence: EVIDENCE, heavy: { paths: ['src/**'] } } } });
  write(root, { 'src/tien.ts': 'export const FEE = 5;\n' });
  const text = (id) => `Mã nội dung: ${id}\n\nĐã thử <b>hai</b> luồng kề.\n\n## Tệp Nặng chưa xem\nKhông có\n`;
  write(root, { 'soat/viec.md': text('0000000000000000') });
  await check(root);
  assert.match(page(root), /soat\/viec\.md<\/a>: là soát bản cũ[\s\S]*Chạy lúc[\s\S]*Đã thử &#60;b&#62;hai/);
  const id = /mã của bản này là ([0-9a-f]{16})/.exec(page(root))[1];
  write(root, { 'soat/viec.md': text(id) });
  await check(root);
  assert.doesNotMatch(page(root), /soát bản cũ/);
  assert.match(page(root), /href="#nguoi-soat">soat\/viec\.md<\/a>[\s\S]*không biết người soát có độc lập[\s\S]*Chạy lúc[\s\S]*Đã thử &#60;b&#62;hai/);
});

test('trang: tự đủ, không gọi mạng, không vỡ vì ký tự HTML; ví dụ không có dòng so thì nói anh xem ảnh', async () => {
  const evil = '<script>alert("x")</script> & \'q\'';
  const md = VI_DU.replace('# Mượn thiết bị', `# Mượn ${evil}`).replace('Khi Lan bấm Mượn', `Khi ${evil}`).replace('- Phải thấy: "Máy chiếu, đang mượn"\n', '');
  const steps = [{ who: 'Lan', say: `bấm ${evil}` }];
  const root = evidenceRepo({ after: { [MD]: md, [SCRIPT]: SPEC }, plan: { items: results((i) => ({ ...i, steps })) } });
  const r = await check(root);
  assert.equal(r.status, 'ok', r.red);
  const html = page(root);
  assert.doesNotMatch(html, /<script/i);
  assert.doesNotMatch(html, /\b(?:src|href)="(?!data:|#)/);
  assert.equal(html.match(/<img /g).length, 2 * 2 + 2, 'hai ví dụ: ảnh bước và ảnh cuối ở máy tính, ảnh cuối ở điện thoại');
  assert.match(html, /V1: máy không so được, anh xem ảnh/);
});

test('chạy quá giờ thì dừng cả cây tiến trình mình bật', async () => {
  const dir = tmpDir('qua-gio');
  write(dir, {
    'con.mjs': "import fs from 'node:fs'; fs.writeFileSync('pid.txt', String(process.pid)); setInterval(() => {}, 1000);",
    'cha.mjs': "import { spawn } from 'node:child_process'; console.log('đã bật'); spawn(process.execPath, ['con.mjs'], { stdio: 'ignore' }); setInterval(() => {}, 1000);",
  });
  const r = await runTree('node cha.mjs', { cwd: dir, env: process.env, timeoutMs: 2500 });
  assert.equal(r.timedOut, true);
  assert.match(r.output, /đã bật/);
  const pid = Number(fs.readFileSync(path.join(dir, 'pid.txt'), 'utf8'));
  assert.ok(await gone(pid), 'tiến trình cháu phải bị dừng theo');
});

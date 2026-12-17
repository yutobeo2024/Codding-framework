#!/usr/bin/env node
// Phần "tep-canh-gac" trên CI: PR có đổi tệp canh gác thì đỏ, để người phải tự xem rồi tự bấm gộp.
// Chạy từ bản ở nhánh mặc định, chỉ hỏi GitHub qua API, không tải và không chạy code của PR.
// Mọi thứ lấy từ PR (tên tệp, nội dung package.json) chỉ là dữ liệu để so và in.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { matchAny } from '../lib/glob.mjs';
import { GUARD_PATTERNS } from '../lib/guard-patterns.mjs';

const PAGE = 100;

/** Tên tệp do PR đặt: bỏ ký tự điều khiển để không chen được lệnh "::…" của GitHub Actions vào log. */
const safe = (name) => String(name).replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, '?').replaceAll('##[', '##(');

function scriptsOf(text) {
  return text === null ? {} : JSON.parse(text).scripts ?? {};
}

/** Tên các lệnh trong mục scripts khác nhau giữa hai bản package.json. null nghĩa là không có tệp. */
export function changedScripts(before, after) {
  const a = scriptsOf(before);
  const b = scriptsOf(after);
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]);
}

/**
 * files: [{ filename, previous_filename? }] như API trả. readBase, readHead: (đường dẫn) → nội dung hoặc null.
 * Trả danh sách câu mô tả từng chỗ chạm; rỗng là không đụng tệp canh gác.
 */
export async function guardFindings({ files, readBase, readHead, patterns = GUARD_PATTERNS }) {
  const out = [];
  for (const { filename, previous_filename: old } of files) {
    const names = [...new Set([old, filename])].filter(Boolean);
    // So tên đã làm sạch: mẫu "harness/**" của glob.mjs không khớp tên có ký tự xuống dòng.
    if (names.some((n) => matchAny(safe(n), patterns))) {
      out.push(names.map(safe).join(' → '));
    } else if (names.some((n) => path.posix.basename(n) === 'package.json')) {
      const isPackage = (n) => path.posix.basename(n) === 'package.json';
      const before = isPackage(old ?? filename) ? await readBase(old ?? filename) : null;
      const after = isPackage(filename) ? await readHead(filename) : null;
      let scripts;
      try { scripts = changedScripts(before, after); } catch { scripts = null; }
      if (scripts === null) out.push(`${safe(filename)}: không đọc được mục scripts`);
      else if (scripts.length) out.push(`${safe(filename)}, mục scripts: ${scripts.map(safe).join(', ')}`);
    }
  }
  return out;
}

async function callApi(url, token, accept) {
  const res = await fetch(url, { headers: { authorization: `Bearer ${token}`, accept, 'x-github-api-version': '2022-11-28' } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GitHub API trả mã ${res.status}`);
  return res;
}

/** event: nội dung sự kiện pull_request_target. request(url, accept) trả chuỗi, hoặc null khi 404. */
export async function checkPullRequest({ event, apiUrl, request }) {
  const pr = event.pull_request;
  const repo = `${apiUrl}/repos/${event.repository.full_name}`;
  const json = async (url) => {
    const text = await request(url, 'application/vnd.github+json');
    if (text === null) throw new Error('GitHub API không thấy PR này');
    return JSON.parse(text);
  };
  const files = [];
  for (let page = 1; files.length < pr.changed_files; page++) {
    const batch = await json(`${repo}/pulls/${pr.number}/files?per_page=${PAGE}&page=${page}`);
    files.push(...batch);
    if (batch.length < PAGE) break;
  }
  if (files.length < pr.changed_files) {
    throw new Error(`GitHub chỉ cho xem ${files.length} trên ${pr.changed_files} tệp bị đổi, không đủ để kết luận`);
  }
  // So với điểm rẽ, giống danh sách tệp ở trên, để thay đổi của người khác ở nhánh gốc không bị tính vào PR.
  const { merge_base_commit: base } = await json(`${repo}/compare/${pr.base.sha}...${pr.head.sha}?per_page=1`);
  const read = (sha) => (file) => request(
    `${repo}/contents/${file.split('/').map(encodeURIComponent).join('/')}?ref=${sha}`, 'application/vnd.github.raw+json',
  );
  return guardFindings({ files, readBase: read(base.sha), readHead: read(pr.head.sha) });
}

async function main() {
  const token = process.env.GITHUB_TOKEN;
  if (!token || !process.env.GITHUB_EVENT_PATH) throw new Error('thiếu GITHUB_TOKEN hoặc GITHUB_EVENT_PATH');
  const event = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  const request = async (url, accept) => (await callApi(url, token, accept))?.text() ?? null;
  const findings = await checkPullRequest({ event, apiUrl: process.env.GITHUB_API_URL ?? 'https://api.github.com', request });
  if (!findings.length) { console.log('XANH: PR này không đổi tệp canh gác.'); return; }
  console.log([
    `::error::PR này đổi ${findings.length} tệp canh gác. Đây không phải lỗi: người duyệt cần tự xem rồi tự bấm gộp.`,
    'Tệp canh gác quyết định phép kiểm chặt hay lỏng. Các chỗ bị đổi:',
    ...findings.map((f) => `  - ${f}`),
    'Không có nút hay nhãn nào để gỡ dấu đỏ này.',
  ].join('\n'));
  process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await main(); } catch (e) {
    console.log(`::error::Không kiểm được tệp canh gác (${safe(e.message)}). Người duyệt cần tự xem danh sách tệp bị đổi.`);
    process.exitCode = 1;
  }
}

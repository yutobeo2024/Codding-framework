#!/usr/bin/env node
// Hook PreToolUse cho Bash và PowerShell. Chặn: git push vào nhánh chính, ép đẩy, xóa nhánh; git commit bỏ qua bước kiểm.
// Mã thoát 2 là chặn, lời ở stderr được đưa lại cho agent. Lỗi bất kỳ cũng chặn, không cho qua.
// Đây là lưới đỡ lỗi vô ý, không phải tường: xem "Lối lách đã biết" ở test/manual/permissions.md của kho bộ khung.
import fs from 'node:fs';

const ADVICE = {
  'git push': 'Hãy đẩy lên nhánh riêng (git push -u origin <tên-nhánh>) rồi mở PR. Việc này cần thật thì để chủ dự án tự chạy.',
  'git commit': 'Hãy sửa điều mà bước kiểm báo rồi commit bình thường. Cần bỏ qua thật thì để chủ dự án tự chạy.',
  'git config': 'Đọc thì dùng git config --get core.hooksPath. Cần đổi thật thì để chủ dự án tự chạy.',
};

function block(reason, action = null) {
  process.stderr.write(`ĐÃ CHẶN${action ? ` ${action}` : ''}: ${reason}.\n${action ? `${ADVICE[action]}\n` : ''}`);
  process.exitCode = 2;
}

async function main() {
  let input;
  try { input = JSON.parse(fs.readFileSync(0, 'utf8')); } catch { return block('đầu vào của hook không phải JSON hợp lệ nên không biết lệnh làm gì'); }
  const command = input?.tool_input?.command;
  if (typeof command !== 'string') return block('đầu vào của hook thiếu câu lệnh');
  // Lệnh PowerShell mã hóa (-EncodedCommand) không lộ chữ git nên phải xét tiếp.
  if (!/git|\s-e\w*\s/i.test(command)) return undefined;

  const { judgeCommand } = await import('../lib/push-target.mjs');
  const projectDir = process.env.CLAUDE_PROJECT_DIR || null;
  const { action, reason } = judgeCommand(command, {
    cwd: input.cwd || projectDir || process.cwd(),
    powershell: input.tool_name === 'PowerShell',
    projectDir,
  });
  return reason ? block(reason, action) : undefined;
}

try { await main(); } catch (e) { block(e.message); }

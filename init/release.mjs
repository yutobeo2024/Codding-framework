// Phần sao lưu khi cài: không tự khai, chỉ nhắc và nêu điều phải hỏi chủ dự án.
const CLIENTS = ['pg', 'postgres'];

/** Lưu ý in cho người dùng. Chỉ khi repo có Postgres mà chưa khai release.backup. */
export function releaseNotes({ facts, config }) {
  if (config.release?.backup) return [];
  if (!facts.packages.some((p) => CLIENTS.some((name) => p.deps[name]))) return [];
  return ['Sao lưu: repo có Postgres mà chưa khai. Hỏi chủ dự án hai câu: máy chủ hỏng thì chịu mất tối đa bao nhiêu dữ liệu (mặc định 1 ngày), và ngừng tối đa bao lâu (mặc định 4 giờ). '
    + 'Rồi thêm "release": { "backup": { "maxAgeHours": 26, "maxDownHours": 4 }, "files": ["<thư mục tệp người dùng tải lên>"] } vào harness.json; không có tệp tải lên thì bỏ files. '
    + 'Máy chủ và nơi giữ kho cần Docker, kho phải đứng tên chủ dự án. Khóa và địa chỉ để ở tệp riêng trên từng máy, cách làm ở mục "Sao lưu và khôi phục" của docs/v1-contract.md trong kho bộ khung.'];
}

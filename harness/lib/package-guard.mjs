// Phần của package.json có thể nới phép kiểm: lệnh, cấu hình công cụ, và gói bị tráo nguồn.
// Thêm, bớt, nâng phiên bản thư viện bình thường thì không tính, vì đó là việc hằng ngày.
const CONFIG_KEYS = ['overrides', 'resolutions', 'pnpm', 'workspaces', 'jest', 'vitest', 'eslintConfig', 'eslintIgnore', 'prettier', 'babel'];
const DEPENDENCY_KEYS = ['dependencies', 'devDependencies', 'optionalDependencies'];

/** Nguồn không phải bản phát hành bình thường: npm:goi-khac, file:, link:, git, URL, nguoi/kho. */
const oddSource = (spec) => /[:/]/.test(spec) && !/^(workspace|catalog):/.test(spec);

/** text là null khi không có tệp. JSON hỏng thì ném lỗi, để bên gọi báo người xem. */
export function guardedParts(text) {
  const json = text === null ? {} : JSON.parse(text);
  if (json === null || typeof json !== 'object' || Array.isArray(json)) throw new Error('package.json không phải đối tượng JSON');
  const odd = DEPENDENCY_KEYS.flatMap((k) => Object.entries(json[k] ?? {})).filter(([, spec]) => oddSource(String(spec)));
  return {
    scripts: json.scripts ?? {},
    ...Object.fromEntries(CONFIG_KEYS.filter((k) => json[k] !== undefined).map((k) => [k, json[k]])),
    ...(odd.length ? { 'nguồn gói': Object.fromEntries(odd) } : {}),
  };
}

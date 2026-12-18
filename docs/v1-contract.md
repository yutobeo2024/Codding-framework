# Hợp đồng giữa các phần của bộ khung 1.0

Dành cho người viết từng phần. Phần lõi (`core/lib/`, `core/check.mjs`, `core/rules/expected.mjs`, `test/helpers.mjs`) đã có test; cần đổi thì báo người điều phối, không tự sửa.

## Thư mục
| Ở kho này | Cài vào repo đích |
|---|---|
| `core/` | `harness/` (chép nguyên thư mục) |
| `templates/` | `.claude/settings.json`, `.github/workflows/`, git hook, đoạn trong CLAUDE.md |
| `examples/typescript/` | tính năng mẫu cho repo mới |
| `init/` | không chép; chạy từ kho này |

## Một luật
Mỗi luật một tệp `core/rules/<id>.mjs`, `id` lấy trong `expected.mjs`, tối đa 400 dòng. Phần phụ đặt ở `core/lib/<tên>.mjs` riêng, không sửa tệp lib có sẵn.

```js
export default {
  id: 'max-lines',
  title: 'Độ dài tệp',          // tiếng Việt, người không đọc code hiểu được
  modes: ['fast', 'full'],
  async run(ctx) {
    return { status, reason, findings, notes };
  },
};
```

| Trả về | Nghĩa |
|---|---|
| `status` | `ok`, `fail`, `unchecked` (thiếu công cụ), `not-applicable` (repo không khai), `deferred` (chỉ ở `fast`: việc để dành cho `full`). Giá trị khác là đỏ |
| `reason` | Bắt buộc với `unchecked`, `deferred` và `not-applicable`: một câu ngắn |
| `findings[]` | `{ file, line, message, fix, amount }`. `status` là `fail` khi và chỉ khi có phần tử. `fix` nói cách sửa đúng |
| `notes[]` | `{ file, line, message }`: cần người xem, không tính là lỗi |

Ngoại lệ do lõi áp dụng, luật **không** tự đọc `config.exceptions`. Luật ném lỗi thì lõi tính là đỏ.

## `ctx`
| Trường | Nghĩa |
|---|---|
| `root`, `mode`, `ci`, `config` | `mode` là `fast` hoặc `full`; `config` đã điền mặc định |
| `base` | `{ sha, kind }`; `sha` là `null` khi repo chưa có mốc |
| `changes[]` | `{ status: 'A' 'M' 'D' 'R', path, oldPath }` so với mốc, toàn repo, đã dò đổi tên. **Lọc sau, không gọi lại git với đường dẫn** |
| `files()`, `baseFiles()` | Mọi tệp hiện tại, mọi tệp ở mốc |
| `staged` | `true` khi git hook gọi (`--fast --staged`): chỉ xét bản đã `git add` |
| `read(path)` | Bản đang xét: ngoài đĩa, hoặc bản đã `git add` khi `staged`. Không có thì `null` |
| `readBase(path)` | Bản ở mốc. Tệp đổi tên thì truyền `oldPath` |

Trước các luật, lõi kiểm đường dẫn trong `harness.json` (`core/lib/config-paths.mjs`, mục `config` của báo cáo; `--validate` cũng chạy khi đứng trong kho git): `mainBranches[0]` phải là nhánh có thật (tại máy hoặc `origin/…`) khi repo đã có commit; `migrations[].files`, `migrations[].journal` phải khớp tệp; `exampleFeature` phải có tệp; `protectedTests` khai khác mặc định mà không khớp tệp nào trong khi repo có tệp test là đỏ, `concurrentTests` như vậy thì ghi chú. Thay đổi đang xét vừa dọn hết tệp khớp mẫu thì chỉ ghi chú; mục mà `harness.json` của thay đổi đó đã sửa hay gỡ thì không xét theo bản cũ.

Trên CI, `check.mjs` và `harness.json` lấy từ nhánh gốc, còn `ctx.root` là code của PR. Vì vậy luật không được giả định `root/harness` là nơi nó đang chạy.

## Vùng trình duyệt và vùng máy chủ (luật 9)
| Vùng | Gồm |
|---|---|
| Trình duyệt | `ui/` của mọi tính năng, `browserRoots[]` (trừ test) |
| Máy chủ | `api/`, `data/`, cửa `index.ts` của mọi tính năng, `serverRoots[]` |
| Dùng chung | Còn lại. Được import từ hai phía, đỏ khi bắc cầu từ trình duyệt sang máy chủ |

Luật 8 (`boundaries`) còn đỏ khi một tệp không phải test, ở bất cứ đâu trong repo, import một tệp khớp `protectedTests`: gói chạy thật sẽ kéo theo bộ test. Test import test thì được. `featureRoots` trống thì phần này cũng chưa áp dụng.

Thư mục lồng nhau thì khai hẹp hơn thắng. Thư mục khai mà không có tệp nguồn nào là đỏ; riêng khi chính thay đổi đang xét vừa dọn hết tệp ở đó thì chỉ ghi chú. `import.meta.glob` của Vite được tính như import. `harness/known-violations.json` chỉ được thêm mục khi mục đó nằm ngoài phạm vi của `harness.json` ở mốc (vừa bật luật hoặc vừa khai thêm thư mục).

## Quy ước chung
- Node từ 22.12, chỉ dùng thư viện có sẵn của Node trong `core/` và `init/`. Công cụ ngoài (dependency-cruiser, gitleaks) lấy từ repo đích hoặc máy; thiếu thì `unchecked`, không tự tải.
- Chạy được trên Windows và Linux, đường dẫn có dấu cách và tiếng Việt. Đường dẫn trong kết quả dùng `/`.
- Tên biến, hàm tiếng Anh; lời cho người đọc và chú thích tiếng Việt có dấu.
- Test: `node --test`, đặt ở `test/<tên>.test.mjs`, dùng `test/helpers.mjs`. Mỗi luật có ít nhất một ca đỏ và một ca xanh.
- Kho này công khai: không tên, đường dẫn hay số liệu của dự án thật.

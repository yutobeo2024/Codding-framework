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

## Bằng chứng (`evidence`)
Chủ dự án mở một trang là biết việc có đúng điều đã duyệt không. Máy dựng trang từ lần chạy app thật; agent không viết chữ ĐẠT nào.

| Phần | Ở đâu |
|---|---|
| Đọc `vi-du.md`, chuẩn hóa chữ | `core/lib/examples.mjs` |
| Đọc tĩnh kịch bản: mã, dấu giả lập, bước làm hộ | `core/lib/evidence-scripts.mjs` |
| Bật lệnh của repo, dọn tiến trình | `core/lib/evidence-run.mjs` |
| So kết quả với ví dụ | `core/lib/evidence-judge.mjs` |
| Dựng trang | `core/lib/evidence-page.mjs` |
| Bộ ghi cho Playwright, phần trợ giúp cho kịch bản | `core/evidence/` |

### `harness.json`
`"evidence": { "dir": "bang-chung", "command": "pnpm exec playwright test", "screens": ["may-tinh", "dien-thoai"] }`. Để trống (hay `null`) là chưa dùng.
- `dir` có mặc định như trên. `command` chạy ở gốc repo; chỉ chạy một việc thì `check` nối thêm `"<dir>/<việc>/"`, nên lệnh qua `npm run` phải kết bằng `--`. `screens` có ít nhất một tên, không trùng, chỉ gồm chữ thường không dấu, số và `-`; mỗi tên là một project của Playwright.
- `evidence` không nhận ngoại lệ: ngoại lệ miễn theo tệp, quá rộng cho phép kiểm này.

### `<dir>/<việc>/vi-du.md`
Tên việc chỉ gồm chữ thường không dấu, số và `-`, khác `ket-qua`. Máy đọc sau khi chuẩn hóa NFC, bỏ BOM, nhận cả CRLF, bỏ qua khối code (giữa hai dòng ` ``` ` hoặc `~~~`).

| Dòng | Dạng đúng, viết từ đầu dòng |
|---|---|
| Tên việc | `# Mượn thiết bị`, đúng một dòng, đứng trước mọi ví dụ |
| Ví dụ | `## V1. Tên ví dụ` |
| Điều không được xảy ra | `## K1. Tên ví dụ` |
| Dòng so | `- Phải thấy: "chuỗi"` hoặc `- Không được thấy: "chuỗi"`, mỗi dòng một chuỗi; ngoặc thẳng `"` hay cong `“ ”` đều được; trong chuỗi không có ngoặc kép |

Chữ còn lại là lời cho người đọc. Ca sai, đều đỏ và chỉ đúng dòng:
- `##` không phải ví dụ (`## Ghi chú`, `## v1. …`, `## V1 Tên`), mã ví dụ nằm ở tiêu đề cấp khác hoặc ở đầu dòng chữ thường (`### V1. …`, `V1. …`, `**V1.** …`).
- Dòng mở đầu bằng "phải thấy", "không được thấy" mà sai dạng: thiếu dấu hai chấm, thiếu ngoặc, hai chuỗi một dòng, gõ không dấu, thụt đầu dòng, dùng `*` hay số thứ tự (`1.`) thay `-`, chuỗi rỗng. Đủ từ khóa, dấu hai chấm và ngoặc kép mà nằm giữa câu hay trong ô bảng cũng vậy.
- Gạch đầu dòng `<chữ>: "chuỗi"` khác hai dạng trên, ví dụ `- Không thấy: "x"`. Muốn ghi lời thường thì đừng để chuỗi trong ngoặc kép ngay sau dấu hai chấm.
- Dòng so đứng trước ví dụ đầu tiên; khối code không đóng; trùng mã; không có ví dụ; không có `K` nào; `K` không có "Phải thấy".
- Chuỗi "Không được thấy" nằm trong một chuỗi "Phải thấy" của cùng ví dụ: không cách nào đạt.

`V` không có dòng so thì không đỏ, trang ghi "máy không so được".

### Chữ để so và trang yên
- **Màn hình cuối:** trang mà bước cuối cùng thao tác trên đó, chụp cả trang khi ví dụ kết thúc, sau khi trang đã yên.
- **Trang yên:** không còn yêu cầu mạng nào đang chờ và chữ trên trang không đổi trong 500 ms. Quá 10 giây chưa yên là đỏ. Kết nối mở mãi (`EventSource`, WebSocket) không tính là đang chờ. Chữ đọc trước và sau khi chụp phải như nhau, để thứ máy so cũng là thứ trong ảnh.
- **Chữ trên trang:** `innerText` của thân trang. Chữ trong ô nhập, khung nhúng, shadow DOM và do CSS sinh ra không tính. Riêng "Không được thấy" còn tìm ở ba chỗ ngoài trang: trong khung nhúng thì đỏ; ở cửa sổ khác do app mở và ở hộp thoại (`alert`, `confirm`) thì lên mục "Cần anh xem".
- **Địa chỉ của màn hình cuối** phải cùng máy chủ với `baseURL` (`localhost` và `127.0.0.1` là một). Dừng ở trang của máy chủ khác là đỏ.
- **Bước hỏng:** `step()` ném lỗi mà kịch bản bắt lấy rồi đi tiếp thì ví dụ vẫn KHÔNG ĐẠT.
- **So:** hai bên cùng chuẩn hóa NFC, bỏ ký tự rộng 0, gộp khoảng trắng thành một dấu cách, đổi sang chữ thường, rồi tìm chuỗi con.

### Kịch bản
Tệp `*.spec.ts` (hay `.test.`, và các đuôi JavaScript khác) trong thư mục việc.
- Tên test là chuỗi viết thẳng, mở đầu bằng mã ví dụ rồi một dấu cách: `test('V1 Mượn một thiết bị', …)`. Mỗi mã đúng một test. Không có `skip`, `only`, `fixme`.
- Đỏ: `route`, `routeFromHAR`, `routeWebSocket`, `setContent`, `addInitScript`, `addScriptTag`, `addStyleTag`, `exposeFunction`, `exposeBinding`, mở địa chỉ `data:` hay `about:`; kể cả khi lấy hàm ra biến (`const { route } = page`). Quét cả tệp phụ mà kịch bản import. Hàm trùng tên của một `const` khai ngay trong tệp (`const duong = { route: … }`) thì không tính. Gọi qua `Reflect` hay ghép chuỗi tên hàm thì máy không thấy.
- Ghi chú trên trang, đúng ở ví dụ dùng nó: `evaluate` và `waitForFunction`, gọi thẳng API, bấm ép (`force`), `dispatchEvent` (bốn kiểu này còn lên mục "Cần anh xem"); tự gắn cookie hay phiên đăng nhập (chỉ ghi ở ví dụ). Nằm trong một hàm ngoài thân test, hoặc trong tệp phụ, thì ghi cho những ví dụ gọi tới hàm đó; không lần ra được ai gọi thì ghi cho mọi ví dụ của kịch bản.
- Import phần trợ giúp từ `harness/evidence/index.mjs`: `const { step } = evidence(test)`, rồi `step(page, 'Lan', 'bấm Mượn ở Máy chiếu', async () => { … })`. Nó làm lại dữ liệu trước mỗi ví dụ, chụp sau mỗi bước và chụp màn hình cuối. Tệp này chỉ chuyển sang bản mà `check` đang chạy chỉ định. Playwright nạp nó theo kiểu của repo, nên nó không dùng `import.meta` và phần trợ giúp là `.cjs`: repo ESM hay CommonJS đều nạp được.

### `check` truyền gì cho lệnh
| Biến môi trường | Nghĩa |
|---|---|
| `HARNESS_EVIDENCE_RUN` | Mã ngẫu nhiên của lần chạy |
| `HARNESS_EVIDENCE_OUT` | Thư mục ghi kết quả, tuyệt đối: `<repo>/<dir>/ket-qua` |
| `HARNESS_EVIDENCE_REPORTER` | Bộ ghi của chính bản `check` đang chạy. Cấu hình Playwright phải khai nó trong `reporter` |
| `HARNESS_EVIDENCE_HELPER` | Phần trợ giúp của chính bản `check` đang chạy |
| `HARNESS_EVIDENCE_PORT` | Một cổng đang rảnh ở `127.0.0.1` cho bản chạy thử |

Cấu hình không được nhắc tới `reuseExistingServer` (mặc định đã là không dùng lại).

**Bản chạy thử** nghe ở cổng đó, chỉ có dữ liệu giả, và trả lời `POST /__thu/lam-lai` bằng `{ "ok": true, "run": "<HARNESS_EVIDENCE_RUN lúc nó được bật, không có thì null>" }` sau khi đưa dữ liệu về như ban đầu. `run` khác mã lần chạy nghĩa là đang xem nhầm app của bản code khác: đỏ. Đường này không được có trong app thật.

### `<dir>/ket-qua/ket-qua.json`
Ranh giới giữa bộ khung và công cụ chạy: bộ nền khác chỉ cần ghi đúng tệp này. Thư mục `ket-qua/` không commit.

```
{ version: 1, run, tool, startedAt, ms,
  unavailable,            // lý do không mở được trình duyệt, chỉ khi mọi ví dụ cùng hỏng vì vậy; không thì null
  errors: [chuỗi],        // lỗi ngoài ví dụ: app không bật được, kịch bản không nạp được
  items: [{ task, id, title, file, line, screen, attempt, status, ms, error,
            server,       // "run" mà bản chạy thử trả lời trước ví dụ này
            steps: [{ who, say, ok, error, image }],
            final: { who, text, problem, image, clipped, outside, size } hoặc null }] }
```
`attempt` từ 0; `status` là `passed`, `failed`, `timedOut`, `skipped`, `interrupted`. `final.problem` là lý do màn hình cuối không dùng được (trang không yên, trang đã đóng), không thì `null`. Ba trường sau bỏ trống được. `final.clipped` là chữ của các khung bị cắt bằng `overflow`, trong suốt, cỡ 0 hay nằm ngoài trang; "Phải thấy" chỉ có ở đó thì không đỏ nhưng trang ghi là bị cắt hoặc bị ẩn và đưa lên "Cần anh xem". `final.outside` là `[{ where, text }]`, `where` là `khung nhúng`, `cửa sổ khác` hay `hộp thoại`. `final.size` là `{ width, height }` của màn hình, trang in cạnh ảnh. Kịch bản của một ví dụ đã có bị sửa mà lời ví dụ giữ nguyên cũng lên mục đó; hàm dùng chung nằm ngoài thân test thì không xét. Ảnh là tệp PNG trong `<dir>/ket-qua/anh/`, đường dẫn tính từ `ket-qua/`.

Giữ chỗ cho app không có giao diện: `final.text` là chữ người dùng cuối nhận được, `final.image` là `null`. Hiện `image` là `null` thì vẫn đỏ, vì chưa có bộ ghi nào làm việc này.

### Trạng thái
`--fast` chỉ xét phần tĩnh rồi trả `deferred`. `--full` chạy mọi việc. `--evidence [việc]` chỉ chạy phép kiểm này; tên việc không có là đỏ. Không khai và không có `<dir>/<việc>/vi-du.md`, hoặc đã khai mà chưa có việc nào: `not-applicable`. `unavailable` khác `null`: `unchecked`; bộ ghi chỉ nhận lỗi do công cụ chạy báo khi mở trình duyệt, kịch bản tự ném lỗi trông giống vậy là đỏ. Mỗi lỗi mang tên việc, và trang lấy kết luận từ đúng danh sách lỗi đó.

**So với mốc**, lên "Cần anh xem": ví dụ bị xóa hay đổi, tên việc hay lời mở đầu bị đổi, việc đổi tên thư mục. Việc mất `vi-du.md` (xóa, hay dời ra chỗ máy không đọc) thì `check` và trang mục lục cùng nói.

**Trang cũ:** `--full` và `--evidence` bỏ trang của việc không còn. Dừng sớm vì `harness.json` hỏng, không khai `evidence` hay không tính được mốc thì bỏ mọi trang trong `bang-chung/ket-qua/` (hoặc `dir` đã khai, nếu đọc được), để không trang nào còn ghi ĐẠT cho lần chạy không có thật.

### Cài đặt
Mục `evidence` trong `examples/typescript/manifest.json` liệt kê gói cần có, gói phải cài và tệp của bằng chứng mẫu. `init` chỉ chép phần này khi đã chép tính năng mẫu, repo đủ gói và chưa có tệp nào trùng; khi đó nó khai luôn `evidence`. Còn lại thì `evidence` là `null` và `init` in cách bật theo hai PR. `init` thêm `<dir>/ket-qua/` vào `.gitignore` dưới một dòng dấu mốc, gỡ bộ khung thì bỏ đúng hai dòng đó.

## Quy ước chung
- Node từ 22.12, chỉ dùng thư viện có sẵn của Node trong `core/` và `init/`. Công cụ ngoài (dependency-cruiser, gitleaks) lấy từ repo đích hoặc máy; thiếu thì `unchecked`, không tự tải.
- Chạy được trên Windows và Linux, đường dẫn có dấu cách và tiếng Việt. Đường dẫn trong kết quả dùng `/`.
- Tên biến, hàm tiếng Anh; lời cho người đọc và chú thích tiếng Việt có dấu.
- Test: `node --test`, đặt ở `test/<tên>.test.mjs`, dùng `test/helpers.mjs`. Mỗi luật có ít nhất một ca đỏ và một ca xanh.
- Kho này công khai: không tên, đường dẫn hay số liệu của dự án thật.

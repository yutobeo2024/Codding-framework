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
| `launch` | `true` khi `--launch` gọi `--full`. Luật chỉ được dùng để kiểm chặt hơn |
| `read(path)` | Bản đang xét: ngoài đĩa, hoặc bản đã `git add` khi `staged`. Không có thì `null` |
| `readBase(path)` | Bản ở mốc. Tệp đổi tên thì truyền `oldPath` |
| `results` | Kết quả các luật đã chạy trước luật này, theo thứ tự của `expected.mjs`. Chỉ `check.mjs` gán |
| `level` | `{ heavy, reasons: [{ kind, file }], files }`, xem mục "Mức Nặng". Repo không khai `heavy` thì `heavy` là `false` |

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

**Bản chạy thử** nghe ở cổng đó, chỉ có dữ liệu giả, và trả lời `POST /__thu/lam-lai` bằng `{ "ok": true, "run": "<HARNESS_EVIDENCE_RUN lúc nó được bật, không có thì null>" }` sau khi đưa dữ liệu về như ban đầu. `run` khác mã lần chạy nghĩa là đang xem nhầm app của bản code khác: đỏ. Đường này không được có trong app thật. Mẫu: `examples/typescript/src/server/try.ts` cho app có máy chủ, `examples/chi-giao-dien/try.mjs` cho app Vite chỉ có giao diện. `init` không chép mẫu thứ hai, chỉ nhắc. Mẫu thứ hai dựng app trong bộ nhớ, chỉ đọc `.env` nằm cạnh nó, không theo proxy của Vite, và cấm trình duyệt tải hay gọi ra ngoài địa chỉ của nó (`default-src 'self'`): kịch bản tự bấm nút nên không được chạm tới API thật. **Giới hạn:** app chuyển hẳn trang sang địa chỉ khác (`location.href`, liên kết) thì không chặn được.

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

### Trang của một việc
- Ngay dưới kết luận: ĐẠT thì có câu "Chỉ tính các ví dụ đã viết"; rồi một dòng nói đã có người soát hay chưa, dẫn xuống nguyên văn báo cáo ở cuối trang.
- Việc Nặng hiện mọi `soat/<tên>.md` trong thay đổi, báo cáo ghi mã khác thì ghi rõ là soát bản cũ. Trang chỉ nói phải có báo cáo khi luật `review` đòi; không đòi mà chưa ai soát thì vẫn ghi "Chưa có người soát". Việc thường hiện `<dir>/<việc>/soat.md`.
- `soat.md` không mang mã, nên máy so theo thứ tự: nó không nằm trong thay đổi này, hoặc có tệp code (theo phạm vi của người soát thứ hai) đổi sau nó, thì ghi là soát bản cũ. Báo cáo chưa commit thì so giờ sửa tệp, nên không thấy tệp code bị xóa sau đó.
- Báo cáo đúng bản mà ghi `có hại`, `chưa rõ`, `tái hiện được`, phát hiện mức Quan trọng hay Chặn gộp chưa ghi là đã sửa (nhận dấu `·`, bảng, gạch ngang, tiêu đề nhóm, cuối tiêu đề như `### 1. … · Quan trọng`, `**Quan trọng:**`; viết kiểu khác thì máy không thấy), "còn lỗi chưa vá" hay còn tệp chưa xem (`core/lib/review-alarms.mjs`): ô kết luận kể ra ngay sau số ví dụ đạt và không để màu xanh, trang mục lục cũng kể. Kết quả của luật `evidence` không đổi.
- Có `soat/codex-<mã>.md` cho đúng bản đang xem thì trang hiện trạng thái, từng nghi ngờ, tệp chưa đưa; tệp của bản khác thì không nhắc tới. Trang nói rõ đó là góp ý của máy, chưa kiểm chứng, không ảnh hưởng ĐẠT và không thay người soát; `chưa soát được` hay tệp hỏng thì ghi đúng như vậy. Mọi chữ đều thoát ký tự HTML.
- Ảnh từng bước ở màn rộng xếp một cột để đọc được chữ; màn hẹp (rộng tối đa 600, hoặc tên `dien-thoai` khi không biết cỡ) xếp lưới. Trang không có script, không gọi mạng.

### Cài đặt
Mục `evidence` trong `examples/typescript/manifest.json` liệt kê gói cần có, gói phải cài và tệp của bằng chứng mẫu. `init` chỉ chép phần này khi đã chép tính năng mẫu, repo đủ gói và chưa có tệp nào trùng; khi đó nó khai luôn `evidence`. Còn lại thì `evidence` là `null` và `init` in cách bật theo hai PR. `init` thêm `<dir>/ket-qua/` vào `.gitignore` dưới một dòng dấu mốc, gỡ bộ khung thì bỏ đúng hai dòng đó.

## Bí mật trong code (`secrets`)
Ngoài gitleaks, luật tự tìm mật khẩu viết thẳng trong địa chỉ `scheme://tên:mật khẩu@máy` ở chỗ mới so với mốc, vì gitleaks không nhận ra kiểu này **[đo]**. Không tính: biến và chỗ để điền sau, chữ mẫu như `password`, máy ở `localhost`, tên máy không có dấu chấm, đuôi `.invalid`, `.test`. Mật khẩu kiểu này đã commit rồi gỡ trong cùng thay đổi thì luật không thấy.

## Mức Nặng (`heavy`)
Thay đổi chạm tiền, đăng nhập và quyền, dữ liệu khách hay cấu trúc cơ sở dữ liệu phải qua thêm các phép kiểm ở mục này. Máy nhận ra theo chỗ bị sửa; agent không tự khai và không tự hạ. Repo không khai `heavy` thì kết quả như trước.

| Phần | Ở đâu | Trạng thái |
|---|---|---|
| Nhận mức, tệp khai trong `heavy`, mã nội dung | `core/lib/heavy.mjs` | có |
| Mã chỗ | `core/lib/site-id.mjs` | có |
| Bảng quyền | `core/rules/permissions.mjs`, `core/permissions/run.mjs` | có |
| Migration có đường lùi | `core/rules/migration-safety.mjs` (đọc tệp SQL), `core/rules/migration-rollback.mjs` (chạy thật) | có |
| Độ mạnh của test | `core/rules/mutation.mjs` | có |
| Người soát bắt buộc | `core/rules/review.mjs`, `core/lib/review-report.mjs` | có |
| Trang ra mắt, bảng dữ liệu cá nhân | `core/launch.mjs`, `core/lib/launch-*.mjs`, `core/lib/personal-data.mjs`, xem mục "Trước khi ra mắt" | có |

### `harness.json`
```
"heavy": {
  "paths": ["src/features/*/data/**", "src/features/*/api/**", "src/server/app.ts", "src/server/auth.ts"],
  "permissions": { "table": "quyen/bang.md", "setup": "quyen/dung.ts", "command": "node" },
  "mutation": { "command": "pnpm exec stryker run", "errorClasses": ["AppError"] },
  "migrate": { "apply": "node src/server/db/migrate.ts", "seed": "node src/server/db/seed-old.ts", "pgTest": "vitest run pg.test", "released": "v*" },
  "personalData": "quyen/du-lieu-ca-nhan.md"
}
```
- Khai cả tệp mọi lời gọi đi qua (ở mẫu là `src/server/app.ts`): nó thấy mã phiên, lời lỗi và nhật ký của mọi người **[đo]**.
- Chỉ `paths` là bắt buộc. Phần nào không khai (hay `null`) thì phép kiểm của nó trả `not-applicable` kèm lý do.
- Mỗi mẫu trong `paths` phải khớp ít nhất một tệp. `table`, `setup`, `personalData` phải có thật, và mất tệp là đỏ ngay cả khi chính thay đổi đang xét xóa nó. Khai `migrate` thì phải khai cả `migrations`.
- Trên CI, `harness.json` của nhánh gốc có hiệu lực, nên bật mức Nặng đi hai PR như `evidence`.

### Nhận mức
| `kind` | Khi nào |
|---|---|
| `declared` | Chạm `permissions.table`, `permissions.setup` hay `personalData` |
| `migration` | Chạm tệp khớp `migrations[].files` hay `migrations[].journal` |
| `paths` | Chạm tệp khớp `paths` mà không khớp `protectedTests` |

- Thêm, sửa, xóa, đổi tên đều tính. Dời code ra khỏi `paths` vẫn là Nặng, và tính cả tên cũ lẫn tên mới.
- **Tệp mới ngoài `paths` mà tệp Nặng trong cùng thay đổi import tới** (kể cả qua một tệp mới khác) thì tính vào mã nội dung, và `review` ghi chú nên thêm nó vào `heavy.paths`. Dời logic ra kèm viết lại thì git không nhận ra là đổi tên, nên phải lần theo import. Đọc ở mức chữ: bí danh so theo đuôi đường dẫn, không đọc `tsconfig.json`, `import.meta.glob` hay tên gói của workspace; import chỉ lấy kiểu không tính. Tệp đó không được đo độ mạnh của test, và không nằm trong mã của `--launch` cho tới khi được thêm vào `paths`.
- **Tệp có sẵn ngoài `paths`**, đổi trong cùng thay đổi và được tệp Nặng import tới, thì `review` chỉ ghi chú "Cần anh xem"; tệp mới chỉ tới được qua một tệp như vậy cũng thế. Không đỏ, không vào mã nội dung: tệp dùng chung đổi vì việc khác là chuyện thường, mà máy không biết code vừa thêm có phải logic tiền không. Giới hạn: dời code tiền vào đó rồi sửa tiếp sau khi soát thì mã không đổi. Bí danh máy không đọc được, như `@app/…`, thì không có cả ghi chú.
- Kho con (submodule) nằm trong phần Nặng thì mã nội dung lấy mã commit nó đang trỏ tới, kèm phần sửa dở nếu có; liên kết tới thư mục thì lấy nơi nó trỏ tới. Đổi bản của kho con là phải soát lại. Các luật khác không đọc code bên trong kho con.
- Chỉ sửa test thì không phải Nặng: bớt hay làm yếu test đã có `tests-kept` giữ.
- `check` in "MỨC NẶNG, vì …" ở đầu kết quả. `--full` in thêm mã nội dung.
- Tệp `declared` và cấu hình StrykerJS là tệp canh gác, cả ở `guard-files` lẫn `tep-canh-gac`. `guard-files` lấy khai báo của cả mốc lẫn bản đang xét; `tep-canh-gac` lấy `harness.json` ở đầu nhánh gốc.

### Mã nội dung
`contentId(ctx)`: 16 chữ số hệ 16, hoặc `null` khi không Nặng. Tính từ tên và nội dung hiện tại của mọi tệp trong `ctx.level.files`; tệp đã xóa tính là `null`; CRLF và LF là một.
- Không phụ thuộc commit: gộp thử trên CI, gộp squash, nhánh chính nhận việc không liên quan đều giữ nguyên mã. Nhánh chính đổi đúng tệp Nặng đó thì mã đổi, vì bản ghép chưa ai soát.
- Báo cáo soát (`soat/<tên>.md`) ghi mã này. Soát trên bản đã commit: tệp vừa đổi tên mà chưa `git add` thì git chưa nhận ra là đổi tên, mã có thể khác.

### Mã chỗ
Mỗi chỗ phải phân xử có mã 10 chữ số hệ 16, không chứa số dòng.

| Hàm | Dùng cho | Tính từ |
|---|---|---|
| `mutantSite(file, source, mutant)` | Một chỗ làm sai trong báo cáo mutation-testing | tệp, chữ của dòng, dòng giống hệt thứ mấy trong tệp, cột tính sau thụt lề, **đoạn chữ bị thay**, cách làm sai, chữ thay vào |
| `lineSite(file, source, line, kind)` | `no-mutant`: dòng đổi mà máy không có cách làm sai. `deleted`: dòng bị xóa, `source` là bản ở mốc | tệp, chữ của dòng, dòng giống hệt thứ mấy, `kind` |

Cần đoạn chữ bị thay vì StrykerJS làm sai `a || b` và riêng `a` ở cùng một cột, cùng đổi thành `false` **[đo]**. Chèn một dòng giống hệt lên trên thì mã của dòng dưới đổi; lời phân xử cũ không dùng nhầm được, vì code Nặng đổi là mã nội dung đổi và phải soát lại.

### Bảng "ai thấy gì" (`permissions.table`)
Một bảng markdown, hai cột đầu là `Việc` và `Đường`, mỗi cột sau là một vai. Ba cột `Chưa đăng nhập`, `Chủ của dữ liệu`, `Người dùng khác` là bắt buộc; thêm vai thì thêm cột. `Đường` là `GET /api/loans/:id`, đúng như app khai. Ô nhận đúng một trong bốn giá trị: `được`, `không`, `chỉ của mình`, `được, gồm dữ liệu của người khác`. Ô trống, giá trị lạ, trùng đường đều đỏ.

### Tệp dựng dữ liệu (`permissions.setup`)
`check` chạy `<command> "<bộ ghi>"` ở gốc repo. Bộ ghi là `permissions/run.mjs` của chính bản `check` đang chạy; nó nạp tệp `setup`, gọi từng đường bằng từng vai và ghi lại **lời đáp thô**. `check` so với bảng, tệp `setup` không tự chấm. `setup` export default:

```ts
{
  // Mục ALL là lớp giữa chứ không phải đường. Mục ALL nào không có ở đây và cũng không có trong bảng là đỏ.
  middleware: ['ALL /*', 'ALL /api/*'],
  // Dựng app thật với dữ liệu giả mới tinh. Được gọi lại trước MỖI lời gọi đo và mỗi lời gọi đối chứng.
  async open() {
    return {
      routes: [{ method: 'GET', path: '/api/loans' }],     // lấy từ chính app, ví dụ app.routes của Hono
      as: { 'Chưa đăng nhập': call, 'Chủ của dữ liệu': call, 'Người dùng khác': call },  // call(method, path, body) → { status, body }
      marks: { 'Chủ của dữ liệu': ['MAY-CUA-AN'], 'Người dùng khác': ['MAY-CUA-BINH'] },  // chữ chỉ có trong dữ liệu của vai đó
      data: { loanId: 1 },                                 // tùy repo, đưa lại cho requests
      close: async () => {},
    };
  },
  requests: {
    'GET /api/loans': () => ({}),
    'GET /api/loans/free-devices': () => ({ shared: ['MAY-DANG-RANH'] }),
    'POST /api/loans/:id/return': (data) => ({ params: { id: data.loanId }, readBack: ['/api/loans'] }),
  },
}
```
| Trường của `requests` | Nghĩa |
|---|---|
| `params`, `query`, `body` | Lời gọi hợp lệ, **nhắm vào dữ liệu của chủ** |
| `readBack` | Các đường đọc lại (GET). Bắt buộc với mọi đường khác GET và HEAD |
| `shared` | Dấu hiệu của dữ liệu dùng chung, cho đường đọc không trả dữ liệu riêng của ai |

- Hàm trong `requests` **không được biết đang gọi bằng vai nào**: biết thì có thể đưa mã sai cho riêng "Người dùng khác" và ô `không` đạt giả.
- Người làm đối chứng là `Chủ của dữ liệu` nếu ô của họ được phép, không thì vai được phép đầu tiên. Không vai nào được phép thì không có đối chứng: đỏ.
- Lời gọi bị từ chối: so đường đọc lại **của người làm đối chứng** trước và sau, phải y như nhau; cùng lời gọi đó do người đối chứng gọi thì ít nhất một đường đọc lại phải đổi. Vì vậy đồng hồ trong dữ liệu giả phải cố định.
- Đường ghi mà **vai khác chủ** được gọi: bộ ghi đọc lại `readBack` thêm một lượt **bằng chủ của dữ liệu**, trước và sau, vì người khác đọc lại chỉ thấy dữ liệu của chính họ. Lời đáp có `shared` mà không có dấu hiệu nào của chủ thì không tính là dữ liệu của chủ; ở ô `chỉ của mình` mà chỗ đó có đổi thì ghi chú "Cần anh xem" kể tên.

| Ô của vai khác chủ, đường ghi | Đạt khi |
|---|---|
| `chỉ của mình` | Bị từ chối (401, 403, 404) hay thành công đều được, miễn dữ liệu của chủ y nguyên. Dữ liệu của chủ đổi là đỏ. Chủ không đọc lại được, hoặc không đường đọc lại nào có dấu hiệu của chủ, thì đỏ là chưa thử được. Trường tự đổi mỗi lần đọc cũng gây đỏ, dòng cách sửa có nhắc |
| `được` | Thành công. Dữ liệu của chủ đổi thì không đỏ, nhưng có ghi chú "Cần anh xem" ở mọi lần `--full` |
| `được, gồm dữ liệu của người khác` | Thành công; bảng đã nói rõ nên không ghi chú thêm |

- Mục `ALL` khai trong `middleware` mà đường không có dấu `*`, như `ALL /api/export`, thì có ghi chú "Cần anh xem" kể tên: `app.use` và `app.all` hiện ra giống nhau nên máy không biết đó có phải đường thật. Mục có dấu `*` không được kể tên, nên đường thật kiểu `app.all('/api/auth/*')` vẫn giấu được ở đó; người soát phải đọc danh sách `middleware`.
- **App chặt hơn bảng** (bị từ chối ở ô được phép, hay trả rỗng) vẫn là đỏ, nhưng cách sửa không bao giờ bảo nới quyền trong code: có thể chính bảng ghi sai, phải hỏi chủ dự án.
- Đường đọc phải trả ra dấu hiệu của chủ, hoặc `shared`, cho người đối chứng. Không thấy dấu hiệu nào thì đỏ: khi đó "không lộ" không chứng minh được gì.

Biến môi trường: `HARNESS_PERMISSIONS_RUN` (mã lần chạy), `HARNESS_PERMISSIONS_OUT` (tệp kết quả, tuyệt đối), `HARNESS_PERMISSIONS_SETUP`, `HARNESS_PERMISSIONS_TABLE` (tuyệt đối). Kết quả thiếu hoặc khác mã lần chạy là đỏ. Cơ sở dữ liệu: xem "Lệnh của repo và cơ sở dữ liệu".

### Độ mạnh của test (`mutation`)
| Biến môi trường | Nghĩa |
|---|---|
| `HARNESS_MUTATE` | Mỗi dòng một mục `src/a.ts:10-12`, dòng tính từ 1, gồm cả hai đầu. Tên có ký tự đặc biệt của mẫu (`[id]`, `{}`, `@(…)`…) thì giao cả tệp, ký tự đó thành `?`: `src/?id?/a.ts`. StrykerJS không nhận mẫu kèm dải dòng **[đo]** |
| `HARNESS_MUTATION_OUT` | Tệp JSON phải ghi, theo định dạng báo cáo mutation-testing (`schemaVersion`, `files[].source`, `files[].mutants[]`) |

Cấu hình của công cụ đọc hai biến này; với StrykerJS là `mutate` và `jsonReporter.fileName` trong `stryker.config.mjs`.

| `status` của một chỗ | Nghĩa |
|---|---|
| `Killed`, `Timeout` | Test bắt được |
| `Survived` | Đỏ; gỡ được bằng lời phân xử của người soát |
| `NoCoverage` | Đỏ, phải có test. Repo có tệp khớp `concurrentTests` thì phải phân xử: lượt đo không chạy test Postgres, nên máy chỉ biết "không test nhanh nào chạy qua". Tệp khớp mà không có test nào thì không tính |
| `CompileError`, `RuntimeError` | Không tính là một cách làm sai |
| `Ignored`, `Pending`, giá trị lạ | Chưa thử: phải phân xử. Một chú thích `// Stryker disable` không được làm chỗ đó biến mất |

`errorClasses`: bỏ qua đúng những chuỗi là tham số trực tiếp của `new <Lớp>(…)`. Chuỗi khác vẫn tính, kể cả chuỗi nằm sâu hơn trong tham số. Dòng chỉ còn chuỗi bị bỏ qua thì coi như chưa thử, vì mã lỗi trên dòng đó không ai làm sai.

- Chạy ở `--full`, trên dòng vừa đổi của tệp thuộc loại `paths`. `--fast` trả `deferred`. Repo chưa có mốc thì `not-applicable`.
- `harness.json` ở mốc chưa khai `heavy.mutation` (vừa cài hoặc vừa bật) thì `not-applicable`: đo từ thay đổi kế tiếp, như CI của PR vốn chấm theo cấu hình của nhánh chính. Tệp ở mốc hỏng thì vẫn đo. `--launch` vẫn đo, nhưng cũng chỉ trên phần vừa đổi so với mốc; mục `kiem-du` nói thẳng điều đó trên trang và chữ in ra.
- **Nêu riêng từng dòng** (ghi chú kèm mã chỗ, cho người soát phân xử): dòng không có cách làm sai nào được thử, và dòng bị xóa. StrykerJS chỉ làm sai chỗ nằm **trọn** trong dải được giao **[đo]**, nên sửa một dòng giữa câu lệnh dài cũng rơi vào đây.
- Tệp mà git coi là nhị phân (có ký tự NUL, hoặc `.gitattributes` ghi `-diff`) vẫn so theo dòng. Hai bản khác nhau mà không đọc được đoạn nào thì coi như đổi cả tệp.
- Dòng bị xóa: dòng ở mốc không có dòng mới nào trong cùng đoạn giống quá nửa số từ. Dời chỗ trong tệp vẫn tính là xóa ở chỗ cũ, vì dời phép kiểm xuống sau lệnh ghi là lỗi thật.
- Không đòi: dòng trống, chú thích, dòng chỉ có ngoặc, khai báo kiểu một dòng, và import của tệp mới. Import đổi ở tệp cũ thì nêu.
- `DATABASE_URL_TEST` của lệnh là chuỗi rỗng, để test chờ Postgres tự bỏ qua: nhiều lượt test chạy song song sẽ giẫm lên nhau.
- Lệnh không ghi báo cáo, báo cáo sai dạng, hay nói về nội dung khác của tệp: đỏ. Quá 5 phút tại máy, 15 phút trên CI: dừng cả cây tiến trình, trả `unchecked` và nêu từng dòng.
- Không nhận ngoại lệ: ngoại lệ miễn theo tệp, quá rộng cho phép kiểm này.

### Báo cáo soát (`review`)
Một báo cáo ở `soat/<tên>.md` cho mỗi thay đổi Nặng. Đọc như `vi-du.md`: NFC, bỏ BOM, nhận CRLF, bỏ qua khối code. Máy đọc đúng bốn thứ, phần còn lại là lời cho người:

| Phần | Dạng đúng |
|---|---|
| Mã nội dung | Một dòng `Mã nội dung: <16 chữ số hệ 16>` |
| `## Tệp Nặng chưa xem` | Bắt buộc có. Ghi `Không có`, hoặc mỗi dòng `- đường/dẫn: vì sao` |
| `## Phân xử` | Bảng `\| Mã \| Kết luận \| Dòng quyết định \| Lý do \|`. Kết luận là `vô hại`, `có hại`, `chưa rõ`. Không có gì phải phân xử thì bỏ được mục này |
| `## Nghi ngờ của người soát thứ hai` | Bảng `\| Mã \| Kết quả \| Đã thử gì \|`. Kết quả là `tái hiện được`, `không tái hiện được`, `chưa thử`; ô cuối không để trống. Chỉ cần khi luật `second-review` đòi. Hai báo cáo trả lời khác nhau thì `tái hiện được` thắng, rồi tới `chưa thử` |

Dòng trông giống mà sai dạng là đỏ và chỉ đúng dòng. Dấu `|` trong cột cuối được giữ nguyên. `soat/codex-<16 chữ số hệ 16>.md` là tệp của người soát thứ hai, không bao giờ được tính là báo cáo soát.

- **Có hiệu lực** khi tệp nằm trong `ctx.changes` (thêm, sửa, đổi tên) và ghi đúng `contentId(ctx)`. Báo cáo có sẵn ở mốc không tính, dù trùng mã. Nhiều báo cáo cùng đúng mã thì gộp; một mã chỗ có hai lời thì lời nặng hơn thắng (`có hại`, `chưa rõ`, `vô hại`); bản nào còn kể tệp chưa xem thì vẫn là chưa xem.
- `harness.json` ở mốc chưa khai `heavy` (vừa cài hoặc vừa bật) thì `not-applicable`: đòi từ thay đổi kế tiếp, như CI của PR vốn chấm theo cấu hình của nhánh chính. Tệp ở mốc hỏng thì vẫn đòi.
- **`--launch` không theo mốc.** Phần phải soát là **mọi tệp Nặng đang có**, và phải có một báo cáo ghi `wholeId(ctx)`: mã tính cùng cách trên toàn bộ phần đó. Vừa bật mức Nặng, đã gộp, hay repo chỉ có một commit đều không được miễn. Báo cáo commit từ lúc nào cũng được, còn hiệu lực tới khi một tệp Nặng đổi. Thiếu thì đỏ, lời báo in mã phải ghi, tên tệp và cách làm. Báo cáo của riêng thay đổi đang xét không đủ, nhưng lời phân xử trong đó vẫn dùng được cho `mutation`. `--launch` in mã toàn bộ ở đầu kết quả, không in mã của phần vừa đổi.
- **`--launch` đọc cả điều báo cáo nói** (`launchSigns` trong `core/lib/review-alarms.mjs`). Báo cáo toàn phần có hiệu lực mà còn `có hại`, `tái hiện được`, phát hiện `Quan trọng` hay `Chặn gộp`, hoặc câu "còn lỗi chưa vá" thì đỏ, mỗi dấu hiệu một lỗi, và mục `kiem-du` chép từng cái lên trang. Ghi "đã sửa" hay "đã vá" ở chính dòng đó, ở dòng riêng ngay dưới, hay ở tiêu đề bao ngoài thì thôi, nhưng trang vẫn kể là không chặn vì báo cáo ghi đã sửa. Lời ghi phải đứng đầu một đoạn (sau `·`, `|`, `:`, gạch ngang, dấu chấm, ngoặc) và nói trọn ở đó; "giá khách đã sửa vẫn được tin", "đã sửa một nửa", "đã sửa nhưng…", "đã sửa ở nhánh khác, chưa gộp" thì vẫn chặn; trong dòng có "chưa sửa" hay "còn lỗi" ở bất cứ đâu cũng vẫn chặn, vì lỗi hai phần mới sửa một phần là chưa xong. Cách chắc chắn là thêm ` · đã sửa` vào cuối dòng. Máy chỉ đọc chữ nên câu lạ vẫn có thể lọt; vì vậy trang mới kể. `chưa rõ` chỉ được kể trên trang: chặn thì người soát bị ép ghi "vô hại". Tệp chưa xem thì đỏ như trước. `--full` không xét phần này.
- `soat/*.md` không bao giờ tính vào mức Nặng, dù `paths` khai rộng.
- Lời `vô hại` hợp lệ khi có lý do và `tệp:dòng` có thật trong bản đang xét, dòng đó không trống, không nằm trong `soat/`.
- **`mutation` tự đọc lời phân xử.** `Survived` có lời hợp lệ thì thành ghi chú; `NoCoverage` thì chỉ khi repo có tệp khớp `concurrentTests`. Ghi chú còn trường `site` là chỗ còn chờ; đã có lời hợp lệ thì ghi chú không mang `site`. Hết giờ mà mọi dòng đã có lời hợp lệ thì `ok`; dòng chưa thử vì hết giờ dùng loại mã `no-mutant`, nên lời đó còn dùng được khi CI chạy đủ giờ.
- **`review` đọc kết quả của `mutation`** qua `ctx.results` (kết quả các luật đã chạy trước, do `check.mjs` gán), mỗi ghi chú còn `site` thành một lỗi. Khai `heavy.mutation` mà không thấy kết quả đó là đỏ.
- **Đã gộp** thì `review` trả `ok`: CI đang ở nhánh `mainBranches[0]`, hoặc máy đang ở nhánh đó không còn commit chưa đẩy (`base.kind` là `parent`) và phần Nặng không có tệp nào đang sửa dở. Repo không có `origin` thì máy không biết commit ở nhánh chính đã qua PR hay chưa, nên coi là đã gộp và nói rõ là có thể chưa ai soát. Có `origin` thì cũng chỉ nói báo cáo được đòi ở PR, không nói là đã kiểm. Khi đó `mutation` nhận lời phân xử của mọi báo cáo trong thay đổi, vì một lần đẩy có thể gồm nhiều PR.
- Không nhận ngoại lệ: một dòng sẽ miễn cả việc soát. Khai ngoại lệ cho `review` là `harness.json` sai.
- Máy chỉ biết có báo cáo và báo cáo còn mới. Người soát có độc lập thật hay không thì máy không biết, và kết quả nói đúng như vậy.

### Migration có đường lùi (`migrate`)
- `apply`, `seed`, `pgTest` nhận cơ sở dữ liệu qua `DATABASE_URL_TEST`, luôn là cơ sở dữ liệu mà phép kiểm vừa tạo. `DATABASE_URL`, và mọi biến trong `.env` là địa chỉ Postgres, cũng trỏ về đó. Test nhanh của bản cũ không nhận cơ sở dữ liệu nào. Địa chỉ gốc không ở máy này thì từ chối.
- `apply` chạy ở gốc repo; `seed` và `pgTest` chạy trong bản chép của bản cũ ở `.harness-moc/`. `node_modules/.bin` của repo được thêm vào `PATH`, nên ghi thẳng `vitest run pg.test`, không qua `pnpm exec`: bản chép không có `node_modules` riêng.
- Repo có package ngoài gốc thì phép thử lùi không chạy. Thay đổi nào vừa thêm package như vậy thì `guard-files` nói thẳng là phép thử này bị tắt.
- **Bản cũ** là thẻ phát hành mới nhất khớp `released` mà chưa chứa migration đang xét; thẻ bị bỏ qua được nêu tên. Chưa có thẻ, hoặc thẻ đó chưa khai `heavy.migrate`, thì so với bản ở nhánh chính và ghi rõ là chỉ chứng minh được lùi một PR. Nhánh chính cũng chưa khai thì `not-applicable` kèm lý do, phần đọc tệp SQL vẫn chạy.
- Luật `migrations` (mọi repo có `journal`, cả ở `--fast`) đỏ khi mục mới trong mục lục ghi thời điểm không sau mọi mục cũ: Drizzle sẽ bỏ qua nó mà không báo **[đọc code]**, và migration chỉ có dữ liệu thì so cấu trúc không thấy. Các mục cùng mới mà lộn thứ tự với nhau thì chỉ ghi chú, vì chúng chạy chung một lượt. Mục cũ ghi thời điểm ở tương lai thì tạo lại không hết đỏ: cách sửa nói rõ số phải ghi vào `when` của mục mới.
- Chỉ xét migration **mới** so với mốc. Migration đã gộp từ trước coi như đã được duyệt.

`migration-safety` chạy cả ở `--fast`, chỉ cần khai `heavy` và `migrations`. Nó chỉ cho qua lệnh biết chắc là chỉ thêm; lệnh lạ cũng phải được duyệt. Các tệp được đọc lần lượt theo tên:
- Bảng vừa tạo trong cùng thay đổi thì sửa, xóa, gắn trigger thế nào cũng được, trừ khi lệnh gọi hàm máy không biết. Hàm tự viết có thể xóa bảng khác, nên `INSERT`, `UPDATE`, `DELETE` gọi hàm ngoài danh sách có sẵn của Postgres (`core/lib/sql-calls.mjs`) đều phải duyệt, kể cả `INSERT` vào bảng cũ. `CREATE TABLE … AS`, `CREATE MATERIALIZED VIEW … AS` và mặc định của cột thêm vào bảng cũ cũng chạy hàm ngay nên xét như vậy; `CREATE TABLE … AS` có `INSERT`, `UPDATE`, `DELETE` hay `MERGE` bên trong thì luôn phải duyệt. Gắn bảng cũ làm phân vùng của bảng mới cũng phải duyệt. Bảng cũ đổi tên thì tên mới vẫn là bảng cũ.
- Không phải duyệt: `BEGIN`/`COMMIT`, bảng tạm, `CREATE MATERIALIZED VIEW`, `CREATE POLICY` (trên bảng cũ thì ghi chú để người xem). `GRANT` và `TRUNCATE … CASCADE` luôn phải duyệt; `SET DEFAULT NULL` cũng vậy, trừ khi biết chắc cột trống được.
- Mã băm duyệt cả tệp, nên tệp có nhiều lệnh phải duyệt thì mỗi lệnh một lỗi và dòng cách sửa kể đủ các dòng.

`migration-rollback` chạy ở `--full`, ở `--fast` trả `deferred`:

| Bước | Đỏ khi |
|---|---|
| Dựng bản cũ cùng dữ liệu giả, rồi nâng cấp | Migration không chạy được trên bảng đã có dòng |
| So từng dòng cũ, theo các cột cũ | Dòng cũ mất hoặc đổi nội dung, trừ bảng do lệnh đã duyệt chạm tới: khi đó in số dòng. Bảng đổi tên thì so theo tên mới. Mất cả bảng thì chỉ lệnh `DROP TABLE` đã duyệt mới giải thích được |
| Chạy mọi migration từ trắng, so hai cấu trúc | Khác nhau, tức là có migration bị bỏ qua |
| `testFast` (không có thì `test`) và `pgTest` của bản cũ trên cấu trúc mới | Bản đang chạy hỏng, nên phát hành xong không lùi code được |

- Test bản cũ đỏ thì chạy lại đúng lệnh đó trên cấu trúc cũ. Vẫn đỏ là hỏng sẵn: `unchecked` kèm lý do, không tính là lỗi của migration. Lệnh test phải tự chạy được từ bản chép sạch của git, nên bước sinh mã phải nằm trong lệnh. Lối ra duy nhất là phát hành riêng bản vá test trước (so với nhánh chính thì gộp trước), rồi mới thêm migration; ngoại lệ không che được ca này.
- Thiếu `DATABASE_URL_TEST`, thiếu thư viện `pg`, hay `seed` không ghi dòng nào: `unchecked`, không bao giờ là đạt. Bảng chưa có dữ liệu giả được nêu tên.
- Mỗi lệnh có trần 10 phút, như ở `permissions`: quá giờ là đỏ, và cả cây tiến trình của lệnh bị dừng.
- Phép kiểm chỉ xóa đồ do chính lần chạy đó tạo. Đồ có từ trước chỉ được nêu tên: có thể là của lần kiểm khác đang chạy.
- Chưa hỗ trợ repo có package nằm ngoài gốc: `not-applicable` kèm lý do.
- Ngoại lệ của hai luật này bắt buộc có `sha256`, do `check` in ra ở dòng cách sửa. Nội dung migration đổi là lời duyệt hết tác dụng. Các luật khác không nhận trường này.

### Cài đặt
Mục `heavy` trong `examples/typescript/manifest.json` liệt kê gói cần có, gói phải cài, tệp mẫu và phần khai `config`; `config` phải giống `heavy` trong `harness.json` của app mẫu, riêng `mutation.command` bỏ phần gọi package manager. `init` chỉ chép khi đã chép tính năng mẫu, repo đủ gói và chưa có tệp nào trùng. Còn lại thì `heavy` là `null`, và `init` in đề xuất `paths` theo tên thư mục, tên tệp, tên bảng kèm cách bật theo hai PR; nó không tự khai.

- `.gitignore`, mỗi mục dưới một dòng dấu mốc: `.harness-moc/` và `.stryker-tmp/` khi `heavy` đã khai; `ra-mat.html` khi đã khai `heavy.personalData` hoặc `launch`; `khoi-phuc-*/` khi đã khai `release.backup`. Repo chưa khai `heavy.personalData` hay `launch` thì `--launch` nhắc và `/sdlc:launch` thêm dòng này.
- `init` nhắc, không tự sửa: cấu hình ESLint chưa bỏ qua hai thư mục tạm; `.gitignore` đang bỏ qua `soat/`, vì khi đó CI không thấy báo cáo soát.
- Đã khai `heavy` hay `secondReview` thì `init` in một dòng: ở kho công khai, `soat/` có thể công bố lỗ hổng chưa vá. Ở đó còn `có hại` hoặc `tái hiện được` chưa vá thì không push gì cho tới khi vá xong; rút gọn báo cáo không đủ, vì từ mã chỗ ai chạy `check` cũng tìm ra dòng. Cách làm ở `commands/review.md` và `agents/reviewer.md`. Máy không biết kho có công khai không và không kiểm việc này.
- `init` không tạo, không ghi, không xóa `ra-mat.md`. Mẫu của nó do `/sdlc:init` hay `/sdlc:launch` chép khi chưa có.
- Gỡ bộ khung thì bỏ đúng các dòng đó trong `.gitignore`; tệp mẫu ở lại, thứ máy dựng còn sót thì nêu tên.
- `harness-check.yml` đặt trần 45 phút cho cả job, lấy đủ lịch sử lẫn thẻ phát hành, và có Postgres riêng cho mỗi lần chạy. Mã băm máy kiểm và `harness.json` của nhánh gốc giữ bằng output của bước, so lại trước và sau khi kiểm, khác thì đỏ. Không chặn được: PR sửa chính tệp này, lệnh của PR ghi đè rồi trả lại như cũ, hoặc đổi môi trường của bước sau.

**`init` không làm mất phần của người dùng**, không chắc thì dừng trước khi ghi và nêu tên tệp (`init/ownership.mjs`):
- `harness/installed.json` lưu mã băm từng tệp đã ghi: `hashes` song song với `files`, và `workflows: [{ name, hash }]`. Không tính kiểu xuống dòng.
- Lần cài đầu (mốc chưa có gì trong `harness/`), `guard-files` gộp các tệp khớp mã băm này thành một dòng; tệp lạ, tệp bị sửa và mọi lần nâng cấp vẫn kê từng tệp. `tests-kept` không ghi chú hàm rỗng hay TODO trong tệp khớp mã. Khớp mã không chứng minh là bản gốc: ai sửa được tệp cũng sửa được mã, và dòng gộp nói rõ điều đó.
- CI trùng tên: chưa có thì tạo; đúng bản đã ghi, hay đúng một bản từng phát hành trước khi có mã, thì cập nhật; init ghi mà người dùng đã sửa thì giữ nguyên, nêu ở việc làm tay; còn lại thì dừng.
- Tệp `harness/` đã sửa, hay tệp của người dùng trùng tên: dừng. Bản cài cũ chưa có mã: chỉ dừng khi tệp chưa vào git hay đang bị `.gitignore`, nói là chưa biết có ai sửa không và chỉ cách ra (commit `harness/`); đã vào git thì nhắc xem `git diff`. Prettier định dạng `harness/` cũng tính là đã sửa, lời dừng dặn thêm nó vào `.prettierignore`. Repo chưa cài mà có tệp trong `harness/`, kể cả đang bị `.gitignore`: dừng.
- Phải sửa một tệp không phải UTF-8 (ANSI, UTF-16): dừng.
- Gỡ ra thì giữ lại CI và tệp `harness/` đã bị sửa, và nêu tên.

## Người soát thứ hai (`secondReview`)
Một mô hình khác hãng đọc lại thay đổi. Khai `"secondReview": { "tool": "codex" }` ở gốc `harness.json`; không khai hay `null` là tắt. Phải khai vì bật là gửi code vừa đổi sang OpenAI. Chưa khai thì `init` in một dòng nói bật được và bật nghĩa là gì; nó không tự khai, chủ dự án quyết.

**Lời cho phép chỉ đọc từ `harness.json` ở nhánh chính**, ở cả mốc rẽ nhánh lẫn đầu nhánh chính mà máy này biết (`origin/<nhánh chính>`, không có `origin` thì nhánh tại máy). Một bên không khai là từ chối, nên tắt ở nhánh chính thì nhánh rẽ từ trước cũng thôi gửi. Lệnh không tự `git fetch`; bản tại máy có thể cũ và lời in nhắc điều đó. Có máy chủ mà không cái nào tên `origin` thì từ chối. Khai trong một PR riêng, gộp rồi thay đổi sau đó mới dùng được; ở chính PR đó luật là `not-applicable`. Lệnh từ chối `--config` và `--base`, từ chối khi có `origin` mà không thấy nhánh chính trên đó, khi `harness.json` ở mốc hỏng, hay khi nhánh này đổi `mainBranches`.

| Phần | Ở đâu |
|---|---|
| Lệnh `check --second-review`, **chỗ duy nhất gửi code ra ngoài** | `core/second-review.mjs`. `check.mjs` đưa `buildContext` vào; tệp này không được import `check.mjs` |
| Tệp nào phải soát, tệp nào không được gửi, mã | `core/lib/second-scope.mjs` |
| Dựng gói chữ | `core/lib/second-packet.mjs` |
| Che mật khẩu trong gói | `core/lib/second-mask.mjs`, `mask-words.mjs`, `mask-literal.mjs`, `mask-plain.mjs`, `mask-net.mjs` |
| Quét gói và lời trả bằng gitleaks | `core/lib/second-scan.mjs` |
| Tìm, gọi Codex, đọc sự kiện | `core/lib/codex.mjs` |
| Ghi và đọc tệp kết quả | `core/lib/second-report.mjs` |
| Phương pháp, lớp tấn công, lược đồ trả lời, giấy phép | `core/second-review/`, nguồn ghi ở `NGUON.md` |

### Lệnh `--second-review`
Chỉ chạy tại máy; có `--ci`, `CI` hay `GITHUB_ACTIONS` thì từ chối. `--fast`, `--full`, `--launch`, hook và test không bao giờ gọi Codex.

1. Lấy thay đổi so với mốc như `--full`. Chỉ đổi tài liệu, ảnh, test, lockfile, hay đã gộp: bỏ qua, nói rõ, không ghi tệp. Tệp Nặng thì luôn phải soát, kể cả bảng viết bằng `.md`.
2. Dựng gói tối đa 160.000 byte: phương pháp, lớp tấn công, rồi từng tệp gồm dòng bị xóa, phần đổi, cả nội dung kèm số dòng. Tệp Nặng vào trước. Khung của gói mang một mã ngẫu nhiên để chữ trong code không giả được.
3. **Không gửi**, và nêu tên kèm lý do: `.env*`, khóa, tệp dữ liệu, `.sql` không khai trong `migrations`, `.json` không phải cấu hình quen thuộc, tệp git bỏ qua, lối tắt, tệp không phải chữ, loại tệp không nhận ra, tệp không vừa gói. Nằm trong `heavy.paths` không phải là được miễn. Code tên như `reset-password.ts`, và `password.ts`, `credentials.ts` nằm dưới `src/`, `app/`, `lib/`, `server/`, vẫn gửi vì là chỗ cần soát nhất, giá trị trong đó đã qua bước che; `secrets.ts` và tệp trong `config/` thì không.
4. Che giá trị, không bỏ cả tệp: mật khẩu trong địa chỉ `scheme://user:pass@`, và phần chữ của chuỗi đi với tên kiểu `password`, `pwd`, `secret`, `token`, `api_key`, `mat_khau`: gán, so sánh, giá trị mặc định, ô của cột trong `INSERT`, cặp `name`/`value`; cùng câu lệnh với tên đó thì chuỗi trông như mật khẩu (từ 8 ký tự, có chữ và số) cũng che. Gồm cả dòng bị xóa. Dấu nháy, phép nối và biến giữ nguyên, câu SQL và lời văn chỉ che từ trông như mật khẩu, giá trị cấu hình quen thuộc (`include`, `md5`, đường dẫn, tên biến môi trường) không che, để lỗi cần soát còn thấy được. Chỗ che thành `<masked>`; giá trị bị che mà đổi thì gói nêu số dòng. Che một tệp quá 3 giây thì không gửi tệp đó. Kết quả nêu tệp và số chỗ, không in giá trị. Không che chắc được thì không gửi tệp đó. Rồi quét chính gói đó bằng gitleaks, ngoài repo và bỏ biến `GITLEAKS_*`, nên cấu hình nới của repo hay của máy không có tác dụng. Có chỗ nghi là bí mật, thiếu gitleaks, hay quét quá 60 giây: không gửi gì.
   **Không lớp nào bắt hết.** Máy đọc hình dạng chữ, không hiểu ngữ pháp, nên cách viết lạ vẫn lọt dù tên có chữ `password`; mật khẩu đặt dưới tên không gợi ý (`connect("root", "…")`, `INSERT` không ghi tên cột) hay trong lời chú thích cũng vậy. Dữ liệu khách viết thẳng trong code hay trang (`src/data/khach.ts`, `public/khach.js`, `khach.html`) thì máy không nhận ra và **vẫn gửi**. Ngược lại, có nhãn vô hại bị che nhầm. Bật mục này là chấp nhận điều đó; mật khẩu thật thì không để trong code.
5. Gọi `codex exec` bằng danh sách tham số, không qua shell, trong một thư mục trống có đường dẫn không mang tên tài khoản, mọi công cụ bị tắt. Biến môi trường đưa theo danh sách cho phép. Chỉ lấy Codex trong `PATH`, bỏ mục tương đối và mục nằm trong repo. Quá 5 phút, hay người dùng bấm Ctrl+C, thì dừng cả cây tiến trình, dọn gói và ghi `chưa soát được`. Bản Codex khác bản đã đo (`MEASURED` trong `codex.mjs`) thì vẫn chạy, kèm lưu ý.
6. Đọc lại **mọi** sự kiện, kể cả các sự kiện trùng `id`. Có chạy lệnh, sửa được tệp, gọi máy chủ MCP bất kỳ, `tool_call` có tên ngoài danh sách ngắn, loại việc lạ, hay có tệp trong thư mục trống: hàng rào đã hở, bỏ kết quả. Trả lời không đúng hẳn lược đồ: bỏ cả, không nhặt phần dùng được.
7. Ghi `soat/codex-<mã>.md`, che bí mật trước khi ghi. Đã có kết quả cho đúng bản này thì không gọi lại; `chưa soát được` thì gọi lại được.

| Trạng thái | Khi nào | Mã thoát |
|---|---|---|
| `không thấy gì` | Codex đọc hết mọi tệp phải soát, không nêu gì và không ghi chú gì | 0 |
| `có ghi chú cần đọc` | Không nêu nghi ngờ mà có ghi chú, thường là chữ trong code gửi riêng cho máy soát. Màn hình, luật và trang đều hiện chữ đó. Tệp cũ ghi `không thấy gì` mà có ghi chú cũng đọc thành trạng thái này | 0 |
| `có nghi ngờ` | Có ít nhất một nghi ngờ, mỗi cái một mã 10 chữ số hệ 16 | 0 |
| `chưa soát được` | Mọi trường hợp hỏng, thiếu công cụ, chưa đăng nhập, hết hạn mức; hoặc không nêu gì trong khi còn tệp chưa đưa hay chưa đọc hết | 3 |

**Lời của Codex là dữ liệu chưa tin.** Mỗi lời bị ép về một dòng, bỏ ký tự điều khiển, ký tự ẩn và ký tự đảo chiều, cắt ở 600 ký tự, và chỉ nằm trong khung chữ thô, nên không thành liên kết, thẻ HTML hay dòng máy đọc. Chỗ nó chỉ ra mà không có trong phần đã đưa thì ghi là không có thật. Lời lỗi gốc chỉ in ra màn hình, không vào tệp.

**Mã:** việc Nặng dùng `contentId(ctx)`. Code thường dùng mã tính cùng cách trên mọi tệp code đã đổi. Tệp kết quả ghi cả hai.

### Luật `second-review`
Chỉ đọc tệp kết quả nằm trong `ctx.changes`; tệp có sẵn ở mốc không tính.

| Tình huống | Kết quả |
|---|---|
| Không khai, repo chưa có mốc, hay nhánh chính chưa khai | `not-applicable` |
| `harness.json` ở mốc hỏng | `unchecked` |
| Chỉ đổi tài liệu, test, lockfile; đã gộp (như luật `review`, xét trên mọi tệp code đã đổi, và cũng không nói là đã kiểm) | `ok` |
| `--fast` | `deferred` |
| Chưa có tệp cho đúng mã, tệp hỏng, mã trong tệp khác tên tệp | đỏ, chỉ lệnh cần chạy |
| `chưa soát được`, tệp chưa đưa | `ok`, kèm ghi chú |
| Có nghi ngờ, code thường | `ok`, mỗi nghi ngờ một ghi chú |
| Có nghi ngờ, việc Nặng | Báo cáo soát có hiệu lực phải trả lời từng mã, thiếu mã nào đỏ mã đó. Đã trả lời thì thành ghi chú, kể cả `tái hiện được`: bản thân nghi ngờ không chặn |

- Việc Nặng mà code không Nặng đổi sau khi Codex đọc: mã không đổi nên vẫn `ok`, kèm ghi chú.
- Máy chỉ biết có tệp, không chứng minh được Codex đã viết nó. Kết quả nói đúng như vậy.
- Không nhận ngoại lệ, như luật `review`.

## Trước khi ra mắt (`--launch`)
`check --launch` chạy cả `--full`, chấm từng mục, in ra và dựng `ra-mat.html` ở gốc repo (không commit; chưa nằm trong `.gitignore` thì nhắc). Thoát 0 chỉ khi cả phần máy và phần chủ dự án đều đủ, còn lại thoát 1. Trang cũ bị bỏ ngay khi bắt đầu, nên lượt chạy hỏng giữa chừng không để lại kết luận của lần trước.

| Phần | Ở đâu |
|---|---|
| Chế độ `--launch` | `core/launch.mjs`. `check.mjs` đưa `runCheck` vào; tệp này không được import `check.mjs` |
| Chấm từng mục | `core/lib/launch-items.mjs`; riêng mục `kiem-du` ở `core/lib/launch-full.mjs` |
| Đọc `ra-mat.md` | `core/lib/launch-words.mjs` |
| Dựng trang | `core/lib/launch-page.mjs` |
| Đọc JUnit | `core/lib/junit.mjs` |
| Cấu trúc bảng từ migration, bảng dữ liệu cá nhân | `core/lib/personal-data.mjs` |

Mỗi mục là `ok`, `missing` (THIẾU), `unchecked` (CHƯA KIỂM, cũng chặn) hay `skipped` (chủ dự án bỏ qua, không chặn). Mục đã đạt mà có lời bỏ qua thì vẫn ghi là đạt. Phần nào đủ nhờ bỏ qua thì trang và chữ in ra ghi "ĐỦ, trong đó bỏ qua N mục", và trang không tô xanh kết luận đó.

| Mã mục | Đạt khi |
|---|---|
| `kiem-du` | `--full` thoát 0. Mức Nặng vừa bật mà `mutation` hay `review` chưa đạt thì mục này giải thích vì sao `--launch` chặt hơn `--full` chạy riêng. Luật `review` ở đây đòi báo cáo soát cho toàn bộ phần Nặng. Phép kiểm nào `not-applicable` thì mục này kể tên kèm lý do, dù đạt hay không |
| `quyen` | Luật `permissions` chạy và đạt. Chưa khai là thiếu. **Không bỏ qua được** |
| `bi-mat` | gitleaks đọc mọi nhánh trong toàn bộ lịch sử không thấy gì, hoặc mọi chỗ đều có trong bảng "Mã chỗ lộ". **Không bỏ qua được**. Bản tải nông là chưa kiểm. Repo có cấu hình gitleaks riêng thì trang nói ra |
| `lo-hong` | `pnpm audit`, `npm audit` theo từng lockfile không báo lỗ hổng mức cao trở lên đã có bản vá; lỗ hổng chưa có bản vá thì nêu tên. Không có mạng, công cụ lỗi, yarn: chưa kiểm |
| `ghim` | Mọi `package.json` có thư viện nằm trong một lockfile có trong git (kể cả lockfile của workspace ở thư mục cha); không có `*`, tên thẻ như `latest`, địa chỉ git không kèm mã commit |
| `loi-kin`, `dau-vao-lon`, `goi-don-dap`, `phien-het-han`, `tieu-de-bao-mat` | Test khai trong `launch.tests` có thật và xanh. Một test khai cho nhiều mục thì vẫn đạt, nhưng từng mục nêu ra |
| `du-lieu-ca-nhan` | Mọi bảng, mọi cột đã khai, và chủ dự án đã duyệt đúng bản đó. Thuộc phần máy, vì máy tự so được; riêng lời duyệt đọc từ `ra-mat.md` |
| `tran-chi-tieu`, `hai-lop`, `khoa-rieng`, `sao-luu`, `nut-dung` | Chủ dự án ghi ngày. Đây là phần chủ dự án |
| `khoa-sao-luu` | Như trên: đã cất khóa sao lưu ở nơi khác. Chỉ có khi `harness.json` khai `release.backup` |

### `harness.json`
`"launch": { "command": "pnpm exec vitest run --reporter=junit --outputFile={out}", "tests": { "loi-kin": "tên đầy đủ" } }`. Để trống (hay `null`) là chưa dùng: năm mục test thành thiếu, `--fast` và `--full` không đổi.
- `check` thay `{out}` bằng một tệp tạm đã đặt trong ngoặc kép, chạy lệnh một lần ở gốc repo, rồi đọc JUnit. Lệnh không thấy cơ sở dữ liệu trong `.env`.
- Tên so với thuộc tính `name` của `testcase`, đúng cả chuỗi (vitest ghi `nhóm > tên test`). Trùng tên thì mọi test cùng tên phải xanh. Test bị bỏ qua không phải là xanh.

### `ra-mat.md`
Chỗ duy nhất giữ lời của chủ dự án, ở gốc repo, là tệp canh gác. Claude Code phải hỏi trước khi sửa: luật ask `Edit(**/ra-mat.md)`, áp dụng cho mọi công cụ sửa tệp. Lệnh shell hay script tự ghi tệp thì luật này không chắc giữ được, nên vẫn cần `guard-files`. Mẫu: `skills/an-toan/templates/ra-mat.md`. Máy nhận ra bốn bảng bằng đúng dòng tiêu đề:

| Tiêu đề | Nghĩa |
|---|---|
| `Mã`, `Việc`, `Ngày` | Việc tự làm. Ngày trống là chưa làm |
| `Mã chỗ lộ`, `Ngày` | Khóa đã đổi. Mã tính từ commit, tệp, dòng, loại, do `--launch` in ra |
| `Mã nội dung`, `Ngày` | Bảng dữ liệu cá nhân đã duyệt. Mã tính từ nội dung cả tệp đó, nên sửa là phải duyệt lại |
| `Mã mục`, `Lý do`, `Ngày` | Mục bỏ qua. Riêng `kiem-du` phải viết `kiem-du: <mã luật>, <mã luật>` và chỉ che đúng những luật đó; luật khác đỏ hay chưa kiểm được thì mục lại chặn. `secrets` và `permissions` không bỏ qua được. Không ghi tên luật nào thì dòng không có tác dụng. `review` và `migration-safety` phải kèm mã, `review@<mã>`: nội dung đổi là hết hiệu lực |

Ngày viết `YYYY-MM-DD`. Ngày sai dạng, ngày ở tương lai, thiếu lý do, mã mục không có thật, bỏ qua `quyen` hay `bi-mat`, bảng có tiêu đề lạ: không có tác dụng và được nêu tên. Không bao giờ in giá trị bí mật.
- Bỏ qua `kiem-du` thì trang và chữ in ra kể nội dung lỗi đang bị che, mỗi luật tối đa 10 lỗi; điều người soát còn nêu thì kể hết.
- Mã đi kèm của `review` là mã toàn bộ phần Nặng, cộng cả các dấu hiệu nặng trong báo cáo nếu có. Của `migration-safety` là mã của các tệp SQL đang bị nêu, nên code khác đổi thì lời bỏ qua vẫn còn. Thiếu mã hay mã cũ thì mục `kiem-du` in lỗi đang có và đúng dòng phải ghi. Phép kiểm không chạy trọn thì không bỏ qua được.
- Ngày quá 180 ngày ở việc tự làm, bảng dữ liệu cá nhân và mục bỏ qua: ghi chú ngay cạnh, không chặn. Khóa đã đổi thì không nhắc, vì việc đó làm một lần là xong.
- `ra-mat.md` chưa commit, hay còn tệp nào sửa dở, thì chữ in ra cũng nói, không chỉ trên trang.

### Bảng dữ liệu cá nhân (`heavy.personalData`)
`| Bảng | Cột cá nhân | Cột khác | Thu để làm gì | Giữ bao lâu | Ai xem | Xóa thế nào |`, cột cách nhau bằng dấu phẩy. Không có cột cá nhân thì ghi `không có`, bốn ô sau để trống được.
- Bảng và cột thật lấy bằng cách đọc lần lượt các tệp khớp `migrations[].files`, theo tên tệp: tạo, thêm cột, bỏ, đổi tên. Bảng tạm không tính.
- Lệnh máy không hiểu mà có thể đổi bảng (khối `DO`, gọi hàm lạ, `CREATE TABLE … AS`, `LIKE`, phân vùng, tệp `down.sql`…) thì nêu tệp và dòng, mục này là chưa kiểm.

## Sao lưu và khôi phục (`release`)
Lệnh: `node harness/release.mjs <việc> --machine <tệp máy> [--root <repo>]`. Tên việc luôn đứng đầu, vì luật quyền khớp theo chỗ đó. Repo không khai `release` thì không việc nào chạy, và `check`, `--launch`, `init` như cũ. Chỉ có Postgres (14 tới 18). Phần phát hành (`pack`, `staging`, `production`, `rollback`, `restore-drill --all`) chưa có trong phiên bản này.

| Việc | Ai chạy, ở đâu | Làm gì |
|---|---|---|
| `backup` | Máy chủ, theo lịch | Gửi một bản dữ liệu rồi một bản phiếu |
| `restore-drill` | Theo lịch, nên khác máy với production | Dựng bản hợp lệ mới nhất trên cụm Postgres trắng, đối chiếu với phiếu, gửi kết quả vào kho |
| `restore` | **Chỉ chủ dự án**, gõ tên dự án ở cửa sổ thật | Khôi phục vào tên mới, đối chiếu, rồi mới hỏi có đổi chỗ không |
| `prune` | Phía kho, theo lịch | Soát giờ, dọn theo `keep`, ghi tệp trạng thái |
| `watch` | Một nơi ngoài máy chủ, theo lịch | Đọc tệp trạng thái, có điều đáng báo thì thoát 1. Không cầm khóa nào |

Mọi việc thoát 0 khi xong và ổn, còn lại thoát 1. Bộ khung không tự đặt lịch.

### `harness.json`
`"release": { "files": ["du-lieu/tep-tai-len"], "backup": { "maxAgeHours": 26, "drillDays": 35, "maxDownHours": 4, "keep": { "daily": 30, "weekly": 4, "monthly": 6 } } }`. Khai `"backup": {}` là nhận đủ các số mặc định ở trên. `files[]` là thư mục tệp người dùng tải lên, tính từ `filesRoot` của tệp máy. `maxDownHours` chưa có phép kiểm nào dùng, chỉ được in cạnh thời gian khôi phục thử. Khai xong thì chạy lại `init`: nó thêm `khoi-phuc-*/`, nơi `restore` lấy tệp của khách ra, vào `.gitignore`.

### Tệp máy
JSON, để ngoài repo, mỗi máy một tệp, chỉ chứa **đường dẫn** tới tệp bí mật chứ không chứa bí mật. Đường dẫn tương đối tính từ chỗ tệp máy. Trường lạ là lỗi.

| Trường | Việc cần | Nghĩa |
|---|---|---|
| `project` | mọi việc | Tên dự án, chữ thường không dấu, số, gạch nối. Cũng là tên để tách các dự án trong một kho |
| `databaseUrlFile` | `backup`, `restore` | Tệp chứa địa chỉ `postgres://…` nối được từ chính máy này |
| `repositoryUrlFile` | `backup`; `restore-drill`, `restore` khi không có `repositoryPath` | Tệp chứa địa chỉ kho `rest:http(s)://…` của rest-server chạy `--append-only` |
| `repositoryPath` | `prune` | Thư mục kho trên máy này, hoặc tên ổ đĩa ảo (volume) của Docker. Cạnh tệp máy có thư mục trùng tên thì hiểu là thư mục |
| `passwordFile` | mọi việc trừ `watch` | Tệp chứa khóa mã hóa của kho |
| `status` | `prune` ghi, `watch` đọc | Tệp trạng thái. Với `watch` có thể là địa chỉ `https://…` không kèm mật khẩu |
| `filesRoot`, `workDir` | không bắt buộc | Gốc của `files[]` (mặc định là gốc repo); chỗ để bản tạm chưa mã hóa (mặc định là thư mục tạm của hệ điều hành) |
| `postgresImage` | không bắt buộc | Ảnh có thêm phần mở rộng, ví dụ pgvector, phải kèm `@sha256:` |

Trên Linux và macOS, tệp bí mật mà nhóm hay người khác đọc được thì từ chối.

### Trong kho
Ba loại bản, phân biệt bằng nhãn, `host` là `project`:

| Nhãn | Nội dung |
|---|---|
| `du-lieu` | `app.dump` (`pg_dump -Fc`), `roles.sql` (không có mật khẩu), `harness.json`, `may-chu.json` (tệp máy), `files/<thư mục>` |
| `phieu`, `cua-<mã bản dữ liệu>` | `phieu.json` |
| `khoi-phuc-thu`, `dat` hoặc `khong-dat` | `ket-qua.json`: mã bản, tên bảng lệch. Không có dữ liệu khách |

**Hợp lệ** là bản dữ liệu có một bản phiếu chỉ tới nó. Nhiều phiếu cùng chỉ một bản thì chỉ phiếu tới kho sớm nhất có tác dụng, để phiếu gửi thêm sau không làm bản cũ trông như mới. Phiếu chỉ được gửi sau khi `pg_dump` thoát 0, `pg_restore --list` đọc được tệp, và restic thoát đúng 0 (mã 3, thiếu tệp nguồn, là hỏng).

`phieu.json`: `{ version, project, backup, at, postgres, database, tables, constraints, indexes, sequences, largeObjects, roles, files, diskPercent }`.
- **Khóa trước, chụp sau.** Liệt kê bảng ở một kết nối riêng, khóa mọi bảng (`access share`) trong giao dịch chính, rồi mới xuất ảnh chụp; danh sách trong ảnh chụp khác danh sách đã khóa thì làm lại. Chụp trước thì bảng bị viết lại lúc nâng cấp (đổi kiểu cột, `truncate`) hiện ra 0 dòng mà mọi bước vẫn khớp **[đo]**. Mỗi lần chờ khóa tối đa 0,8 giây, 20 lần, cách nhau 5 giây **[tạm]**; hết lượt thì dừng, không gửi gì. Phải dưới 1 giây (`deadlock_timeout` mặc định): khi hai bên chờ vòng nhau, sao lưu nhả trước lúc Postgres soát, nên bên nâng cấp không bị hủy **[đo]**. Nâng cấp chen vào giữa lúc đếm và lúc chép thì `pg_dump` bỏ sau 10 giây và lần sao lưu đó hỏng.
- **Migration nên đặt `lock_timeout`, khuyên 2 giây.** Khóa của sao lưu không cản app đọc ghi, nhưng cản lệnh đổi bảng, và nó được giữ suốt lúc đếm và chép. Migration không đặt `lock_timeout` thì xếp hàng sau bản sao lưu, và mọi câu của khách tới sau đó phải chờ theo nó. Đặt `set lock_timeout = '2s'` thì migration tự bỏ, khách chờ tối đa 2 giây, rồi chạy lại khi sao lưu xong. Bộ khung chưa tự đặt; lệnh phát hành sẽ làm việc này.
- Đếm và `pg_dump --snapshot` dùng chung ảnh chụp đó, nên có người đang ghi vẫn khớp **[đo]**.
- Không có bảng nào thì từ chối, không gửi gì.
- `files` là `{ count, dirs: { "<thư mục>": { count, bytes } } }`. Trước khi đụng tới cơ sở dữ liệu: thư mục có liên kết (symlink) thì dừng, nêu số lượng; thư mục về 0 tệp mà phiếu gần nhất ghi là có thì dừng, nêu tên. Cố ý bỏ hết thì bỏ thư mục đó khỏi `release.files`; khi đó `prune` sẽ hỏi xác nhận một lần vì thư mục biến mất khỏi phiếu. Lần đầu đã rỗng thì vẫn gửi, kèm một dòng nhắc.
- Chỉ mục hỏng (`indisvalid = false`) và sequence của phần mở rộng không tính, vì `pg_dump` không ghi chúng. Large object chỉ so số lượng, và `backup` nói ra điều đó.
- `tables["schema.bảng"]` là `{ rows, hash }`; `hash` là tổng mã băm từng dòng, không phụ thuộc thứ tự. Cố định múi giờ, kiểu ngày, kiểu khoảng thời gian, `search_path`.
- **Sequence không nằm trong ảnh chụp [đo]**: `pg_dump` đọc nó muộn hơn. Nên phiếu đọc sequence trước, và bản khôi phục chỉ phải **không nhỏ hơn** phiếu.
- `database` giữ cả chủ sở hữu, bảng mã, và thiết lập riêng (`alter database … set`), vì `pg_restore` vào tên khác thì bỏ mất.

### Dọn và tệp trạng thái (`prune`)
- Trước khi dọn, so giờ ghi trong **mọi** bản của dự án với giờ tệp của nó tới kho (giờ sửa tệp trong `snapshots/`). Lệch quá 1 giờ **[tạm]** ở bất kỳ bản nào: không dọn gì, ghi lý do. Bản dữ liệu ghi giờ lúc *bắt đầu* gửi, nên được trừ thời gian gửi mà chính nó khai; giờ đó không dùng để chọn bản giữ lại nên khai gian cũng vô ích.
- Giữ bản mới nhất của mỗi ngày, tuần, tháng (theo UTC) đủ số trong `keep`, tính theo giờ của phiếu. Giữ hoặc bỏ cả cặp. Bản không hợp lệ và kết quả khôi phục thử cũ thì bỏ sau 7 ngày; kết quả đạt mới nhất luôn giữ.
- **`keep.daily` là số ngày còn lấy lại được khi mất dữ liệu mà không ai hay.** Mặc định 30: mất kiểu nào, kể cả mất dần mà không thành báo động, thì bản cuối cùng của ngày trước lúc mất vẫn còn tới ngày thứ 28 **[mô phỏng, mỗi ngày một bản]**. Đặt nhỏ hơn thì thời gian này ngắn theo. Mỗi ngày chỉ giữ bản cuối, nên dữ liệu vừa có vừa mất trong cùng một ngày thì không chắc còn. Đừng đặt lịch sao lưu sát nửa đêm UTC (7 giờ sáng Việt Nam): bản và phiếu dễ rơi vào hai ngày khác nhau.
- `status`: `{ version, project, at, valid: { count, newestAt }, invalid, invalidRecent, unreadable, pruneStopped, shrunk, dipped, disk: { repository, server }, drill: { passedAt, lastFailed } }`. Giờ là giờ tới kho. `invalidRecent` là số bản hỏng tới trong 7 ngày qua; `unreadable` là số bản có phiếu hỏng, cũ hay mới. `shrunk`, `dipped` là danh sách `{ name, was, now }`; `name` là tên bảng hoặc `thư mục <tên>`, `now` là `null` khi không còn trong phiếu. Ghi cả khi việc dọn bị ngừng.
- **Mất gần hết (`shrunk`): không bỏ bản nào, `watch` thoát 1.** Là khi số dòng của bảng hoặc số tệp của thư mục còn dưới 1/20 lúc **ít nhất** trong 7 ngày trước, hoặc dưới 1/20 lúc ít nhất của ba ngày có sao lưu liền trước (mỗi ngày lấy bản cuối), mốc đó từ 20 trở lên; hoặc một bảng hay thư mục từng có nay không còn trong phiếu (đổi tên bảng cũng tính) **[tạm]**. Bảy ngày trước không có bản nào thì so với bản liền trước. Không tự hết theo ngày: chỉ hết khi dữ liệu về lại hoặc chủ dự án xác nhận. Chỗ còn hở: bảng vừa gần rỗng trong 7 ngày trước, dữ liệu đủ mới có một hai ngày rồi mất, và dữ liệu mất dần qua nhiều bản, thì chỉ bị nhắc trong khoảng 7 ngày; báo động có thể tới rất muộn hoặc không tới. Khi đó chỉ còn `keep.daily` che. Đổi lại, bảng hay đầy lên rồi xóa hết vẫn có lúc phải xác nhận: đầy một hai ngày rồi xóa thì 1 đến 6 lần trong 180 ngày; đầy từ ba ngày trở lên rồi xóa thì gần như lần xóa nào cũng phải, ví dụ mỗi tuần một lần là khoảng 26 lần **[mô phỏng]**.
- **Tụt quá nửa (`dipped`): chỉ nhắc**, không đổi mã thoát, vẫn dọn. Là khi còn dưới nửa lúc **nhiều** nhất trong 7 ngày mà chưa tới mức trên, kể cả bảng dưới 20 dòng về 0. `prune` và `watch` in tên cùng hai con số.
- **Lối ra khi chủ dự án cố ý xóa nhiều dữ liệu:** `prune` in cho mỗi chỗ một dòng `<giờ tới kho của bản mới nhất> "<tên>"`. Chủ dự án chép nguyên văn dòng của đúng chỗ đó vào tệp `<tên tệp máy>.xac-nhan.txt` cạnh tệp máy ở phía kho. Từ đó, riêng tên ấy chỉ so các bản tới từ giờ này trở đi, nên lần mất sau, kể cả cùng tên, vẫn bị báo (trừ chỗ còn hở nêu trên). Dòng trống và dòng bắt đầu bằng `#` được bỏ qua; trùng tên thì lấy giờ mới nhất; dòng sai dạng hay giờ ở tương lai là lỗi. Tệp nằm ở phía kho nên máy chủ không tự xác nhận được. Agent không được tự thêm.
- **Phiếu hỏng** (không đọc được, hoặc ghi mã của bản khác): bản đó tính là bản hỏng, không thay chỗ bản tốt nào, và không bao giờ bị tự bỏ. Tới kho trong 7 ngày qua thì ngừng dọn; cũ hơn thì không ngừng nữa, nhưng còn phiếu hỏng thì `prune` và `watch` còn nhắc.
- Trên Linux, `repositoryPath` là thư mục thì container chạy bằng chủ của thư mục đó, để rest-server còn đọc được tệp mới. Người chạy phải là chính chủ đó hoặc root.

### Báo động (`watch`)
Thoát 1 khi: không đọc được tệp trạng thái; tệp cũ quá `maxAgeHours`; không có bản hợp lệ hoặc bản mới nhất quá `maxAgeHours`; khôi phục thử chưa có, lần cuối không đạt, hay quá `drillDays`; việc dọn đang ngừng; `shrunk` khác rỗng; ổ đĩa trên 85% **[tạm]** hoặc không đo được; một giờ trong tệp trạng thái nằm ở tương lai. Chỉ nhắc, không đổi mã thoát: `dipped` khác rỗng; có bản hỏng tới trong 7 ngày qua xen với bản tốt; có phiếu hỏng, cũ hay mới. `--out <tệp>` ghi `{ at, project, ok, alarms, reminders }` ra tệp.

### Khôi phục
- **Vai trò:** chỉ tạo vai trò chưa có; vai trò đã có thì không đổi quyền. Nhóm hoặc thành viên vừa được tạo thì cấp lại quyền theo nhóm; cả hai đều có sẵn thì không tự cấp, chỉ kê ra phần thiếu. Mật khẩu không nằm trong bản sao lưu, chủ dự án đặt lại.
- **`restore-drill`:** Postgres trong container không có mạng, có trần RAM, không gắn ổ đĩa của máy. Cần chỗ trống bằng 2 lần cỡ cơ sở dữ liệu cộng byte của tệp tải lên, thiếu thì dừng trước khi làm. Xong hay hỏng đều tắt container, dữ liệu mất theo.
- **Chỗ trống khi `restore`:** in cỡ cần và chỗ trống ở `filesRoot` trước khi hỏi tên dự án; thiếu chỗ cho tệp thì dừng. Chỗ trống ở máy chủ Postgres thì không đo được, chỉ nêu cỡ cần.
- **`restore`:** lấy code của chính nó và `harness.json` từ `origin/<nhánh chính>` ra một thư mục sạch. Tạo `<tên cũ>_kp_<giờ>`, không bao giờ đè hay xóa cơ sở dữ liệu có sẵn; hỏng giữa chừng thì cái mới cũng để nguyên và nêu tên. Tệp vào `<filesRoot>/khoi-phuc-<giờ>/`. Khớp phiếu thì mới hỏi đổi chỗ: đổi tên cái đang có thành `<tên>_cu_<giờ>` và cái mới thành tên cũ, trong một giao dịch. `<tên cũ>` bị cắt còn tối đa 44 byte để cả tên không quá 63 byte. App còn đang nối thì Postgres từ chối; tắt app rồi gõ lại. Tệp thì chủ dự án tự chuyển. `--backup <mã>` để chọn bản khác bản mới nhất.

### Docker
Công cụ Postgres (cùng số bản với máy nguồn) và restic chạy bằng ảnh ghim theo digest trong `core/lib/release-docker.mjs`; máy chưa có thì Docker tự tải lần đầu. Mỗi việc bật mỗi công cụ một container `harness-sl-<mã>` rồi gọi mọi lệnh trong đó, xong hay hỏng đều dừng, và tự tắt sau một ngày nếu tiến trình bị giết ngang. Đầu mỗi việc trừ `watch`, có thư mục tạm hay container `harness-sl-*` của lần chạy khác thì nêu tên, không tự xóa vì có thể một việc khác đang chạy. Tham số trong địa chỉ cơ sở dữ liệu mà công cụ không dùng (mọi thứ trừ `sslmode`) thì `backup` nêu tên. Địa chỉ trỏ về chính máy này thì Linux dùng mạng của máy, Windows và macOS đi qua `host.docker.internal`. `test/release-real.test.mjs` và `test/release-faults.test.mjs` cần Docker, không có là đỏ.

### Không được in
Khóa, địa chỉ kho, địa chỉ cơ sở dữ liệu, nội dung dòng. Lời lỗi của `pg_dump`, `pg_restore`, `psql`, `restic`, `docker` có thể chứa cả ba, nên không in lại: chỉ dịch các lỗi đã biết sang câu của bộ khung, lỗi lạ thì in tên công cụ và mã thoát. Bí mật tới container bằng tệp gắn chỉ đọc, không qua tham số lệnh hay biến môi trường.

### Giới hạn
- Quyền cấp ở mức cơ sở dữ liệu (`grant connect on database`) và tablespace không được khôi phục; `restore` nhắc về quyền lúc xong. Bảng ngoài (foreign table) và bảng của phần mở rộng không được đếm.
- Ai giữ khóa thì đọc được mọi bản. Máy chủ bị chiếm có thể gửi bản rác đúng giờ mỗi ngày; chỉ khôi phục thử và `shrunk` thấy được.
- Chép kho sang chỗ khác mà không giữ giờ của tệp thì `prune` sẽ ngừng dọn.

## Lệnh của repo và cơ sở dữ liệu
Mọi luật chạy lệnh của repo (`commands`, `postgres-tests`, `evidence`, `permissions`, `mutation`, `migration-rollback`, và lệnh test của `--launch`) lấy môi trường từ `repoEnv` trong `core/lib/repo-env.mjs`. Hàm này **đặt đè** chứ không gỡ: biến trống thì thư viện nạp `.env` điền ngay địa chỉ thật vào.

| Biến | Lệnh nhận được |
|---|---|
| `DATABASE_URL` | `<giao thức>://bo_khung@127.0.0.1:1/bo_khung_chan_dia_chi_that`, hợp lệ mà không nối được. Giao thức lấy theo giá trị do môi trường đặt, rồi tới `.env`, rồi tới tệp mẫu (`.env.example`); không biết thì `postgres`. SQLite (`file:`, `sqlite:`, đường dẫn tệp) thì là một tệp tạm trống, mỗi lệnh một tệp, dọn khi `check` thoát; `:memory:` để nguyên. Ở migration là đúng cơ sở dữ liệu thử |
| Biến bất kỳ trong tệp `.env*`, `*.env` ở gốc repo hay thư mục chạy lệnh, có giá trị là địa chỉ cơ sở dữ liệu | Như trên. Giá trị thật chỉ được đọc để nhận dạng, không in, không giữ |
| `PGHOST` | Một tên máy không có thật. Địa chỉ có ghi tên máy thì không bị ảnh hưởng |
| `DATABASE_URL_TEST` | Giữ của người gọi. Ở `postgres-tests` là một cơ sở dữ liệu trống vừa tạo; chuỗi rỗng ở `mutation` và test nhanh của bản cũ. Không đặt thì test vẫn đọc được từ `.env`: tên có chữ `TEST` được coi là cơ sở dữ liệu dành cho test |

- `postgres-tests` tạo cho mỗi package một cơ sở dữ liệu `harness_pgtest_<mã>` rồi bỏ đi, cả khi hỏng hay quá giờ. Test phải tự dựng cấu trúc, và tài khoản trong `DATABASE_URL_TEST` cần quyền tạo cơ sở dữ liệu. Repo không cài `pg`, hay địa chỉ không phải Postgres ở máy này, thì chạy thẳng như trước và có ghi chú.
- Lệnh hỏng mà có biến đã bị đặt đè thì dòng cách sửa luôn nói ra: tên biến, và nó đến từ môi trường hay từ tệp nào. Test dùng SQLite thì lệnh phải tự chạy migration trước. Test chỉ biết đọc `DATABASE_URL` thì sửa để đọc `DATABASE_URL_TEST`, hoặc đặt biến ngay trong lệnh đã khai.
- **Giới hạn:** app nạp `.env` với `override: true`, đọc thẳng tệp, để địa chỉ ở tệp cấu hình khác hoặc ghi rời từng phần (`DB_HOST`, `DB_USER`…), hay tự đặt biến trong lệnh thì máy không chặn được. Cũng lọt nguyên giá trị thật, trừ tên `DATABASE_URL`: biến khác (`POSTGRES_URL`, `DIRECT_URL`) có sẵn trong môi trường mà không ghi trong `.env`; tên tình cờ có chữ `TEST` (`LATEST_DATABASE_URL`); giá trị ghép từ biến khác (`"${E}"`); giao thức lạ như `prisma+postgres://`, `jdbc:postgresql://`.

## Quy ước chung
- Node từ 22.12, chỉ dùng thư viện có sẵn của Node trong `core/` và `init/`. Công cụ ngoài (dependency-cruiser, gitleaks) lấy từ repo đích hoặc máy; thiếu thì `unchecked`, không tự tải.
- Quét ranh giới (luật 8, 9) đọc được TypeScript dưới 7, và từ 7.1 khi repo có dependency-cruiser từ 18.8. Bản khác, gói cài hỏng hay cài thiếu là `unchecked`, trên CI là đỏ. Lần cài đầu (chưa có `installed.json` và chưa có tệp nào trong `harness/`) mà không quét được vì bất kỳ lý do gì thì `init` dừng lại, và chỉ lối ra là tự viết `harness.json` để trống ba mục thư mục ranh giới. Riêng repo mới được chép tính năng mẫu thì `init` chỉ xét số bản, không quét; TypeScript 7.0 thì dừng cả khi chưa cài công cụ quét. Repo không cài gói `typescript` mà code giao diện dẫn tới tệp `.ts` cũng là `unchecked`; import qua bí danh thì chỉ có ghi chú. `test/typescript-7.test.mjs` quét bằng TypeScript 7.1.2 thật và đòi kết quả trùng với TypeScript 6; gói của nó cài bằng `npm ci` trong `test/typescript-7`. Lệnh cài mà `init` in ra ghim `dependency-cruiser@18`, vì npm trên Node 25 tự chọn bản 17, bản đó không đọc được TypeScript 7.
- Chạy được trên Windows và Linux, đường dẫn có dấu cách và tiếng Việt. Đường dẫn trong kết quả dùng `/`.
- Tên biến, hàm tiếng Anh; lời cho người đọc và chú thích tiếng Việt có dấu.
- Test: `node --test`, đặt ở `test/<tên>.test.mjs`, dùng `test/helpers.mjs`. Mỗi luật có ít nhất một ca đỏ và một ca xanh.
- Kho này công khai: không tên, đường dẫn hay số liệu của dự án thật.

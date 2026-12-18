// Phần trợ giúp cho kịch bản: làm lại dữ liệu trước mỗi ví dụ, chụp sau mỗi bước, chụp màn hình cuối khi trang đã yên.
// Kịch bản không tự chụp và không tự kết luận. Tệp này không import Playwright; kịch bản truyền test vào.
// Thứ nó ghi lại đi qua tệp đính kèm của test, tên bắt đầu bằng "harness:", bộ ghi reporter.mjs đọc ra.
const QUIET_MS = 500;
const FINAL_LIMIT_MS = 10_000;
// Ảnh của bước chỉ để người xem hiểu, không dùng để so, nên chờ ngắn và không yên cũng chụp.
const STEP_QUIET_MS = 150;
const STEP_LIMIT_MS = 2_000;
const POLL_MS = 50;
// Kết nối mở mãi theo thiết kế, không phải là đang chờ dữ liệu.
const ALWAYS_OPEN = new Set(['eventsource', 'websocket', 'ping']);
const RESET_PATH = '/__thu/lam-lai';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const visibleText = (page) => page.evaluate(() => document.body?.innerText ?? '');

const watched = new WeakMap();

/** Theo dõi các yêu cầu mạng đang chờ của một trang, từ lúc gọi. */
function watch(page) {
  if (!watched.has(page)) {
    const pending = new Set();
    page.on('request', (r) => { if (!ALWAYS_OPEN.has(r.resourceType())) pending.add(r); });
    for (const event of ['requestfinished', 'requestfailed']) page.on(event, (r) => pending.delete(r));
    watched.set(page, { pending, fromStart: page.url() === 'about:blank' });
  }
  return watched.get(page);
}

/** Chờ tới khi không còn yêu cầu nào đang chờ và chữ không đổi trong quiet ms. Trả { text, problem }. */
async function settle(page, quiet, deadline) {
  const state = watch(page);
  if (!state.fromStart) {
    // Trang đã mở trước bước đầu tiên nên có yêu cầu mình không thấy: nhờ trình duyệt báo lúc mạng rảnh.
    await page.waitForLoadState('networkidle', { timeout: Math.max(1, deadline - Date.now()) }).catch(() => {});
    state.fromStart = true;
  }
  let text = null;
  let since = Date.now();
  while (Date.now() < deadline) {
    const now = await visibleText(page).catch(() => null); // trang đang chuyển thì chưa đọc được
    if (now === null || now !== text || state.pending.size) { text = now; since = Date.now(); } else if (Date.now() - since >= quiet) return { text, problem: null };
    await sleep(POLL_MS);
  }
  const waiting = [...state.pending].slice(0, 3).map((r) => `${r.method()} ${new URL(r.url()).pathname}`);
  return { text: text ?? '', problem: waiting.length ? `còn chờ ${waiting.join(', ')}` : 'chữ trên trang còn đổi' };
}

const shoot = (page, options) => page.screenshot({ scale: 'css', animations: 'disabled', ...options });

/**
 * Chữ nằm trong khung bị cắt: có trong trang nên máy đọc được, nhưng người nhìn có thể không thấy hết.
 * Khung một hai điểm ảnh là chữ dành cho trình đọc màn hình, không tính.
 */
const clippedText = (page) => page.evaluate(() => {
  const cuts = (value) => value === 'hidden' || value === 'clip';
  return [...document.body.querySelectorAll('*')].filter((el) => {
    if (el.clientWidth <= 2 || el.clientHeight <= 2) return false;
    const { overflowX, overflowY } = getComputedStyle(el);
    return (cuts(overflowX) && el.scrollWidth > el.clientWidth + 1) || (cuts(overflowY) && el.scrollHeight > el.clientHeight + 1);
  }).map((el) => (el.innerText ?? '').trim().slice(0, 2000)).filter(Boolean).slice(0, 20);
}).catch(() => []);

/** Màn hình cuối: chữ đọc trước và sau khi chụp phải như nhau, để thứ máy so cũng là thứ trong ảnh. */
async function captureFinal(page) {
  const deadline = Date.now() + FINAL_LIMIT_MS;
  for (;;) {
    const { text, problem } = await settle(page, QUIET_MS, deadline);
    const image = await shoot(page, { fullPage: true });
    if (problem) return { text, image, problem: `quá ${FINAL_LIMIT_MS / 1000} giây trang chưa yên (${problem})` };
    const clipped = await clippedText(page);
    if (!watch(page).pending.size && await visibleText(page).catch(() => null) === text) return { text, image, problem: null, clipped };
  }
}

module.exports = { evidence };

function evidence(test) {
  let last = null;
  let count = 0;
  const contexts = new Set();
  const attachJson = (name, value) => test.info().attach(name, { body: JSON.stringify(value), contentType: 'application/json' });
  const attachImage = (name, body) => (body ? test.info().attach(name, { body, contentType: 'image/png' }) : undefined);

  test.beforeEach(async ({ baseURL }) => {
    last = null;
    count = 0;
    if (!baseURL) throw new Error('cấu hình Playwright chưa khai use.baseURL là địa chỉ của bản chạy thử');
    const url = new URL(RESET_PATH, baseURL);
    const answer = await fetch(url, { method: 'POST' }).then(async (r) => (r.ok ? r.json() : null)).catch(() => null);
    if (!answer?.ok) throw new Error(`bản chạy thử ở ${url.origin} không trả lời đúng POST ${RESET_PATH} nên không làm lại được dữ liệu giả`);
    await attachJson('harness:reset', { run: answer.run ?? null });
  });

  test.afterEach(async () => {
    if (!last) return;
    const { page, who } = last;
    let final = { text: '', image: null, problem: 'trang của bước cuối đã bị đóng' };
    if (!page.isClosed()) {
      try { final = await captureFinal(page); } catch (e) { final = { text: '', image: null, problem: `không chụp được: ${e.message.split('\n')[0]}` }; }
    }
    await attachJson('harness:final', { who, text: final.text, problem: final.problem, clipped: final.clipped ?? [] });
    await attachImage('harness:final:image', final.image);
    // Đóng ở đây để trang của ví dụ này không gọi tiếp vào dữ liệu của ví dụ sau.
    for (const context of contexts) await context.close().catch(() => {});
    contexts.clear();
  });

  return {
    async step(page, who, say, action) {
      if (typeof who !== 'string' || !who.trim() || typeof say !== 'string' || !say.trim() || typeof action !== 'function') {
        throw new Error("step cần đủ: trang, tên người đang làm, câu lời thường, việc phải làm. Ví dụ: step(lan, 'Lan', 'bấm Mượn', async () => { … })");
      }
      const name = `harness:step:${count++}`;
      last = { page, who };
      watch(page);
      contexts.add(page.context());
      await test.step(`${who}: ${say}`, async () => {
        let error = null;
        try { await action(); } catch (e) { error = e; }
        let image = null;
        if (!page.isClosed()) {
          await settle(page, STEP_QUIET_MS, Date.now() + STEP_LIMIT_MS).catch(() => {});
          image = await shoot(page).catch(() => null);
        }
        await attachJson(name, { who, say, ok: !error, error: error?.message ?? null });
        await attachImage(`${name}:image`, image);
        if (error) throw error;
      });
    },
  };
}

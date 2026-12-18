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
    const dialogs = [];
    page.on('dialog', (d) => {
      // "Rời trang?" là câu của trình duyệt, không phải của app; từ chối nó là giữ trang lại, kịch bản không đi tiếp được.
      const leaving = d.type() === 'beforeunload';
      if (!leaving) dialogs.push(d.message());
      // Có người nghe thì Playwright thôi tự đóng hộp thoại; kịch bản có tự xử lý thì để phần đó cho nó.
      if (page.listenerCount('dialog') + page.context().listenerCount('dialog') <= 1) (leaving ? d.accept() : d.dismiss()).catch(() => {});
    });
    watched.set(page, { pending, dialogs, fromStart: page.url() === 'about:blank' });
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
 * Chữ nằm trong khung bị cắt, trong suốt, cỡ 0 hay nằm ngoài trang: có trong trang nên máy đọc được, nhưng
 * người nhìn có thể không thấy. Khung một hai điểm ảnh là chữ dành cho trình đọc màn hình, không tính.
 */
const clippedText = (page) => page.evaluate(() => {
  const cuts = (value) => value === 'hidden' || value === 'clip';
  const clear = (color) => /^rgba\(.*, 0\)$|^transparent$/.test(color);
  const isCut = (el) => {
    const { overflowX, overflowY } = getComputedStyle(el);
    return (cuts(overflowX) && el.scrollWidth > el.clientWidth + 1) || (cuts(overflowY) && el.scrollHeight > el.clientHeight + 1);
  };
  const isUnseen = (el) => {
    const { opacity, fontSize, color, backgroundClip } = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    // Chữ chuyển sắc: màu chữ trong suốt để nền hiện qua nét chữ, người dùng vẫn đọc được.
    const painted = backgroundClip.includes('text');
    return Number(opacity) === 0 || parseFloat(fontSize) === 0 || (clear(color) && !painted) || box.right + scrollX <= 0 || box.bottom + scrollY <= 0;
  };
  const found = [];
  const walk = (el) => {
    if (getComputedStyle(el).display === 'none') return; // vốn không nằm trong chữ của trang, kể cả <script>
    const tiny = el.clientWidth <= 2 || el.clientHeight <= 2;
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim());
    const unseen = own ? isUnseen(el) : Number(getComputedStyle(el).opacity) === 0;
    if (unseen || (!tiny && isCut(el))) found.push(el);
    if (!unseen) for (const child of el.children) walk(child); // đã ẩn thì con nằm trong đó rồi, đừng đếm hai lần
  };
  for (const child of document.body.children) walk(child);
  return found.map((el) => (el.innerText ?? '').trim().slice(0, 2000)).filter(Boolean).slice(0, 20);
}).catch(() => []);

/** Chữ người dùng có thể thấy mà không nằm trong chữ của trang. used: trang của các bước, không phải cửa sổ lạ. */
async function outsideText(page, used) {
  const read = async (where, target) => ({ where, text: (await visibleText(target).catch(() => '')).slice(0, 5000) });
  const frames = page.frames().filter((f) => f !== page.mainFrame());
  const windows = page.context().pages().filter((p) => p !== page && !used.has(p) && !p.isClosed());
  const found = await Promise.all([...frames.map((f) => read('khung nhúng', f)), ...windows.map((w) => read('cửa sổ khác', w))]);
  return [...found, ...watch(page).dialogs.map((text) => ({ where: 'hộp thoại', text }))].filter((o) => o.text.trim());
}

/** localhost và 127.0.0.1 cùng cổng là một máy chủ. */
const originOf = (url) => { try { const u = new URL(url); return `${u.protocol}//${u.host.replace(/^localhost(?=:|$)|^\[::1\]/, '127.0.0.1')}`; } catch { return url; } };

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
  let home = null;
  const contexts = new Set();
  const used = new Set();
  const attachJson = (name, value) => test.info().attach(name, { body: JSON.stringify(value), contentType: 'application/json' });
  const attachImage = (name, body) => (body ? test.info().attach(name, { body, contentType: 'image/png' }) : undefined);

  test.beforeEach(async ({ baseURL }) => {
    last = null;
    count = 0;
    if (!baseURL) throw new Error('cấu hình Playwright chưa khai use.baseURL là địa chỉ của bản chạy thử');
    home = baseURL;
    used.clear();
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
      const at = originOf(page.url());
      if (!final.problem && at !== originOf(home)) final.problem = `trang cuối ở ${at}, không phải bản chạy thử`;
    }
    await attachJson('harness:final', {
      who, text: final.text, problem: final.problem, clipped: final.clipped ?? [],
      outside: page.isClosed() ? [] : await outsideText(page, used), size: page.viewportSize(),
    });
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
      used.add(page);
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

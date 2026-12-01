/**
 * tools/css-probe.js —— 查一个控件在画布上的真实计算样式
 *
 * 排查"CSS 写了但没生效"用的：加载编辑器、点出一个控件、
 * 直接读 getComputedStyle 和已加载样式表里的规则文本。
 *
 *   node tools/css-probe.js lv_calendar_create
 */
'use strict';
const { spawn } = require('child_process');
const path = require('path'), os = require('os');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const ROOT = path.resolve(__dirname, '..');
const URL = 'file:///' + ROOT.replace(/\\/g, '/') + '/index.html';
const TYPE = process.argv[2] || 'lv_calendar_create';
const PORT = 9371;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const proc = spawn(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars',
    '--window-size=1600,1000', '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + path.join(os.tmpdir(), 'lvgl-probe-' + Date.now()), 'about:blank'],
    { stdio: 'ignore' });
  try {
    let page = null;
    for (let i = 0; i < 40; i++) {
      try {
        const l = await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json();
        page = l.find((t) => t.type === 'page'); if (page) break;
      } catch (e) { await sleep(250); }
    }
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    let id = 0; const pend = new Map();
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.id && pend.has(m.id)) {
        const p = pend.get(m.id); pend.delete(m.id);
        m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result);
      }
    };
    const send = (m, p) => new Promise((res, rej) => {
      const i = ++id; pend.set(i, { resolve: res, reject: rej });
      ws.send(JSON.stringify({ id: i, method: m, params: p || {} }));
    });
    const ev = async (x) => {
      const r = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) {
        const d = r.exceptionDetails;
        throw new Error('页面异常: ' + ((d.exception && d.exception.description) || d.text));
      }
      return r.result.value;
    };

    await send('Runtime.enable');
    await send('Page.navigate', { url: URL });
    await sleep(1500);

    const out = await ev(`(async () => {
      // 点控件库按钮创建一个控件
      const btn = [...document.querySelectorAll('.pal-btn')]
        .find(b => (b.title || '').split('→')[0].trim() === ${JSON.stringify(TYPE.replace('_create', ''))});
      if (!btn) return { err: '控件库没有 ' + ${JSON.stringify(TYPE)} };
      btn.click();
      await new Promise(r => setTimeout(r, 300));

      const el = document.querySelector('.el.' + ${JSON.stringify(TYPE.replace('lv_', '').replace('_create', ''))}) ||
                 [...document.querySelectorAll('.el')].pop();
      const cs = getComputedStyle(el);
      const cls = el.className;

      return { cls, bg: cs.backgroundColor, color: cs.color, border: cs.borderColor,
               opacity: cs.opacity, inlineBg: el.style.background || '(无)' };
    })()`);
    console.log(JSON.stringify(out, null, 2));
  } finally {
    proc.kill();
  }
})().catch((e) => { console.error('失败:', e.message); process.exit(1); });

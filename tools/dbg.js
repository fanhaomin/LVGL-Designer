/**
 * dbg.js —— 在示例页里跑一段表达式并打印结果（排查画布 DOM 用）
 *   node tools/dbg.js "表达式"
 */
const { spawn } = require('child_process');
const path = require('path');
const os = require('os');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const ROOT = path.resolve(__dirname, '..');
const URL = 'file:///' + ROOT.replace(/\\/g, '/') + '/index.html';
const EXPR = process.argv[2];
const PORT = 9471;
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const proc = spawn(EDGE, ['--headless=new', '--disable-gpu', '--disable-extensions',
    '--force-device-scale-factor=1', '--window-size=1600,1000',
    '--remote-debugging-port=' + PORT, '--user-data-dir=' + path.join(os.tmpdir(), 'lvgl-dbg'),
    'about:blank'], { stdio: 'ignore' });
  try {
    let page = null;
    for (let i = 0; i < 40; i++) {
      try {
        const l = await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json();
        page = l.find(t => t.type === 'page'); if (page) break;
      } catch (e) {}
      await sleep(250);
    }
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0; const pend = new Map();
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    ws.onmessage = e => {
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
    const ev = async x => {
      const r = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails.exception || r.exceptionDetails.text));
      return r.result.value;
    };
    await send('Page.enable');
    await send('Page.navigate', { url: URL });
    await sleep(1200);
    await ev('window.confirm = () => true; document.getElementById("btn-demo").click()');
    await sleep(700);
    console.log(await ev(EXPR));
  } finally {
    proc.kill();
  }
})().catch(e => { console.error('失败:', e.message); process.exit(1); });

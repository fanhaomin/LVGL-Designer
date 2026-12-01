/** 临时：抓浏览器端报错 */
'use strict';
const { spawn } = require('child_process');
const path = require('path');
const os = require('os');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9477;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const proc = spawn(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars',
    '--force-device-scale-factor=1', '--window-size=1600,1000',
    '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + path.join(os.tmpdir(), 'lvgl-dbgsim'), 'about:blank'], { stdio: 'ignore' });
  try {
    let page = null;
    for (let i = 0; i < 40; i++) {
      try {
        const l = await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json();
        page = l.find((t) => t.type === 'page'); if (page) break;
      } catch (e) {}
      await sleep(250);
    }
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((r) => ws.addEventListener('open', r));
    let id = 0; const pend = new Map();
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(e.data);
      if (m.id && pend.has(m.id)) {
        const p = pend.get(m.id); pend.delete(m.id);
        m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
        return;
      }
      if (m.method === 'Runtime.exceptionThrown') {
        const d = m.params.exceptionDetails;
        console.log('EXC:', (d.exception && d.exception.description) || d.text);
      }
      if (m.method === 'Network.requestWillBeSent' && /api\/live/.test(m.params.request.url)) {
        console.log('NET >>', m.params.request.method, m.params.request.url);
      }
      if (m.method === 'Network.responseReceived' && /api\/live/.test(m.params.response.url)) {
        console.log('NET <<', m.params.response.status, m.params.response.url);
      }
      if (m.method === 'Network.loadingFailed') {
        console.log('NET !!', m.params.errorText, m.params.blockedReason || '');
      }
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type !== 'log') {
        console.log('CONSOLE[' + m.params.type + ']:',
          m.params.args.map((a) => a.value || a.description || a.type).join(' '));
      }
    });
    const send = (method, params) => new Promise((res, rej) => {
      const i = ++id; pend.set(i, { resolve: res, reject: rej });
      ws.send(JSON.stringify({ id: i, method, params: params || {} }));
    });
    const ev = async (x) => {
      const r = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text);
      return r.result.value;
    };
    await send('Runtime.enable');
    await send('Page.enable');
    await send('Network.enable');
    await send('Page.navigate', { url: 'http://127.0.0.1:5178/' });
    await sleep(1400);
    await ev('window.confirm = () => true; document.getElementById("btn-demo").click()');
    await sleep(900);
    /* 先在页面里自己发一次，看是不是 fetch 本身的问题 */
    console.log('-- raw fetch --');
    const raw = await ev(`(async () => {
      const t = Date.now();
      try {
        const r = await fetch('/api/live', { method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ doc: window.__doc ? window.__doc : null, screenId: 'x' }) });
        return 'status ' + r.status + ' in ' + (Date.now() - t) + 'ms';
      } catch (e) { return 'ERR ' + e.message + ' in ' + (Date.now() - t) + 'ms'; }
    })()`);
    console.log(raw);

    console.log('-- click 真机 --');
    await ev('document.getElementById("btn-run").click()');
    await sleep(15000);
    console.log('state:', JSON.stringify(await ev(`({
      canvasHidden: document.getElementById('sim-canvas').hidden,
      waitHidden: document.getElementById('sim-wait').hidden,
      errHidden: document.getElementById('sim-err').hidden,
      err: document.getElementById('sim-err').textContent,
      wait: document.getElementById('sim-wait').textContent,
      w: document.getElementById('sim-canvas').width,
      stats: window.__simStats ? window.__simStats() : null
    })`)));
  } finally { proc.kill(); }
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });

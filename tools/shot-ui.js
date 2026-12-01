/**
 * 编辑器整界面截图：用来评估布局、留白、字级与配色。
 *
 *   node tools/shot-ui.js            默认 1600x1000
 *   node tools/shot-ui.js 1920 1200
 *   node tools/shot-ui.js 1440 900
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path'), os = require('os');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const ROOT = path.resolve(__dirname, '..');
const URL = 'file:///' + ROOT.replace(/\\/g, '/') + '/index.html';
const W = Number(process.argv[2]) || 1600;
const H = Number(process.argv[3]) || 1000;
const PORT = 9351 + (W % 7);
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const proc = spawn(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars',
    '--disable-extensions', '--force-device-scale-factor=1',
    '--window-size=' + W + ',' + H, '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + path.join(os.tmpdir(), 'lvgl-ui-' + W), 'about:blank'], { stdio: 'ignore' });
  try {
    let page = null;
    for (let i = 0; i < 40; i++) {
      try {
        const l = await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json();
        page = l.find(t => t.type === 'page'); if (page) break;
      } catch (e) {}
      await sleep(250);
    }
    if (!page) throw new Error('拿不到调试目标');

    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0; const pend = new Map();
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    const errors = [];
    ws.onmessage = e => {
      const m = JSON.parse(e.data);
      if (m.id && pend.has(m.id)) {
        const p = pend.get(m.id); pend.delete(m.id);
        m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result);
      }
      if (m.method === 'Runtime.exceptionThrown') {
        const d = m.params.exceptionDetails;
        errors.push('异常 ' + ((d.exception && d.exception.description) || d.text));
      }
      if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') {
        errors.push('日志 ' + m.params.entry.text);
      }
    };
    const send = (m, p) => new Promise((res, rej) => {
      const i = ++id; pend.set(i, { resolve: res, reject: rej });
      ws.send(JSON.stringify({ id: i, method: m, params: p || {} }));
    });
    const ev = async x => {
      const r = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error('页面内异常: ' +
        ((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text));
      return r.result.value;
    };

    await send('Runtime.enable');
    await send('Log.enable');
    await send('Page.enable');
    /* 每次改完 CSS 都要真的看到新样式：file:// 也会走缓存 */
    await send('Network.enable').catch(() => {});
    await send('Network.setCacheDisabled', { cacheDisabled: true }).catch(() => {});
    await send('Page.navigate', { url: URL });
    await sleep(1400);

    if (process.argv[5] === 'coder') { await ev("document.getElementById('btn-code').click()"); await new Promise(r=>setTimeout(r,700)); }
    await ev('document.body.offsetHeight');
    await sleep(300);

    const name = process.argv[4] || ('ui-' + W);
    const png = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    const file = path.join(ROOT, '_' + name + '.png');
    fs.writeFileSync(file, Buffer.from(png.data, 'base64'));

    /* 顺带把关键区块的实际尺寸打出来，改布局时不用靠猜 */
    const box = await ev(`(()=>{
      const g=s=>{const e=document.querySelector(s); if(!e) return null;
        const r=e.getBoundingClientRect();
        return s+' '+Math.round(r.width)+'x'+Math.round(r.height)+' @'+Math.round(r.x)+','+Math.round(r.y);};
      return [ '.topbar','.left','.stage','.right','.device','.device-wrap','#palette','#tree','#styles','#inspector' ]
        .map(g).filter(Boolean).join('\\n');
    })()`);
    console.log(box);
    console.log('异常：' + (errors.length ? errors.join(' | ') : '无'));
    console.log('-> ' + path.basename(file));
  } finally {
    proc.kill();
  }
})().catch(e => { console.error('失败:', e.message); process.exit(1); });

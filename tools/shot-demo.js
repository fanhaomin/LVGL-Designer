/**
 * shot-demo.js —— 截「示例工程」在编辑器里的样子
 *
 *   node tools/shot-demo.js           1600x1000 整窗 + 画布单独一张
 *   node tools/shot-demo.js 1920 1200
 *
 * 两张图各有用处：
 *   smart-home.png         只看设计本身，用来判断排版、字级、配色
 *   smart-home-editor.png  连编辑器一起，用来看画布在真实窗口里的大小关系
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const ROOT = path.resolve(__dirname, '..');
const BASE = process.env.SHOT_URL || ('file:///' + ROOT.replace(/\\/g, '/') + '/index.html');
const W = Number(process.argv[2]) || 1600;
const H = Number(process.argv[3]) || 1000;
const PORT = 9411 + (W % 5);
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const proc = spawn(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars',
    '--disable-extensions', '--force-device-scale-factor=1',
    '--window-size=' + W + ',' + H, '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + path.join(os.tmpdir(), 'lvgl-demo-' + W), 'about:blank'], { stdio: 'ignore' });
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
    await send('Network.enable').catch(() => {});
    await send('Network.setCacheDisabled', { cacheDisabled: true }).catch(() => {});
    await send('Page.navigate', { url: BASE });
    await sleep(1300);

    /* 载入示例。confirm 是阻塞对话框，headless 下会卡住 —— 先换掉它 */
    await ev('window.confirm = () => true; document.getElementById("btn-demo").click()');
    await sleep(900);
    await ev('document.body.offsetHeight');
    await sleep(200);

    /* 可选：连真机预览一起截（需要先起 node sim/server.js，用 SHOT_URL=http://localhost:5178 跑） */
    if (process.argv[4] === 'sim') {
      await ev('document.getElementById("btn-run").click()');
      for (let i = 0; i < 60; i++) {
        await sleep(400);
        const done = await ev('!document.getElementById("sim-canvas").hidden || !document.getElementById("sim-err").hidden');
        if (done) break;
      }
      /* 多等一会儿，让首屏那几帧画完（LVGL 的转场要几帧才稳） */
      await sleep(900);
      const modal = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(ROOT, 'shots', 'smart-home-sim.png'), Buffer.from(modal.data, 'base64'));
    }

    /* 1. 整窗 */
    const full = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(ROOT, 'shots', 'smart-home-editor.png'), Buffer.from(full.data, 'base64'));

    /* 2. 只看画布：裁到设备矩形（在视口内，不会截出空白） */
    const rect = await ev(`(()=>{const r=document.getElementById('device').getBoundingClientRect();
      return {x:r.x,y:r.y,w:r.width,h:r.height};})()`);
    const clip = await send('Page.captureScreenshot', {
      format: 'png',
      clip: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.w), height: Math.round(rect.h), scale: 1 }
    });
    fs.writeFileSync(path.join(ROOT, 'shots', 'smart-home.png'), Buffer.from(clip.data, 'base64'));

    console.log('画布 ' + Math.round(rect.w) + 'x' + Math.round(rect.h) + ' @zoom ' +
      await ev("document.getElementById('btn-zoom-reset').textContent"));
    console.log('异常：' + (errors.length ? errors.join(' | ') : '无'));
    console.log('-> shots/smart-home.png  shots/smart-home-editor.png');
  } finally {
    proc.kill();
  }
})().catch(e => { console.error('失败:', e.message); process.exit(1); });

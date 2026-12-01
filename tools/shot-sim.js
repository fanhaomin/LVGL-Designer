/**
 * tools/shot-sim.js —— 截真机浮层，用来看"清不清楚"
 *
 *   node tools/shot-sim.js              1080×720、scale=1（最常见的小屏）
 *   node tools/shot-sim.js 1600 1000    大屏，会自己上 2×
 *   node tools/shot-sim.js 1080 720 1.25  模拟 Windows 125% 显示缩放
 *   node tools/shot-sim.js 1080 720 1 2   第 5 个参数是手动切到 2×，看滚动布局
 *   node tools/shot-sim.js 1280 800 1 --top  截顶栏：只点「编译」，看按钮状态和提示条
 *
 * 输出 shots/sim-<W>x<H>@<dpr>.png（整窗）和 shots/sim-frame-….png（只有画面）。
 * 模糊这类问题只能看，量不出来 —— 所以这个脚本存在的意义就是产出图。
 */
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = process.env.SHOT_URL || 'http://127.0.0.1:5178/';
const W = Number(process.argv[2]) || 1080;
const H = Number(process.argv[3]) || 720;
const DPR = Number(process.argv[4]) || 1;
const WANT = process.argv[5] || '';          /* ''=默认（原始像素），'hd'=超采样 */
const TOP = process.argv.includes('--top');  /* 只截编辑器顶栏（编译状态），不进真机浮层 */
const PORT = 9461 + Math.round(DPR * 10 % 7);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const proc = spawn(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars',
    '--disable-extensions', '--force-device-scale-factor=' + DPR,
    '--window-size=' + W + ',' + H, '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + path.join(os.tmpdir(), 'lvgl-shot-sim-' + DPR), 'about:blank'], { stdio: 'ignore' });

  try {
    let page = null;
    for (let i = 0; i < 40; i++) {
      try {
        const l = await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json();
        page = l.find((t) => t.type === 'page'); if (page) break;
      } catch (e) { /* 还没起来 */ }
      await sleep(250);
    }
    if (!page) throw new Error('拿不到调试目标');

    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((r) => ws.addEventListener('open', r));
    let id = 0; const pend = new Map();
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(e.data);
      if (m.id && pend.has(m.id)) {
        const p = pend.get(m.id); pend.delete(m.id);
        m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
      }
    });
    const send = (method, params) => new Promise((res, rej) => {
      const i = ++id; pend.set(i, { resolve: res, reject: rej });
      ws.send(JSON.stringify({ id: i, method, params: params || {} }));
    });
    const ev = async (x) => {
      const r = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) {
        const d = r.exceptionDetails;
        throw new Error((d.exception && d.exception.description) || d.text);
      }
      return r.result.value;
    };

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Page.navigate', { url: URL });
    await sleep(1200);

    await ev('window.confirm = () => true; document.getElementById("btn-demo").click()');
    await sleep(900);

    if (TOP) {
      /* 只走「编译」这一条路：看按钮状态色、文字、以及底部的结果提示 */
      await ev('document.getElementById("btn-build").click()');
      for (let i = 0; i < 180; i++) {
        await sleep(400);
        const t = await ev('document.getElementById("btn-build").textContent.trim()');
        if (t === '已编译' || t === '编译失败') break;
      }
      fs.mkdirSync(path.join(__dirname, '..', 'shots'), { recursive: true });
      const shot = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(__dirname, '..', 'shots', 'ui-build.png'),
        Buffer.from(shot.data, 'base64'));
      console.log('已写入 shots/ui-build.png（' +
        (await ev('document.getElementById("btn-build").textContent.trim()')) + '）');
      return;
    }

    await ev('document.getElementById("btn-run").click()');

    let live = false;
    for (let i = 0; i < 120; i++) {
      await sleep(500);
      live = await ev('!document.getElementById("sim-canvas").hidden');
      if (live) break;
      if (await ev('!document.getElementById("sim-err").hidden')) break;
    }
    if (!live) throw new Error('真机没起来：' + (await ev('document.getElementById("sim-err").textContent')));
    await sleep(900);

    if (WANT === 'hd') {
      /* 切到超采样要重新编译 1920×1200，别只等 400ms 就截 —— 会截到旧画面 */
      if (await ev('document.getElementById("btn-sim-zoom").textContent') !== '高清') {
        await ev('document.getElementById("btn-sim-zoom").click()');
      }
      for (let i = 0; i < 100; i++) {
        await sleep(500);
        if (await ev('document.getElementById("sim-canvas").width === 1920')) break;
        if (await ev('!document.getElementById("sim-err").hidden')) break;
      }
      await sleep(600);
    }

    const info = await ev(`(() => {
      const c = document.getElementById('sim-canvas');
      const r = c.getBoundingClientRect();
      return { bw: c.width, bh: c.height, cw: r.width, ch: r.height,
               x: r.x, y: r.y, dpr: devicePixelRatio,
               label: document.getElementById('btn-sim-zoom').textContent };
    })()`);
    console.log(info.bw + '×' + info.bh + ' 设备像素 → ' +
      Math.round(info.cw) + '×' + Math.round(info.ch) + ' CSS px' +
      '（' + (info.cw / info.bw).toFixed(3) + '×，dpr ' + info.dpr + '，按钮显示 ' + info.label + '）');

    fs.mkdirSync(path.join(__dirname, '..', 'shots'), { recursive: true });
    const tag = W + 'x' + H + '@' + DPR + (WANT ? '-z' + WANT : '');

    const full = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(__dirname, '..', 'shots', 'sim-' + tag + '.png'),
      Buffer.from(full.data, 'base64'));

    const frame = await send('Page.captureScreenshot', {
      format: 'png',
      clip: { x: info.x, y: info.y, width: info.cw, height: info.ch, scale: 1 }
    });
    fs.writeFileSync(path.join(__dirname, '..', 'shots', 'sim-frame-' + tag + '.png'),
      Buffer.from(frame.data, 'base64'));

    console.log('已写入 shots/sim-' + tag + '.png、shots/sim-frame-' + tag + '.png');
  } finally {
    proc.kill();
  }
})().catch((e) => { console.error('失败：' + e.message); process.exit(1); });

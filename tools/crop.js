/**
 * crop.js —— 把示例的某一块放大截出来，用于看细节（开关、圆弧、图标）
 *
 *   node tools/crop.js <x> <y> <w> <h> <out> [scale]
 *
 * 坐标是画布内坐标（0,0 = 屏幕左上角），脚本自己换算成视口坐标。
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const ROOT = path.resolve(__dirname, '..');
const URL = 'file:///' + ROOT.replace(/\\/g, '/') + '/index.html';
const [cx, cy, cw, ch] = process.argv.slice(2, 6).map(Number);
const OUT = process.argv[6] || 'crop.png';
const SCALE = Number(process.argv[7]) || 2;
const PORT = 9461;
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const proc = spawn(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars',
    '--disable-extensions', '--force-device-scale-factor=1',
    '--window-size=1600,1000', '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + path.join(os.tmpdir(), 'lvgl-crop'), 'about:blank'], { stdio: 'ignore' });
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
    const ev = async x => (await send('Runtime.evaluate', { expression: x, returnByValue: true })).result.value;

    await send('Page.enable');
    await send('Network.setCacheDisabled', { cacheDisabled: true }).catch(() => {});
    await send('Page.navigate', { url: URL });
    await sleep(1200);
    await ev('window.confirm = () => true; document.getElementById("btn-demo").click()');
    await sleep(800);

    const z = await ev("parseInt(document.getElementById('zoom').querySelector('.zoom-val').textContent,10)/100");
    const box = await ev(`(()=>{const r=document.getElementById('device').getBoundingClientRect();
      return {x:r.x,y:r.y};})()`);

    const png = await send('Page.captureScreenshot', {
      format: 'png',
      clip: {
        x: box.x + cx * z, y: box.y + cy * z,
        width: cw * z, height: ch * z, scale: SCALE
      }
    });
    fs.writeFileSync(path.join(ROOT, 'shots', OUT), Buffer.from(png.data, 'base64'));
    console.log('-> shots/' + OUT + '  (zoom ' + z + ')');
  } finally {
    proc.kill();
  }
})().catch(e => { console.error('失败:', e.message); process.exit(1); });

/**
 * tools/shot-drag.js —— 拖拽落点提示的截图
 *
 * 拖到一半的状态没法用"整屏截"复现，只能先派发 dragstart/dragover 停在半空，
 * 再截图。这里只截左侧图层面板，2 倍放大看插入线和"放进去"高亮的细节。
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const ROOT = path.join(__dirname, '..');
const PORT = 9336;
const URL = 'file:///' + ROOT.replace(/\\/g, '/') + '/index.html';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const proc = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--disable-extensions',
    '--force-device-scale-factor=1', '--window-size=1440,900',
    '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + path.join(os.tmpdir(), 'lvgl-edge-shotdrag'),
    'about:blank'
  ], { stdio: 'ignore' });

  try {
    let page = null;
    for (let i = 0; i < 40; i++) {
      try {
        const list = await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json();
        page = list.find((t) => t.type === 'page');
        if (page) break;
      } catch (e) { /* 等 */ }
      await sleep(250);
    }
    if (!page) throw new Error('无法连接调试端口');

    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0;
    const pending = new Map();
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    };
    const send = (m, p) => new Promise((resolve, reject) => {
      const msgId = ++id;
      pending.set(msgId, { resolve, reject });
      ws.send(JSON.stringify({ id: msgId, method: m, params: p || {} }));
    });
    const ev = async (expr) => {
      const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    };

    await send('Page.enable');
    await send('Runtime.enable');
    await send('Network.enable').catch(() => {});
    await send('Network.setCacheDisabled', { cacheDisabled: true }).catch(() => {});
    await send('Page.navigate', { url: URL });

    for (let i = 0; i < 40; i++) {
      const n = await ev(`document.querySelectorAll('.tree-row').length`).catch(() => 0);
      if (n > 0) break;
      await sleep(250);
    }
    await sleep(300);

    /* 拖拽进行中的状态需要手动停在半空 */
    await ev(`
      window.__row = (name) => [...document.querySelectorAll('#tree .tree-row')]
        .find(r => r.querySelector('.t-name').textContent === name);
      window.__hover = (from, to, where) => {
        const src = window.__row(from), dst = window.__row(to);
        const r = dst.getBoundingClientRect();
        const y = where === 'before' ? r.top + 2
                : where === 'after' ? r.bottom - 2
                : r.top + r.height / 2;
        const dt = new DataTransfer();
        const fire = (el, t) => el.dispatchEvent(new DragEvent(t, {
          bubbles: true, cancelable: true, dataTransfer: dt,
          clientX: r.left + r.width / 2, clientY: y
        }));
        fire(src, 'dragstart');
        fire(dst, 'dragover');
        return true;
      };
    `);

    const box = await ev(`(()=>{
      const r = document.querySelector('.panel-layers').getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
    })()`);

    async function shot(name) {
      await ev('document.body.offsetHeight');
      await sleep(120);
      const res = await send('Page.captureScreenshot', {
        format: 'png',
        clip: { x: box.x, y: box.y, width: box.w, height: box.h, scale: 2 }
      });
      fs.writeFileSync(path.join(ROOT, name), Buffer.from(res.data, 'base64'));
      console.log(name, box.w + 'x' + box.h, '(2x)');
    }

    await ev(`window.__hover('checkbox_1', 'card_1', 'before')`);
    await shot('_drag-before.png');

    await ev(`window.__row('checkbox_1').dispatchEvent(new DragEvent('dragend', { bubbles: true }))`);
    await sleep(100);

    await ev(`window.__hover('switch_1', 'card_1', 'into')`);
    await shot('_drag-into.png');
  } finally {
    proc.kill();
  }
}

main().catch((e) => { console.error('✗ ' + e.message); process.exit(1); });

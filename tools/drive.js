/**
 * tools/drive.js —— 用 CDP 驱动无头 Edge 做真实交互回归
 *
 * 覆盖 V1.1 多页面 / 图层、V1.2 共享样式、V1.4 事件绑定、以及代码产物。
 * 用法：node tools/drive.js
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const ROOT = path.join(__dirname, '..');
const PORT = 9333;
const URL = 'file:///' + ROOT.replace(/\\/g, '/') + '/index.html';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const proc = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--disable-extensions',
    '--force-device-scale-factor=1', '--window-size=1440,900',
    '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + path.join(require('os').tmpdir(), 'lvgl-edge-profile'),
    'about:blank'
  ], { stdio: 'ignore' });

  try {
    let page = null;
    for (let i = 0; i < 40; i++) {
      try {
        const list = await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json();
        page = list.find((t) => t.type === 'page');
        if (page) break;
      } catch (e) { /* 还没起来 */ }
      await sleep(250);
    }
    if (!page) throw new Error('无法连接调试端口');

    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0;
    const pending = new Map();
    const errors = [];

    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
      if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
        errors.push(msg.params.entry.text);
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params.exceptionDetails;
        errors.push(d.text + ' ' + (d.exception?.description || ''));
      }
    };

    const send = (method, params) => new Promise((resolve, reject) => {
      const msgId = ++id;
      pending.set(msgId, { resolve, reject });
      ws.send(JSON.stringify({ id: msgId, method, params: params || {} }));
    });

    const evaluate = async (expr) => {
      const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) {
        throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || ''));
      }
      return r.result.value;
    };

    await send('Log.enable');
    await send('Runtime.enable');
    await send('Page.enable');
    await send('Page.navigate', { url: URL });

    let ready = false;
    for (let i = 0; i < 40; i++) {
      const n = await evaluate(`document.querySelectorAll('.pal-btn').length`).catch(() => 0);
      if (n > 0) { ready = true; break; }
      await sleep(250);
    }
    if (!ready) throw new Error('页面未加载完成');
    await sleep(200);

    const results = {};

    results['1-初始'] = await evaluate(`({
      pages: document.querySelectorAll('.page-tab').length,
      styles: document.querySelectorAll('.style-row').length,
      tree: document.querySelectorAll('.tree-row').length,
      nodes: document.querySelectorAll('#screen [data-node-id]').length
    })`);

    results['2-新建页面'] = await evaluate(`(() => {
      document.querySelector('.page-add').click();
      return {
        pages: document.querySelectorAll('.page-tab').length,
        active: document.querySelector('.page-tab.active').textContent,
        nodes: document.querySelectorAll('#screen [data-node-id]').length
      };
    })()`);

    results['3-新页加控件'] = await evaluate(`(() => {
      document.querySelectorAll('.pal-btn')[7].click();
      return { nodes: document.querySelectorAll('#screen [data-node-id]').length };
    })()`);

    results['4-切回首页'] = await evaluate(`(() => {
      document.querySelectorAll('.page-tab')[0].click();
      return {
        tree: document.querySelectorAll('.tree-row').length,
        active: document.querySelector('.page-tab.active').textContent
      };
    })()`);

    results['5-拖动'] = await evaluate(`(() => {
      const btn = document.querySelectorAll('#screen .el.button')[0];
      const r = btn.getBoundingClientRect();
      const o = (x, y) => ({ bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1, pointerType: 'mouse' });
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      btn.dispatchEvent(new PointerEvent('pointerdown', o(cx, cy)));
      document.dispatchEvent(new PointerEvent('pointermove', o(cx + 30, cy + 18)));
      document.dispatchEvent(new PointerEvent('pointerup', o(cx + 30, cy + 18)));
      return { x: document.querySelector('[data-field="x"]').value,
               y: document.querySelector('[data-field="y"]').value };
    })()`);

    results['6-改共享样式'] = await evaluate(`(() => {
      const row = [...document.querySelectorAll('.style-row')]
        .find(r => r.querySelector('.s-name').textContent === 'card');
      row.click();
      const head = document.getElementById('inspector-name').textContent;
      const inp = document.querySelector('[data-field="radius"]');
      inp.value = '20';
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      inp.dispatchEvent(new Event('change', { bubbles: true }));
      const el = document.querySelector('#screen .el.obj');
      return { head: head, radius: el.style.borderRadius };
    })()`);

    results['7-绑定事件'] = await evaluate(`(() => {
      const row = [...document.querySelectorAll('.tree-row')]
        .find(r => r.querySelector('.t-name').textContent === 'label_2');
      row.click();
      const add = [...document.querySelectorAll('#inspector .wide-btn')]
        .find(b => b.textContent.includes('绑定事件'));
      add.click();
      return { events: document.querySelectorAll('.event-row').length };
    })()`);

    results['7b-加图片'] = await evaluate(`(() => {
      // 选中页面根，保证图片落在 scr_main 下
      document.querySelectorAll('.tree-row')[0].click();
      const pal = [...document.querySelectorAll('.pal-btn')]
        .find(b => b.textContent.indexOf('图片') >= 0);
      pal.click();
      return {
        nodes: document.querySelectorAll('#screen [data-node-id]').length,
        hasImage: !!document.querySelector('#screen .el.image')
      };
    })()`);

    await evaluate(`document.getElementById('btn-code').click()`);
    await sleep(400);

    results['8-代码产物'] = await evaluate(`(() => {
      const tabs = [...document.querySelectorAll('#code-tabs button')].map(b => b.textContent);
      const pick = (name) => {
        const b = [...document.querySelectorAll('#code-tabs button')].find(x => x.textContent === name);
        if (!b) return '';
        b.click();
        return document.getElementById('code').textContent;
      };
      const assets = pick('ui_assets.c');
      const srcRef = pick('ui_scr_main.c');
      const theme = pick('ui_theme.c');
      const ev = pick('ui_events.c');
      return {
        tabs: tabs,
        themeRadius20: theme.indexOf('lv_style_set_radius(&ui_style_card, 20)') >= 0,
        eventsCb: ev.indexOf('on_label_2_clicked') >= 0,
        screens: tabs.filter(t => t.indexOf('ui_scr') === 0).length,
        assetDsc: assets.indexOf('const lv_image_dsc_t ui_img_logo') >= 0,
        assetCf: assets.indexOf('LV_COLOR_FORMAT_RGB565') >= 0,
        srcRef: srcRef.indexOf('lv_image_set_src(ui_image_1, &ui_img_logo)') >= 0
      };
    })()`);

    await sleep(200);
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(ROOT, '_shot.png'), Buffer.from(shot.data, 'base64'));

    results['9-撤销'] = await evaluate(`(() => {
      for (let i = 0; i < 6; i++) document.getElementById('btn-undo').click();
      return {
        events: document.querySelectorAll('.event-row').length,
        pages: document.querySelectorAll('.page-tab').length
      };
    })()`);

    Object.keys(results).forEach((k) => {
      console.log(k.padEnd(12), JSON.stringify(results[k]));
    });
    console.log('错误'.padEnd(12), errors.length ? errors : '无');

    ws.close();
    if (errors.length) process.exitCode = 1;
  } finally {
    proc.kill();
  }
}

main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });

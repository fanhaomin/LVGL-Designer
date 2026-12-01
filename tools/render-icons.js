/**
 * render-icons.js —— 把线性矢量图标渲染成 LVGL 图标资源
 *
 *   node tools/render-icons.js
 *   → tools/icons-data.json   { 资源名: { w, h, cf:'ARGB8888', px:[B,G,R,A...] } }
 *
 * 为什么是 ARGB8888 而不是 RGB565：
 *   图标必须有透明背景。RGB565 没有 alpha，透明区到真机上就是黑方块。
 *   LVGL 的 lv_color32_t 内存序是 B,G,R,A，这里按这个顺序输出。
 *
 * 图标形状取自开源的线性图标集（24×24 stroke 风格），不是用界面图元拼的。
 * 用 canvas 的 Path2D 光栅化，保留抗锯齿产生的半透明边缘。
 */
'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9335;
const OUT = path.join(__dirname, 'icons-data.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 24×24 viewBox 的路径；一条字符串里可以有多个子路径
const PATHS = {
  monitor: ['M2 3 H22 V17 H2 Z M8 21 H16 M12 17 V21'],
  house: ['M3 10.5 L12 3 L21 10.5 M5 9.5 V21 H19 V9.5 M10 21 V14 H14 V21'],
  bulb: ['M12 2 C8.5 2 6 5 6 9 C6 12 8 14 9.5 16 H14.5 C16 14 18 12 18 9 C18 5 15.5 2 12 2 Z M9.5 19 H14.5 M10.5 22 H13.5'],
  fan: [
    'M12 12 C12 8 9.5 5 12 2 C14.5 5 12 8 12 12 Z',
    'M12 12 C16 12 19 9.5 22 12 C19 14.5 16 12 12 12 Z',
    'M12 12 C12 16 14.5 19 12 22 C9.5 19 12 16 12 12 Z',
    'M12 12 C8 12 5 14.5 2 12 C5 9.5 8 12 12 12 Z',
    'M12 10 A2 2 0 1 0 12 14 A2 2 0 1 0 12 10'
  ],
  curtain: ['M3 4 H21 M5 4 V20 C5 20 7 17 9 20 M19 4 V20 C19 20 17 17 15 20 M12 4 V20'],
  camera: ['M2 7 H6 L8 4 H16 L18 7 H22 V20 H2 Z M12 10 A3.5 3.5 0 1 0 12 17 A3.5 3.5 0 1 0 12 10'],
  thermo: ['M12 3 A2.5 2.5 0 0 0 9.5 5.5 V14 A4.5 4.5 0 1 0 14.5 14 V5.5 A2.5 2.5 0 0 0 12 3 Z M12 8 V16'],
  star: ['M12 2 L15.1 8.3 L22 9.3 L17 14.1 L18.2 21 L12 17.8 L5.8 21 L7 14.1 L2 9.3 L8.9 8.3 Z'],
  drop: ['M12 2 C12 2 5 10 5 14 A7 7 0 0 0 19 14 C19 10 12 2 12 2 Z'],
  smile: ['M12 2 A10 10 0 1 0 12 22 A10 10 0 1 0 12 2 M8 14 C8 14 9.5 16 12 16 C14.5 16 16 14 16 14 M9 9 L9.01 9 M15 9 L15.01 9'],
  moon: ['M20.5 14.5 A9 9 0 0 1 9.5 3.5 A9 9 0 1 0 20.5 14.5 Z'],
  shield: ['M12 2 L20 5 V11 C20 16 12 22 12 22 C12 22 4 16 4 11 V5 Z'],
  grid: ['M3 3 H9 V9 H3 Z M15 3 H21 V9 H15 Z M3 15 H9 V21 H3 Z M15 15 H21 V21 H15 Z'],
  wifi: ['M2 8.5 C7 4 17 4 22 8.5 M5 12 C8.5 9 15.5 9 19 12 M8.5 15.5 C10.5 14 13.5 14 15.5 15.5 M12 19 L12.01 19'],
  pin: ['M19 10 C19 15 12 21 12 21 C12 21 5 15 5 10 A7 7 0 0 1 19 10 Z M12 7.5 A2.5 2.5 0 1 0 12 12.5 A2.5 2.5 0 1 0 12 7.5'],
  battery: ['M2 7 H19 V17 H2 Z M21 10 V14 M4 9 H15 V15 H4 Z'],
  chevron: ['M8 4 L16 12 L8 20'],
  sun: ['M12 7 A5 5 0 1 0 12 17 A5 5 0 1 0 12 7 M12 1 V3 M12 21 V23 M4.2 4.2 L5.6 5.6 M18.4 18.4 L19.8 19.8 M1 12 H3 M21 12 H23 M4.2 19.8 L5.6 18.4 M18.4 5.6 L19.8 4.2'],
  cloud: ['M7 18 H17 A4 4 0 0 0 17 10 A5 5 0 0 0 8 9 A4 4 0 0 0 7 18 Z']
};

const COLORS = {
  blue: '#2F7DF6', white: '#FFFFFF', amber: '#E8A93D',
  green: '#20A35E', gray: '#8AA0B2'
};

// [图标, 宽, 高, 颜色, 线宽, 是否填充]
const SPECS = [
  ['monitor', 18, 18, 'blue', 2, false],
  ['house', 18, 18, 'blue', 2, false],
  ['bulb', 18, 18, 'amber', 2, false],
  ['fan', 18, 18, 'blue', 2, false],
  ['curtain', 18, 18, 'blue', 2, false],
  ['camera', 18, 18, 'blue', 2, false],
  ['thermo', 18, 18, 'blue', 2, false],
  ['star', 18, 18, 'blue', 2, false],
  ['drop', 18, 18, 'blue', 2, false],
  ['smile', 18, 18, 'green', 2, false],
  ['shield', 18, 18, 'blue', 2, false],
  ['grid', 18, 18, 'blue', 2, false],
  ['house', 22, 22, 'blue', 2, false],
  ['moon', 22, 22, 'white', 2, true],
  ['shield', 22, 22, 'blue', 2, false],
  ['grid', 22, 22, 'blue', 2, false],
  ['pin', 14, 14, 'white', 2, false],
  ['wifi', 14, 14, 'white', 2, false],
  ['battery', 14, 14, 'white', 2, false],
  ['chevron', 12, 16, 'gray', 2, false],
  ['sun', 16, 16, 'amber', 1.6, false],
  ['cloud', 20, 14, 'white', 1.8, false]
];

const EXPR = `(() => {
  const PATHS = ${JSON.stringify(PATHS)};
  const COLORS = ${JSON.stringify(COLORS)};
  const SPECS = ${JSON.stringify(SPECS)};
  const out = {};
  SPECS.forEach(function (s) {
    const key = s[0], w = s[1], h = s[2], color = COLORS[s[3]], lw = s[4], filled = s[5];
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    ctx.scale(w / 24, h / 24);
    ctx.lineWidth = lw; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = color; ctx.fillStyle = color;
    PATHS[key].forEach(function (d) {
      const p = new Path2D(d);
      if (filled) ctx.fill(p); else ctx.stroke(p);
    });
    const d = ctx.getImageData(0, 0, w, h).data;
    const px = [];
    for (let i = 0; i < w * h; i++) {
      const o = i * 4;
      px.push(d[o + 2], d[o + 1], d[o], d[o + 3]);   /* B,G,R,A */
    }
    const name = 'ico_' + key + '_' + w + 'x' + h + '_' + s[3];
    out[name] = { w: w, h: h, cf: 'ARGB8888', px: px };
  });
  return out;
})()`;

async function main() {
  const proc = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--disable-extensions',
    '--force-device-scale-factor=1', '--window-size=800,600',
    '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + path.join(os.tmpdir(), 'lvgl-icons-profile'),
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
    const send = (method, params) => new Promise((resolve, reject) => {
      const msgId = ++id;
      pending.set(msgId, { resolve, reject });
      ws.send(JSON.stringify({ id: msgId, method, params: params || {} }));
    });

    await send('Runtime.enable');
    const r = await send('Runtime.evaluate', { expression: EXPR, returnByValue: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    const icons = r.result.value;
    fs.writeFileSync(OUT, JSON.stringify(icons));
    const keys = Object.keys(icons);
    const bytes = keys.reduce((n, k) => n + icons[k].px.length, 0);
    console.log('图标 ' + keys.length + ' 个，共 ' + bytes + ' 字节');
    console.log('-> ' + OUT);
  } finally {
    proc.kill();
  }
}
main().catch((e) => { console.error('失败:', e.message); process.exit(1); });

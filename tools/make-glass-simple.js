/**
 * make-glass-simple.js —— 生成「简单毛玻璃」示例工程（480×320）
 *
 *   node tools/make-glass-simple.js
 *   → demos/glass-simple.json   可用编辑器「读取」打开的工程
 *   → demos/glass-simple.js     给 index.html 直接引的版本（file:// 也能用）
 *
 * 和另外两个示例的区别：
 *   - 一张玻璃卡 + 四个图标按钮，不堆满整屏控件，专门用来演示毛玻璃的最小配方。
 *   - 图标全部来自开源图标库 Lucide（lucide-static v1.55.0，ISC 许可），
 *     SVG 源文件在 demos/icons/lucide/，许可证在 demos/icons/LICENSE-lucide.txt。
 *     不用 lv_obj / lv_line 自己拼图形 —— 那些是「画出来的」，不是图标。
 *
 * 为什么需要光栅化这一步：
 *   LVGL 的 lv_image 吃的是 lv_image_dsc_t 像素数组，不吃 SVG。
 *   所以这里用 headless Edge 把 SVG 画到 32×32 canvas，取 RGBA，
 *   再转成 LVGL ARGB8888 的内存序（B,G,R,A）写进 doc.assets。
 *   画布和导出的 ui_assets.c 消费的是同一份字节，不会两边不一致。
 *
 *   光栅化结果缓存在 demos/icons/rasterized.json：
 *   有缓存时纯 Node 就能重生成，没缓存才需要本机装 Edge。
 *   改了图标颜色 / 尺寸后删掉缓存再跑即可。
 *
 * 硬约束（和另外两个生成器一致）：
 *   - 只用 LVGL 9.5 真有的属性，位置全部是算好的绝对坐标。
 *   - 毛玻璃三件套：bg_opa < 100% + blur_radius + blur_backdrop:true。
 *   - 中文必须挂 cjk 字体（cjk14/16/20），否则画布正常、真机豆腐块。
 *   - 图标控件 w/h 与位图尺寸一致（32×32），画布和真机都不会裁剪或拉伸。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const ROOT = path.resolve(__dirname, '..');
const ICON_DIR = path.join(ROOT, 'demos', 'icons', 'lucide');
const CACHE = path.join(ROOT, 'demos', 'icons', 'rasterized.json');
const OUT = path.join(ROOT, 'demos');

const W = 480;
const H = 320;
const ICON_PX = 32;

/* [Lucide 文件名, 工程里的资源名, 着色]。资源名以 img_ 开头，C 符号才是 ui_img_xxx。 */
const ICONS = [
  ['house',        'img_house',        '#FFFFFF'],
  ['lightbulb',    'img_lightbulb',    '#FFC94D'],
  ['thermometer',  'img_thermometer',  '#7FB0FF'],
  ['music-2',      'img_music',        '#3ED598'],
  ['settings',     'img_settings',     '#C9D8D4'],
  ['wifi',         'img_wifi',         '#3ED598'],
  ['power',        'img_power',        '#FF8A80']
];

const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ------------------------------------------------------------ SVG → RGBA */

async function cdpRasterize(items) {
  if (!fs.existsSync(EDGE)) {
    throw new Error('找不到 Edge，无法光栅化 SVG：' + EDGE +
      '\n（或者把 demos/icons/rasterized.json 缓存恢复回来）');
  }
  const PORT = 9377;
  const proc = spawn(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars',
    '--disable-extensions', '--force-device-scale-factor=1',
    '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + path.join(os.tmpdir(), 'lvgl-icon-raster'), 'about:blank'],
  { stdio: 'ignore' });

  try {
    let page = null;
    for (let i = 0; i < 40; i++) {
      try {
        const list = await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json();
        page = list.find(t => t.type === 'page');
        if (page) break;
      } catch (e) { /* 还没起来 */ }
      await sleep(250);
    }
    if (!page) throw new Error('拿不到 Edge 调试目标');

    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0;
    const pend = new Map();
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    ws.onmessage = e => {
      const m = JSON.parse(e.data);
      if (m.id && pend.has(m.id)) {
        const p = pend.get(m.id);
        pend.delete(m.id);
        m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result);
      }
    };
    const send = (method, params) => new Promise((res, rej) => {
      const i = ++id;
      pend.set(i, { resolve: res, reject: rej });
      ws.send(JSON.stringify({ id: i, method, params }));
    });

    const fn = `(async (items, size) => {
      const out = {};
      for (const it of items) {
        const img = new Image();
        await new Promise((res, rej) => {
          img.onload = res;
          img.onerror = () => rej(new Error('SVG 解码失败: ' + it.name));
          img.src = it.url;
        });
        const c = document.createElement('canvas');
        c.width = size; c.height = size;
        const ctx = c.getContext('2d');
        ctx.clearRect(0, 0, size, size);
        ctx.drawImage(img, 0, 0, size, size);
        out[it.name] = Array.from(ctx.getImageData(0, 0, size, size).data);
      }
      return out;
    })`;
    const expr = fn + '(' + JSON.stringify(items) + ',' + ICON_PX + ')';
    const r = await send('Runtime.evaluate',
      { expression: expr, awaitPromise: true, returnByValue: true });
    ws.close();
    if (r.exceptionDetails) {
      throw new Error('光栅化异常: ' +
        ((r.exceptionDetails.exception && r.exceptionDetails.exception.description) ||
          r.exceptionDetails.text));
    }
    return r.result.value;
  } finally {
    proc.kill();
  }
}

async function loadRaster() {
  if (fs.existsSync(CACHE)) {
    const c = JSON.parse(fs.readFileSync(CACHE, 'utf8'));
    if (ICONS.every(it => c[it[1]] && c[it[1]].length === ICON_PX * ICON_PX * 4)) {
      console.log('图标像素：读缓存 demos/icons/rasterized.json');
      return c;
    }
  }
  console.log('图标像素：用 headless Edge 光栅化 SVG …');
  const items = ICONS.map(([file, name, color]) => {
    const svg = fs.readFileSync(path.join(ICON_DIR, file + '.svg'), 'utf8')
      .replace(/currentColor/g, color);
    return {
      name: name,
      url: 'data:image/svg+xml;base64,' + Buffer.from(svg, 'utf8').toString('base64')
    };
  });
  const out = await cdpRasterize(items);
  fs.writeFileSync(CACHE, JSON.stringify(out));
  return out;
}

/* ------------------------------------------------------------ 文档构造 */

let seq = 0;
const used = new Set();
function N(type, name, props) {
  let nm = name, i = 2;
  while (used.has(nm)) nm = name + '_' + (i++);
  used.add(nm);
  return Object.assign({
    id: 'n' + (++seq).toString(36), type: type, name: nm, children: []
  }, props);
}

function rect(name, x, y, w, h, color, opa, radius) {
  return N('lv_obj', name, {
    x: x, y: y, w: w, h: h,
    bg_color: color, bg_opa: opa,
    radius: radius || 0, border_width: 0, pad_all: 0
  });
}

function wash(name, dir, fromOpa, toOpa, color) {
  return N('lv_obj', name, {
    x: 0, y: 0, w: W, h: H,
    bg_color: color, bg_grad_color: color, bg_grad_dir: dir,
    bg_main_opa: fromOpa, bg_grad_opa: toOpa,
    bg_opa: 'LV_OPA_COVER',
    radius: 0, border_width: 0, pad_all: 0
  });
}

function glass(name, x, y, w, h, extra) {
  return N('lv_obj', name, Object.assign({
    x: x, y: y, w: w, h: h,
    bg_color: '#16211F', bg_opa: 'LV_OPA_40',
    radius: 24, border_width: 1, border_color: '#FFFFFF',
    border_opa: 'LV_OPA_16',
    blur_radius: 28, blur_backdrop: true,
    pad_all: 0
  }, extra));
}

function label(name, x, y, text, font, color) {
  return N('lv_label', name, {
    x: x, y: y, text: text, text_color: color, text_font: font
  });
}

/* 图标控件：尺寸 = 位图尺寸，避免画布缩放 / 真机裁剪不一致 */
function icon(name, x, y, src) {
  return N('lv_image', name, {
    x: x, y: y, w: ICON_PX, h: ICON_PX, src: src,
    bg_opa: 'LV_OPA_TRANSP', border_width: 0, pad_all: 0
  });
}

function buildDoc(raster) {
  const kids = [];

  /* 1. 底色 + 两道整屏渐变柔光。渐变矩形四条边都在屏幕外，
        淡出那端本身是 0%，所以不会露出接缝（毛玻璃的背景光源）。 */
  kids.push(rect('bg_base', 0, 0, W, H, '#0E1719', 'LV_OPA_COVER', 0));
  kids.push(wash('wash_blue', 'LV_GRAD_DIR_HOR', 'LV_OPA_30', 'LV_OPA_TRANSP', '#2F7DF6'));
  kids.push(wash('wash_green', 'LV_GRAD_DIR_VER', 'LV_OPA_TRANSP', 'LV_OPA_20', '#3ED598'));

  /* 2. 硬边界。blur_backdrop 糊的是「背后已经画好的东西」，
        纯渐变背后糊完毫无变化；这些低对比色块 / 线条就是被糊的对象。 */
  kids.push(rect('beam', 300, 0, 56, H, '#BFE3FF', 'LV_OPA_8', 0));
  kids.push(rect('edge_line_a', 0, 234, W, 3, '#8FB9C9', 'LV_OPA_25', 0));
  kids.push(rect('edge_line_b', 0, 276, W, 3, '#8FB9C9', 'LV_OPA_18', 0));
  kids.push(rect('edge_block_a', 380, 40, 76, 64, '#F2C14E', 'LV_OPA_10', 12));
  kids.push(rect('edge_block_b', 24, 250, 100, 44, '#2F7DF6', 'LV_OPA_12', 12));

  /* 3. 主角：一张玻璃卡 */
  kids.push(glass('glass_card', 32, 40, 416, 240));

  /* 4. 卡内文字 + 分隔线 */
  kids.push(label('title', 56, 62, '早安，欢迎回家', 'cjk20', '#FFFFFF'));
  /* 不用 °C：点阵字体里 ° 占全角宽，真机会把「22°C」拉成「22° C」，
     画布却是紧凑的 —— 这类度量差异用纯中文文案直接避开。 */
  kids.push(label('subtitle', 56, 94, '客厅  ·  22度  ·  空气优', 'cjk14', '#A7BBB5'));
  kids.push(rect('divider_top', 56, 124, 368, 1, '#FFFFFF', 'LV_OPA_12', 0));

  /* 5. 右上角设置按钮（圆形底 + 开源图标） */
  kids.push(glass('set_bg', 392, 58, 40, 40, {
    radius: 20, bg_color: '#FFFFFF', bg_opa: 'LV_OPA_10', blur_radius: 12
  }));
  kids.push(icon('set_icon', 396, 62, 'img_settings'));

  /* 6. 四个设备快捷按钮：圆形底 + 图标 + 中文标签 */
  const DEVICES = [
    { label: '回家', src: 'img_house', bg: '#2F7DF6', opa: 'LV_OPA_30' },
    { label: '灯光', src: 'img_lightbulb', bg: '#FFFFFF', opa: 'LV_OPA_10' },
    { label: '温度', src: 'img_thermometer', bg: '#FFFFFF', opa: 'LV_OPA_10' },
    { label: '音乐', src: 'img_music', bg: '#FFFFFF', opa: 'LV_OPA_10' }
  ];
  DEVICES.forEach((d, i) => {
    const bx = 56 + i * 96;
    kids.push(glass('dev_bg_' + i, bx + 10, 146, 60, 60, {
      radius: 30, bg_color: d.bg, bg_opa: d.opa, blur_radius: 12
    }));
    kids.push(icon('dev_icon_' + i, bx + 24, 160, d.src));
    kids.push(label('dev_label_' + i, bx + 26, 212, d.label, 'cjk14', '#DCE9E5'));
  });

  /* 7. 底部状态条 */
  kids.push(rect('divider_bottom', 56, 238, 368, 1, '#FFFFFF', 'LV_OPA_12', 0));
  kids.push(icon('wifi_icon', 56, 246, 'img_wifi'));
  kids.push(label('status', 96, 252, '已连接 · 客厅网关', 'cjk14', '#A7BBB5'));
  kids.push(icon('power_icon', 392, 246, 'img_power'));

  const root = N('lv_obj', 'scr_glass_simple', { x: 0, y: 0, w: W, h: H });
  root.children = kids;

  const doc = {
    format: 'lvgl-webdesigner',
    version: 3,
    activeScreenId: 'scr_glass_simple',
    screens: [{
      id: 'scr_glass_simple', name: 'scr_glass_simple',
      w: W, h: H, root: root
    }],
    styles: {},
    assets: {}
  };

  /* RGBA(canvas) → ARGB8888(LVGL 内存序 B,G,R,A)，与导入器同一个字节序 */
  Object.keys(raster).forEach(name => {
    const rgba = raster[name];
    const px = new Array(ICON_PX * ICON_PX * 4);
    for (let p = 0; p < ICON_PX * ICON_PX; p++) {
      const o = p * 4;
      px[o] = rgba[o + 2];
      px[o + 1] = rgba[o + 1];
      px[o + 2] = rgba[o];
      px[o + 3] = rgba[o + 3];
    }
    doc.assets[name] = { w: ICON_PX, h: ICON_PX, px: px, cf: 'ARGB8888' };
  });

  return doc;
}

/* ------------------------------------------------------------ 入口 */

(async () => {
  const raster = await loadRaster();
  const doc = buildDoc(raster);
  const json = JSON.stringify(doc, null, 2);

  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'glass-simple.json'), json);
  fs.writeFileSync(path.join(OUT, 'glass-simple.js'),
    '/* 由 tools/make-glass-simple.js 生成，勿手改。图标来自 Lucide v1.55.0（ISC）。 */\n' +
    'window.LV_DEMOS = window.LV_DEMOS || {};\n' +
    'window.LV_DEMOS["glass-simple"] = ' + json + ';\n');

  let count = 0;
  (function walk(n) { count++; (n.children || []).forEach(walk); })(doc.screens[0].root);
  console.log('对象 ' + count + ' 个，' + W + '×' + H +
    '，图标 ' + Object.keys(doc.assets).length + ' 个');
  console.log('-> demos/glass-simple.json / demos/glass-simple.js');
})().catch(e => { console.error('生成失败：' + e.message); process.exit(1); });

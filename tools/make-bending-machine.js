/**
 * make-bending-machine.js —— 生成「折弯机工控界面」示例工程（800×480）
 *
 *   node tools/make-bending-machine.js
 *   → demos/bending-machine.json   可用编辑器「读取」打开的工程
 *   → demos/bending-machine.js     给 index.html 直接引的版本（file:// 也能用）
 *
 * 界面要表达的业务：
 *   两台步进电机，M1 驱动 4 个手指（同步），M2 单独驱动大拇指。
 *   主读数是「当前折弯次数 / 剩余次数」，参数区可设「目标折弯次数 / 运行速度」，
 *   运行控制区有启动 / 暂停 / 复位 / 急停。
 *
 * 硬约束（和另外几个生成器一致）：
 *   - 只用 LVGL 9.5 真有的控件与属性，位置全部是算好的绝对坐标；
 *     所有节点平铺在 root 下，卡片只是「画在后面的矩形」，不嵌套子对象 ——
 *     这样画布和生成的 C 消费同一套坐标，不会有 padding 偏移。
 *   - 中文必须显式挂 cjk 字体，否则画布正常、真机豆腐块。
 *   - 大号读数用 cjk28 / cjk40，所以 doc.settings.fontSizes 必须列出这些档位；
 *     缺了它们，sim/font.js 不会生成 ui_font_cjkNN.c，真机链接直接报未定义。
 *   - 文案避开 ° · 这类符号：cjk 点阵字库只收工程里出现的字符，
 *     全角标点宽度和 ASCII 不一致，容易在真机上把数字拉散。
 *
 * 交互说明：
 *   按钮 / 数字框 / 滑块都绑了事件（LV_EVENT_CLICKED / VALUE_CHANGED），
 *   导出的 ui_events.c 会生成对应回调骨架。工程本身只负责界面，
 *   电机脉冲、计数累加这些业务逻辑由你在回调里实现（README 有接线示例）。
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'demos');

const W = 800;
const H = 480;

/* ---------------------------------------------------------------- 设计令牌 */

const C = {
  bg:      '#0B1220',   /* 整屏底 */
  topbar:  '#111F35',
  bottom:  '#0E1A2C',
  card:    '#142238',   /* 卡片 */
  cardHi:  '#1A2B47',
  well:    '#0F1B2E',   /* 输入井 */
  line:    '#263A57',   /* 描边 / 分隔线 */
  track:   '#25375A',   /* 进度条轨道 */

  text:    '#EAF1FA',
  sub:     '#8CA3C2',
  dim:     '#5E7596',

  blue:    '#2D7FF9',
  cyan:    '#22D3A6',
  green:   '#34C759',
  greenDk: '#1D6E5B',
  greenBg: '#123B36',
  greenTx: '#7DE3B8',
  amber:   '#FFB020',
  amberDk: '#B47A16',
  red:     '#C0392B',
  btn:     '#25375A'
};

/* 栅格：左列 470，右列 284，中间留 14 */
const M = 16;
const LX = 16, LW = 470;
const RX = 500, RW = 284;
const TOP_H = 54;
const BOT_Y = 430;

/* ---------------------------------------------------------------- 构造器 */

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

function rect(name, x, y, w, h, color, extra) {
  return N('lv_obj', name, Object.assign({
    x: x, y: y, w: w, h: h,
    bg_color: color, bg_opa: 'LV_OPA_COVER',
    radius: 0, border_width: 0, pad_all: 0
  }, extra));
}

/** 卡片：统一底色 + 细描边 */
function card(name, x, y, w, h) {
  return rect(name, x, y, w, h, C.card, {
    radius: 12, border_width: 1, border_color: C.line,
    border_opa: 'LV_OPA_COVER'
  });
}

/** 细分隔线（1~2px 的实心矩形，比 lv_line 在画布/真机上更稳） */
function rule(name, x, y, w, h, color, opa) {
  return rect(name, x, y, w, h, color, {
    bg_opa: opa || 'LV_OPA_COVER', radius: 0
  });
}

function label(name, x, y, text, font, color, extra) {
  return N('lv_label', name, Object.assign({
    x: x, y: y, text: text, text_font: font, text_color: color || C.text
  }, extra));
}

function button(name, x, y, w, h, text, bg, color, events) {
  return N('lv_button', name, {
    x: x, y: y, w: w, h: h,
    text: text, text_font: 'cjk16', text_color: color || C.text,
    bg_color: bg, bg_opa: 'LV_OPA_COVER',
    radius: 8, border_width: 0, pad_all: 0,
    events: events || []
  });
}

function led(name, x, y, size, color) {
  return N('lv_led', name, {
    x: x, y: y, w: size, h: size,
    led_color: color, brightness: 255, led_on: true
  });
}

function bar(name, x, y, w, h, min, max, value, ind) {
  return N('lv_bar', name, {
    x: x, y: y, w: w, h: h,
    min: min, max: max, value: value,
    track_color: C.track, ind_color: ind, radius: 6
  });
}

function slider(name, x, y, w, h, min, max, value, events) {
  return N('lv_slider', name, {
    x: x, y: y, w: w, h: h,
    min: min, max: max, value: value,
    track_color: C.track, ind_color: C.blue,
    knob_color: C.text, radius: 6,
    events: events || []
  });
}

function spinbox(name, x, y, w, h, events) {
  return N('lv_spinbox', name, {
    x: x, y: y, w: w, h: h,
    min: 0, max: 9999, value: 200,
    digit_count: 4, dec_point: 0, step: 10, rollover: false,
    text_font: 'cjk20', text_color: C.text,
    bg_color: C.well, bg_opa: 'LV_OPA_COVER',
    radius: 6, border_width: 1, border_color: C.line,
    events: events || []
  });
}

/** 事件钩子：导出的 ui.h / ui_events.c 会为它生成声明与空实现 */
function ev(trigger, cb) { return { trigger: trigger, cb: cb }; }
const CLICK = 'LV_EVENT_CLICKED';
const CHANGED = 'LV_EVENT_VALUE_CHANGED';

/* ---------------------------------------------------------------- 文档 */

function buildDoc() {
  const k = [];   /* 顺序即绘制顺序：背景 → 卡片底 → 卡片内容 → 底栏 */

  /* ===== 1. 整屏底 + 顶栏 ===== */
  k.push(rect('bg_base', 0, 0, W, H, C.bg));
  k.push(rect('topbar', 0, 0, W, TOP_H, C.topbar));
  k.push(rect('brand_bar', 16, 13, 4, 28, C.blue));
  k.push(label('title', 30, 8, '折弯机控制系统', 'cjk20', C.text));
  /* 纯西文用 montserrat 14（lv_conf.h 已开），不占 cjk 字库 */
  k.push(label('subtitle', 30, 34, 'BENDING MACHINE  /  HMI  /  V1.0', '14', C.dim));

  k.push(rect('run_pill', 600, 12, 184, 30, C.greenBg, { radius: 15 }));
  k.push(led('run_led', 612, 21, 10, C.green));
  k.push(label('run_text', 630, 18, '自动运行中', 'cjk14', C.greenTx));
  k.push(label('run_mode', 712, 19, 'AUTO', '14', C.greenTx));
  k.push(rule('top_line', 0, TOP_H, W, 2, C.blue, 'LV_OPA_40'));

  /* ===== 2. 左列：折弯计数大卡 ===== */
  k.push(card('cnt_card', LX, 64, LW, 156));
  k.push(label('cnt_title', 32, 76, '折弯计数', 'cjk16', C.text));
  k.push(label('cnt_target', 360, 78, '目标 200 次', 'cjk14', C.sub));
  k.push(rule('cnt_div', 32, 104, 438, 1, C.line));

  /* 当前折弯次数 */
  k.push(label('cur_cap', 34, 112, '当前折弯次数 (次)', 'cjk14', C.sub));
  k.push(label('cur_val', 34, 132, '00128', 'cjk40', C.cyan));

  k.push(rule('cnt_vdiv', 246, 112, 1, 84, C.line));

  /* 剩余次数 */
  k.push(label('left_cap', 266, 112, '剩余次数 (次)', 'cjk14', C.sub));
  k.push(label('left_val', 266, 132, '00072', 'cjk40', C.amber));

  /* 完成进度 */
  k.push(label('prog_cap', 34, 186, '完成进度', 'cjk14', C.sub));
  k.push(bar('prog_bar', 112, 190, 300, 12, 0, 200, 128, C.blue));
  k.push(label('prog_val', 422, 186, '64%', 'cjk14', C.text));

  /* ===== 3. 左列：两台步进电机 ===== */
  /* 卡片先画，内容后画；两卡之间的 12px 是刻意的呼吸位 */
  k.push(card('m1_card', 16, 230, 229, 194));
  k.push(card('m2_card', 257, 230, 229, 194));

  function motorCard(prefix, dx, title, sub, pos, barVal, blocks) {
    const dy = 230;
    k.push(label(prefix + '_title', dx + 14, dy + 12, title, 'cjk16', C.text));
    k.push(label(prefix + '_sub', dx + 14, dy + 34, sub, 'cjk14', C.dim));
    k.push(led(prefix + '_led', dx + 14, dy + 60, 12, C.green));
    k.push(label(prefix + '_state', dx + 34, dy + 58, '伺服已使能', 'cjk14', C.greenTx));
    k.push(label(prefix + '_pos_cap', dx + 14, dy + 84, '当前位置 (度)', 'cjk14', C.sub));
    k.push(label(prefix + '_pos', dx + 14, dy + 102, pos, 'cjk28', C.text));
    k.push(bar(prefix + '_bar', dx + 14, dy + 142, 201, 10, 0, 180, barVal, C.cyan));
    blocks.forEach(function (b, i) {
      k.push(rect(prefix + '_blk_' + i, dx + 14 + b.x, dy + 160, b.w, 24,
        b.on ? C.greenDk : C.track, { radius: 4 }));
      k.push(label(prefix + '_blk_t_' + i, dx + 14 + b.x + b.tx, dy + 163,
        b.t, b.font || '14', b.on ? C.text : C.sub));
    });
  }

  /* M1：4 个手指同步驱动，用 4 个小块分别表示到位状态 */
  motorCard('m1', 16, '四指电机 M1', '4 手指同步驱动', '090', 90, [
    { x: 0,  w: 44, t: 'F1', tx: 14, on: true },
    { x: 52, w: 44, t: 'F2', tx: 14, on: true },
    { x: 104, w: 44, t: 'F3', tx: 14, on: true },
    { x: 156, w: 44, t: 'F4', tx: 14, on: false }
  ]);

  /* M2：大拇指独立驱动 */
  motorCard('m2', 257, '拇指电机 M2', '大拇指独立驱动', '045', 45, [
    { x: 0, w: 201, t: '大拇指 已到位', tx: 12, on: true, font: 'cjk14' }
  ]);

  /* ===== 4. 右列：参数设置 ===== */
  k.push(card('set_card', RX, 64, RW, 216));
  k.push(label('set_title', 514, 76, '参数设置', 'cjk16', C.text));
  k.push(rule('set_div', 514, 102, 256, 1, C.line));

  k.push(label('target_cap', 514, 112, '目标折弯次数', 'cjk14', C.sub));
  k.push(button('target_dec', 514, 134, 40, 40, '-', C.btn, C.text,
    [ev(CLICK, 'on_target_dec')]));
  k.push(spinbox('target_box', 562, 134, 160, 40,
    [ev(CHANGED, 'on_target_changed')]));
  k.push(button('target_inc', 730, 134, 40, 40, '+', C.btn, C.text,
    [ev(CLICK, 'on_target_inc')]));

  k.push(label('speed_cap', 514, 184, '运行速度', 'cjk14', C.sub));
  k.push(label('speed_val', 716, 184, '60 %', 'cjk14', C.cyan));
  k.push(slider('speed_slider', 514, 208, 256, 14, 10, 100, 60,
    [ev(CHANGED, 'on_speed_changed')]));
  k.push(label('speed_lo', 514, 230, '慢 10', 'cjk14', C.dim));
  k.push(label('speed_hi', 716, 230, '快 100', 'cjk14', C.dim));
  k.push(label('set_hint', 514, 254, '步进 10 次  /  速度 10-100', 'cjk14', C.dim));

  /* ===== 5. 右列：运行控制 ===== */
  k.push(card('ctl_card', RX, 290, RW, 134));
  k.push(label('ctl_title', 514, 300, '运行控制', 'cjk16', C.text));
  k.push(button('btn_start', 514, 328, 123, 40, '启 动', '#1E9E6A', '#FFFFFF',
    [ev(CLICK, 'on_start_clicked')]));
  k.push(button('btn_pause', 647, 328, 123, 40, '暂 停', C.amberDk, '#FFFFFF',
    [ev(CLICK, 'on_pause_clicked')]));
  k.push(button('btn_reset', 514, 376, 123, 40, '复 位', C.btn, C.text,
    [ev(CLICK, 'on_reset_clicked')]));
  k.push(button('btn_estop', 647, 376, 123, 40, '急 停', C.red, '#FFFFFF',
    [ev(CLICK, 'on_estop_clicked')]));

  /* ===== 6. 底栏 ===== */
  k.push(rule('bot_line', 0, BOT_Y, W, 1, C.line));
  k.push(rect('bot_bar', 0, BOT_Y + 1, W, H - BOT_Y - 1, C.bottom));
  k.push(led('bot_led', 16, 449, 10, C.green));
  k.push(label('bot_s1', 34, 445, '急停回路正常', 'cjk14', C.sub));
  k.push(label('bot_s2', 170, 445, '伺服已使能', 'cjk14', C.sub));
  k.push(label('bot_s3', 300, 445, '电机温度 42 度', 'cjk14', C.sub));
  k.push(label('bot_s4', 470, 445, '折弯模式 单次', 'cjk14', C.sub));
  k.push(label('bot_time', 660, 445, '2026-12-02  14:35', '14', C.dim));

  /* ---------------------------------------------------------------- 组装 */
  const root = N('lv_obj', 'scr_bending_machine', { x: 0, y: 0, w: W, h: H });
  root.children = k;

  return {
    format: 'lvgl-webdesigner',
    version: 3,
    activeScreenId: 'scr_bending_machine',
    screens: [{
      id: 'scr_bending_machine', name: 'scr_bending_machine',
      w: W, h: H, root: root
    }],
    styles: {},
    assets: {},
    /* 大号读数必须在这里登记，否则真机不会生成 ui_font_cjk28 / cjk40 */
    settings: {
      fontFamily: 'simhei',
      fontSizes: [14, 16, 20, 28, 40]
    }
  };
}

/* ---------------------------------------------------------------- 入口 */

(function () {
  const doc = buildDoc();
  const json = JSON.stringify(doc, null, 2);

  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'bending-machine.json'), json);
  fs.writeFileSync(path.join(OUT, 'bending-machine.js'),
    '/* 由 tools/make-bending-machine.js 生成，勿手改。800×480 折弯机工控界面。 */\n' +
    'window.LV_DEMOS = window.LV_DEMOS || {};\n' +
    'window.LV_DEMOS["bending-machine"] = ' + json + ';\n');

  const count = { total: 0, byType: {}, events: 0 };
  (function walk(n) {
    count.total++;
    count.byType[n.type] = (count.byType[n.type] || 0) + 1;
    count.events += (n.events || []).length;
    (n.children || []).forEach(walk);
  })(doc.screens[0].root);

  console.log('对象 ' + count.total + ' 个，' + W + '×' + H + '，事件 ' + count.events + ' 个');
  console.log('控件：' + JSON.stringify(count.byType));
  console.log('字号档位：' + doc.settings.fontSizes.join(', '));
  console.log('-> demos/bending-machine.json / demos/bending-machine.js');
})();

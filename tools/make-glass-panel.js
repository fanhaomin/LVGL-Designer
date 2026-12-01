/**
 * make-glass-panel.js —— 按截图复刻「毛玻璃智能家居面板」（480×480）
 *
 *   node tools/make-glass-panel.js
 *   → ~/Downloads/lvgl-glass-panel.js   可直接引的示例工程（用户要的交付）
 *   → ~/Downloads/lvgl-glass-panel.json 同一份工程，可用编辑器「读取」打开
 *   → demos/glass-panel.js / .json       软件内置一份，打开编辑器就能看到
 *
 * 为什么用脚本拼：
 *   截图里有 4 张玻璃卡、2×2 设备格、4 个快捷按钮和一堆线性图标，
 *   手写绝对坐标很快就会失去对齐关系。脚本里统一用栅格常量，改一处全体跟着动。
 *
 * 硬约束（和 make-dashboard.js 一致）：
 *   - 只用 LVGL 9.5 真有的东西；所有位置都是算好的绝对坐标。
 *   - 图标不用图片/emoji：图片在设计器里是占位、emoji 进不了点阵字体，
 *     所以一律用 lv_obj / lv_line 拼线性图形。
 *   - 字号只能取 cjk14/16/20 与 montserrat 14/16/20（lv_conf.h 里真编进去的）。
 *     截图里 60px 的大时钟用 transform_scale 把 montserrat 20 放大 3 倍，
 *     而不是写一个不存在的 lv_font_montserrat_60。
 *   - 中文必须挂 cjk 字体，否则画布正常、真机豆腐块。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

const W = 480;
const H = 480;

// ---------------------------------------------------------------- 设计令牌
const C = {
  ink: '#1B2B3A',        // 卡片主文字
  ink2: '#5B6B7C',       // 次级文字
  ink3: '#8AA0B2',       // 箭头 / 更弱的文字
  white: '#FFFFFF',
  blue: '#2F7DF6',
  blueSoft: '#DCEBFF',
  blueDeep: '#1E5FD0',
  green: '#2FBF71',
  greenText: '#20A35E',
  purple: '#8B5CF6',
  amber: '#FFC94D',
  track: '#D9E4EE',      // 进度条轨道
  glassLine: '#FFFFFF',  // 玻璃高光描边
  glassFill: '#FFFFFF',
  cell: '#FFFFFF',
  grayText: '#98A7B6'
};

// 栅格
const PAD = 16;
const CARD_W = 216;
const GAP = 16;
const COL_L = PAD;
const COL_R = PAD + CARD_W + GAP;
const ROW1 = 168, CARD_H1 = 140;
const ROW2 = 316, CARD_H2 = 146;

// ---------------------------------------------------------------- 构造器
let seq = 0;
const usedNames = new Set();

/** 节点名全局唯一：它就是生成的 C 变量名 */
function uniq(base) {
  let n = base, i = 2;
  while (usedNames.has(n)) { n = base + '_' + i; i += 1; }
  usedNames.add(n);
  return n;
}

function N(type, name, props, kids) {
  return Object.assign({
    id: 'n' + (++seq).toString(36),
    type: type,
    name: uniq(name),
    children: kids || []
  }, props);
}

function label(name, x, y, text, extra) {
  return N('lv_label', name, Object.assign({
    x: x, y: y, text: text, text_color: C.ink, text_font: 'cjk14'
  }, extra));
}

/** 大号数字：把内置的 montserrat 20 用 style transform 放大，轴心固定在左上角 */
function bigLabel(name, x, y, text, scale, color, extra) {
  return label(name, x, y, text, Object.assign({
    text_font: '20', text_color: color,
    transform_scale_x: scale, transform_scale_y: scale,
    transform_pivot_x: 0, transform_pivot_y: 0
  }, extra));
}

/** 纯色块 / 描边框 / 圆点，图标与背景全靠它 */
function box(name, x, y, w, h, color, opa, radius, extra) {
  return N('lv_obj', name, Object.assign({
    x: x, y: y, w: w, h: h,
    bg_color: color, bg_opa: opa,
    radius: radius == null ? 0 : radius,
    border_width: 0, pad_all: 0
  }, extra || {}));
}

/** 椭圆（树叶、光斑） */
function oval(name, x, y, w, h, color, opa) {
  return box(name, x, y, w, h, color, opa, Math.round(Math.min(w, h) / 2));
}

/** 线性图形：points 是相对本对象左上角的 "x,y x,y ..." */
function line(name, x, y, w, h, points, color, width, extra) {
  return N('lv_line', name, Object.assign({
    x: x, y: y, w: w, h: h,
    points: points, line_width: width, line_color: color,
    line_rounded: true, pad_all: 0
  }, extra || {}));
}

/**
 * 玻璃卡片：半透明白 + 背景模糊 + 一圈白色高光。
 * bg_opa < 100% 才透得出背后，blur_backdrop 才糊的是背景而不是自己。
 */
function glass(name, x, y, w, h, extra) {
  return N('lv_obj', name, Object.assign({
    x: x, y: y, w: w, h: h,
    bg_color: C.glassFill, bg_opa: 'LV_OPA_55',
    radius: 18,
    border_width: 1, border_color: C.glassLine, border_opa: 'LV_OPA_70',
    blur_radius: 20, blur_backdrop: true,
    pad_all: 0
  }, extra || {}));
}

/** 卡片里的小格子（设备状态格） */
function cell(name, x, y, w, h) {
  return N('lv_obj', name, {
    x: x, y: y, w: w, h: h,
    bg_color: C.cell, bg_opa: 'LV_OPA_45',
    radius: 12, border_width: 1,
    border_color: C.glassLine, border_opa: 'LV_OPA_65',
    pad_all: 0
  });
}

function sw(name, x, y, on) {
  return N('lv_switch', name, {
    x: x, y: y, w: 24, h: 13,
    track_color: on ? '#CDEEDC' : '#D2DCE6',
    ind_color: on ? C.green : '#AAB8C6',
    checked: !!on
  });
}

function bar(name, x, y, w, value, color) {
  return N('lv_bar', name, {
    x: x, y: y, w: w, h: 4,
    min: 0, max: 100, value: value,
    track_color: C.track, ind_color: color, radius: 2
  });
}

function arrow(name, x, y, color) {
  return line(name, x, y, 8, 12, '0,0 6,6 0,12', color || C.ink3, 2);
}

/** 整屏柔光：线性渐变从一边淡到透明，避免"大圆自身模糊"的硬边 */
function wash(name, dir, fromOpa, toOpa, color, extra) {
  return N('lv_obj', name, Object.assign({
    x: 0, y: 0, w: W, h: H,
    bg_color: color, bg_grad_color: color, bg_grad_dir: dir,
    bg_main_opa: fromOpa, bg_grad_opa: toOpa,
    bg_opa: 'LV_OPA_COVER',
    radius: 0, border_width: 0, pad_all: 0
  }, extra || {}));
}

// ---------------------------------------------------------------- 线性图标
// 全部用 lv_obj / lv_line 拼，尺寸约 16×16，塞在卡片标题或格子左上。

function icoMonitor(p, x, y, col) {
  p.children.push(box('i_mon_frame', x, y, 16, 12, col, 'LV_OPA_TRANSP', 2,
    { border_width: 2, border_color: col }));
  p.children.push(box('i_mon_stand', x + 6, y + 12, 4, 3, col, 'LV_OPA_COVER', 1));
}

function icoHouse(p, x, y, col) {
  p.children.push(line('i_house_roof', x, y, 16, 16, '0,8 8,1 16,8', col, 2));
  p.children.push(box('i_house_body', x + 4, y + 8, 9, 8, col, 'LV_OPA_TRANSP', 1,
    { border_width: 2, border_color: col }));
}

function icoBulb(p, x, y, col) {
  p.children.push(oval('i_bulb_glow', x + 2, y, 12, 12, col, 'LV_OPA_COVER'));
  p.children.push(box('i_bulb_base', x + 4, y + 11, 8, 4, col, 'LV_OPA_COVER', 1));
}

function icoFan(p, x, y, col) {
  p.children.push(oval('i_fan_hub', x + 5, y + 5, 6, 6, col, 'LV_OPA_COVER'));
  p.children.push(line('i_fan_b1', x, y, 16, 16, '8,1 8,6', col, 2));
  p.children.push(line('i_fan_b2', x, y, 16, 16, '1,12 6,9', col, 2));
  p.children.push(line('i_fan_b3', x, y, 16, 16, '15,12 10,9', col, 2));
}

function icoCurtain(p, x, y, col) {
  p.children.push(box('i_cur_rail', x, y, 16, 2, col, 'LV_OPA_COVER', 1));
  p.children.push(box('i_cur_l', x + 1, y + 3, 6, 12, col, 'LV_OPA_TRANSP', 2,
    { border_width: 2, border_color: col }));
  p.children.push(box('i_cur_r', x + 9, y + 3, 6, 12, col, 'LV_OPA_TRANSP', 2,
    { border_width: 2, border_color: col }));
}

function icoCamera(p, x, y, col) {
  p.children.push(box('i_cam_body', x, y + 3, 13, 10, col, 'LV_OPA_TRANSP', 3,
    { border_width: 2, border_color: col }));
  p.children.push(oval('i_cam_lens', x + 5, y + 6, 5, 5, col, 'LV_OPA_COVER'));
  p.children.push(box('i_cam_top', x + 10, y + 1, 5, 4, col, 'LV_OPA_COVER', 1));
}

function icoThermometer(p, x, y, col) {
  p.children.push(box('i_tmp_stem', x + 6, y, 4, 11, col, 'LV_OPA_TRANSP', 2,
    { border_width: 2, border_color: col }));
  p.children.push(oval('i_tmp_bulb', x + 3, y + 9, 10, 10, col, 'LV_OPA_COVER'));
}

function icoStar(p, x, y, col) {
  // 五角星轮廓（10 个顶点）
  p.children.push(line('i_star', x, y, 16, 16,
    '8,0 10,6 16,6 11,10 13,16 8,12 3,16 5,10 0,6 6,6 8,0', col, 2));
}

function icoDrop(p, x, y, col) {
  p.children.push(line('i_drop_tip', x, y, 14, 16, '7,0 3,7 11,7 7,0', col, 2));
  p.children.push(oval('i_drop_body', x + 1, y + 5, 12, 11, col, 'LV_OPA_COVER'));
}

function icoSmile(p, x, y, col) {
  p.children.push(box('i_smile_ring', x, y, 14, 14, col, 'LV_OPA_TRANSP', 7,
    { border_width: 2, border_color: col }));
  p.children.push(oval('i_smile_e1', x + 4, y + 5, 2, 2, col, 'LV_OPA_COVER'));
  p.children.push(oval('i_smile_e2', x + 9, y + 5, 2, 2, col, 'LV_OPA_COVER'));
  p.children.push(line('i_smile_m', x, y, 14, 14, '3,9 7,11 11,9', col, 2));
}

function icoMoon(p, x, y, cutColor) {
  // 白圆 + 用按钮底色再盖一个偏移圆，切出月牙
  p.children.push(oval('i_moon_full', x, y, 16, 16, C.white, 'LV_OPA_COVER'));
  p.children.push(oval('i_moon_cut', x + 6, y - 3, 14, 14, cutColor, 'LV_OPA_COVER'));
}

function icoShield(p, x, y, col) {
  p.children.push(box('i_shield_body', x + 1, y, 14, 10, col, 'LV_OPA_TRANSP', 3,
    { border_width: 2, border_color: col }));
  p.children.push(line('i_shield_tip', x, y, 16, 16, '1,9 8,16 15,9', col, 2));
}

function icoGrid(p, x, y, col) {
  [[0, 0], [9, 0], [0, 9], [9, 9]].forEach(function (d, i) {
    p.children.push(box('i_grid_' + i, x + d[0], y + d[1], 7, 7, col, 'LV_OPA_COVER', 2));
  });
}

function icoSunCloud(p, x, y, sunColor) {
  p.children.push(oval('i_sun', x + 12, y, 14, 14, sunColor, 'LV_OPA_COVER'));
  p.children.push(line('i_sun_r1', x, y, 40, 30, '19,0 19,3', sunColor, 2));
  p.children.push(line('i_sun_r2', x, y, 40, 30, '31,2 29,5', sunColor, 2));
  p.children.push(line('i_sun_r3', x, y, 40, 30, '12,2 14,5', sunColor, 2));
  p.children.push(oval('i_cloud_a', x + 2, y + 12, 20, 16, C.white, 'LV_OPA_COVER'));
  p.children.push(oval('i_cloud_b', x + 14, y + 9, 20, 20, C.white, 'LV_OPA_COVER'));
  p.children.push(box('i_cloud_base', x + 6, y + 20, 28, 9, C.white, 'LV_OPA_COVER', 4));
}

function icoWifi(p, x, y, col) {
  p.children.push(line('i_wifi_1', x, y, 18, 14, '1,5 9,1 17,5', col, 2));
  p.children.push(line('i_wifi_2', x, y, 18, 14, '4,9 9,5 14,9', col, 2));
  p.children.push(oval('i_wifi_dot', x + 7, y + 10, 4, 4, col, 'LV_OPA_COVER'));
}

function icoPin(p, x, y, col) {
  p.children.push(box('i_pin_ring', x + 1, y, 11, 11, col, 'LV_OPA_TRANSP', 6,
    { border_width: 2, border_color: col }));
  p.children.push(line('i_pin_tail', x, y, 14, 16, '6,10 6,16', col, 2));
}

function icoBattery(p, x, y, col) {
  p.children.push(box('i_bat_body', x, y, 16, 10, col, 'LV_OPA_TRANSP', 2,
    { border_width: 2, border_color: col }));
  p.children.push(box('i_bat_fill', x + 2, y + 2, 10, 6, col, 'LV_OPA_COVER', 1));
  p.children.push(box('i_bat_head', x + 16, y + 3, 3, 4, col, 'LV_OPA_COVER', 1));
}

// ---------------------------------------------------------------- 屏幕
const root = N('lv_obj', 'scr_glass', {
  isScreen: true,
  bg_color: '#4A6B7A', bg_opa: 'LV_OPA_COVER',
  bg_grad_color: '#16324A', bg_grad_dir: 'LV_GRAD_DIR_VER', bg_grad_stop: 255,
  radius: 0, border_width: 0, pad_all: 0
});

function add(node) { root.children.push(node); return node; }

// ================================================================ 背景"照片"
// 没有图片导入器（画布里图片只是占位），所以用图元搭一张模糊的窗景：
// 柔光打底 → 木梁与窗框的硬边界 → 树叶、白花、光斑 → 底部暗角。
// 卡片盖上去时，backdrop blur 糊的正是这些硬边界，玻璃才有内容可透。

add(wash('bg_warm', 'LV_GRAD_DIR_VER', 'LV_OPA_45', 'LV_OPA_TRANSP', '#FFF1CF'));
add(wash('bg_green', 'LV_GRAD_DIR_HOR', 'LV_OPA_TRANSP', 'LV_OPA_45', '#8FD2B0'));
add(wash('bg_deep', 'LV_GRAD_DIR_VER', 'LV_OPA_TRANSP', 'LV_OPA_55', '#0B2C4A'));

// 屋檐木梁：三条斜线，粗细递减
add(line('beam_0', 0, 0, 480, 150, '0,0 320,124', '#2B3A42', 26,
  { line_opa: 'LV_OPA_45' }));
add(line('beam_1', 0, 0, 480, 150, '0,14 268,112', '#3C4C52', 12,
  { line_opa: 'LV_OPA_35' }));
add(line('beam_2', 150, 0, 330, 150, '0,0 250,100', '#2B3A42', 7,
  { line_opa: 'LV_OPA_30' }));

// 窗框：一竖一斜，亮色低透明度
add(line('frame_v', 286, 0, 194, 230, '62,0 62,230', '#E2EFE6', 9,
  { line_opa: 'LV_OPA_28' }));
add(line('frame_h', 280, 76, 200, 110, '0,44 200,8', '#E2EFE6', 7,
  { line_opa: 'LV_OPA_24' }));

// 窗外的树：一组半透明椭圆，深浅交错
const leaves = [
  [302, 14, 88, 46, '#6FA77B', 'LV_OPA_40'],
  [378, 6, 96, 54, '#4E8C68', 'LV_OPA_45'],
  [336, 52, 74, 38, '#8DC49A', 'LV_OPA_35'],
  [412, 58, 70, 40, '#3E7A5A', 'LV_OPA_40'],
  [288, 92, 62, 30, '#5D9970', 'LV_OPA_35'],
  [380, 110, 96, 50, '#7FB68D', 'LV_OPA_30'],
  [30, 150, 74, 34, '#5D9970', 'LV_OPA_25'],
  [110, 206, 96, 44, '#7FB68D', 'LV_OPA_22'],
  [332, 176, 120, 56, '#4E8C68', 'LV_OPA_25'],
  [40, 300, 110, 50, '#3E7A5A', 'LV_OPA_25']
];
leaves.forEach(function (d, i) {
  add(oval('leaf_' + i, d[0], d[1], d[2], d[3], d[4], d[5]));
});

// 白花与光斑：小圆点让"照片"有颗粒感
const blooms = [
  [330, 34, 15], [356, 20, 11], [398, 44, 13], [424, 26, 9],
  [312, 74, 10], [368, 84, 14], [438, 96, 11], [286, 132, 9],
  [70, 178, 12], [148, 232, 10], [420, 190, 13], [226, 268, 9]
];
blooms.forEach(function (d, i) {
  add(oval('bloom_' + i, d[0], d[1], d[2], d[2], '#FFFFFF', 'LV_OPA_55'));
});
add(oval('glow_right', 330, 96, 150, 150, '#FFF6D8', 'LV_OPA_18'));
add(oval('glow_left', -30, 190, 240, 240, '#A8E0C6', 'LV_OPA_15'));

// 底部室内暗面
add(box('room_floor', 0, 306, W, H - 306, '#0F2A3E', 'LV_OPA_25', 0));

// 顶部暗角：状态栏与大时钟是白字，背景得压一档
add(N('lv_obj', 'top_shade', {
  x: 0, y: 0, w: W, h: 172,
  bg_color: '#0A1C2E', bg_grad_color: '#0A1C2E', bg_grad_dir: 'LV_GRAD_DIR_VER',
  bg_main_opa: 'LV_OPA_35', bg_grad_opa: 'LV_OPA_TRANSP',
  bg_opa: 'LV_OPA_COVER',
  radius: 0, border_width: 0, pad_all: 0
}));

// ================================================================ 状态栏
add(label('status_time', 16, 8, '12:58', { text_font: '14', text_color: C.white }));
const pin = add(N('lv_obj', 'status_pin', {
  x: 394, y: 8, w: 14, h: 16,
  bg_opa: 'LV_OPA_TRANSP', border_width: 0, pad_all: 0
}));
icoPin(pin, 0, 0, C.white);
const wifi = add(N('lv_obj', 'status_wifi', {
  x: 420, y: 9, w: 18, h: 14,
  bg_opa: 'LV_OPA_TRANSP', border_width: 0, pad_all: 0
}));
icoWifi(wifi, 0, 0, C.white);
const bat = add(N('lv_obj', 'status_bat', {
  x: 448, y: 10, w: 20, h: 10,
  bg_opa: 'LV_OPA_TRANSP', border_width: 0, pad_all: 0
}));
icoBattery(bat, 0, 0, C.white);

// ================================================================ 主时钟
add(bigLabel('clock_big', 14, 40, '12:58', 768, C.white));
add(label('clock_date', 18, 114, '11月29日 星期日', {
  text_font: 'cjk14', text_color: C.white
}));

// ================================================================ 天气卡
const weather = add(glass('card_weather', 278, 44, 186, 116, {
  bg_color: '#E7F3FF', bg_opa: 'LV_OPA_60', radius: 20,
  border_opa: 'LV_OPA_80'
}));
// 天气卡是 lv_obj，图标作为子节点挂在卡片内（坐标相对卡片）
const suncloud = N('lv_obj', 'weather_ico', {
  x: 12, y: 12, w: 40, h: 30,
  bg_opa: 'LV_OPA_TRANSP', border_width: 0, pad_all: 0
});
weather.children.push(suncloud);
icoSunCloud(suncloud, 0, 0, C.amber);

weather.children.push(bigLabel('weather_temp', 86, 14, '5°C', 384, C.ink));
weather.children.push(label('weather_range', 88, 56, '1~7°C', {
  text_font: '14', text_color: C.ink2
}));
weather.children.push(label('weather_city', 88, 78, 'Beijing', {
  text_font: '14', text_color: C.ink2
}));

// ================================================================ 卡片 1：电脑信息
const pc = add(glass('card_pc', COL_L, ROW1, CARD_W, CARD_H1));
icoMonitor(pc, 14, 12, C.blue);
pc.children.push(label('pc_title', 38, 10, '电脑信息', {
  text_font: 'cjk16', text_color: C.ink
}));
pc.children.push(arrow('pc_arrow', 194, 16));

const pcRows = [
  ['CPU 使用率', '1%', 1, C.blue],
  ['内存使用', '7%', 7, C.green],
  ['存储空间', '5%', 5, C.purple]
];
pcRows.forEach(function (r, i) {
  const y = 38 + i * 34;
  pc.children.push(label('pc_k' + i, 16, y, r[0], {
    text_font: 'cjk14', text_color: C.ink2
  }));
  pc.children.push(label('pc_v' + i, 176, y, r[1], {
    text_font: '14', text_color: C.ink
  }));
  pc.children.push(bar('pc_bar' + i, 16, y + 20, 184, r[2], r[3]));
});

// ================================================================ 卡片 2：智能家居
const smart = add(glass('card_smart', COL_R, ROW1, CARD_W, CARD_H1));
icoHouse(smart, 14, 12, C.blue);
smart.children.push(label('smart_title', 38, 10, '智能家居', {
  text_font: 'cjk16', text_color: C.ink
}));
smart.children.push(arrow('smart_arrow', 194, 16));

const devices = [
  { name: '客厅灯', state: '已开启', on: true, ico: icoBulb },
  { name: '风扇', state: '已关闭', on: false, ico: icoFan },
  { name: '窗帘', state: '已开启', on: true, ico: icoCurtain },
  { name: '摄像头', state: '在线', on: null, ico: icoCamera }
];
devices.forEach(function (d, i) {
  const cx = 10 + (i % 2) * 102;
  const cy = 38 + Math.floor(i / 2) * 50;
  const c = cell('dev_cell_' + i, cx, cy, 98, 44);
  smart.children.push(c);
  d.ico(c, 8, 7, i === 0 ? C.amber : C.blue);
  c.children.push(label('dev_name_' + i, 26, 5, d.name, {
    text_font: 'cjk14', text_color: C.ink
  }));
  c.children.push(label('dev_state_' + i, 26, 21, d.state, {
    text_font: 'cjk14',
    text_color: d.on === null ? C.blue : (d.on ? C.greenText : C.grayText)
  }));
  if (d.on === null) {
    c.children.push(arrow('dev_more_' + i, 78, 16, C.ink3));
  } else {
    c.children.push(sw('dev_sw_' + i, 68, 26, d.on));
  }
});

// ================================================================ 卡片 3：室内环境
const env = add(glass('card_env', COL_L, ROW2, CARD_W, CARD_H2));
icoThermometer(env, 14, 12, C.blue);
env.children.push(label('env_title', 38, 10, '室内环境', {
  text_font: 'cjk16', text_color: C.ink
}));
env.children.push(bigLabel('env_temp', 16, 40, '22.7°C', 384, C.ink));

const dropIco = N('lv_obj', 'env_drop_ico', {
  x: 118, y: 44, w: 14, h: 16,
  bg_opa: 'LV_OPA_TRANSP', border_width: 0, pad_all: 0
});
icoDrop(dropIco, 0, 0, C.blue);
env.children.push(dropIco);
env.children.push(label('env_hum', 136, 44, '56%', {
  text_font: '14', text_color: C.ink2
}));
const smileIco = N('lv_obj', 'env_smile_ico', {
  x: 164, y: 45, w: 14, h: 14,
  bg_opa: 'LV_OPA_TRANSP', border_width: 0, pad_all: 0
});
icoSmile(smileIco, 0, 0, C.green);
env.children.push(smileIco);
env.children.push(label('env_comfort', 182, 44, '舒适', {
  text_font: 'cjk14', text_color: C.ink2
}));
env.children.push(label('env_delta', 16, 80, '▲ +0.8°C', {
  text_font: 'cjk14', text_color: C.greenText
}));

// 温度趋势：一条蓝色波浪线，底下垫一层浅蓝渐变
env.children.push(N('lv_obj', 'env_chart_bg', {
  x: 16, y: 98, w: 184, h: 40,
  bg_color: '#DDEEFF', bg_grad_color: '#EAF5FF', bg_grad_dir: 'LV_GRAD_DIR_VER',
  bg_grad_stop: 255, bg_opa: 'LV_OPA_50',
  radius: 8, border_width: 0, pad_all: 0
}));
env.children.push(line('env_wave', 16, 98, 184, 40,
  '0,26 14,24 28,27 42,22 56,25 70,19 84,23 98,17 112,21 126,15 140,20 154,16 168,22 184,18',
  C.blue, 2, { line_opa: 'LV_OPA_85' }));

// ================================================================ 卡片 4：快捷控制
const quick = add(glass('card_quick', COL_R, ROW2, CARD_W, CARD_H2));
icoStar(quick, 14, 12, C.blue);
quick.children.push(label('quick_title', 38, 10, '快捷控制', {
  text_font: 'cjk16', text_color: C.ink
}));
quick.children.push(arrow('quick_arrow', 194, 16));

const quicks = [
  { text: '回家', ico: function (p, x, y, col) { icoHouse(p, x, y, col); } },
  { text: '睡眠', active: true, ico: function (p, x, y) { icoMoon(p, x, y, C.blue); } },
  { text: '布防', ico: function (p, x, y, col) { icoShield(p, x, y, col); } },
  { text: '应用', ico: function (p, x, y, col) { icoGrid(p, x, y, col); } }
];
const QW = 42, QGAP = 10, QX0 = 9, QY = 44;
quicks.forEach(function (q, i) {
  const x = QX0 + i * (QW + QGAP);
  const b = N('lv_obj', 'quick_btn_' + i, Object.assign({
    x: x, y: QY, w: QW, h: QW,
    radius: 12, border_width: 1, border_color: C.glassLine,
    border_opa: 'LV_OPA_80', pad_all: 0
  }, q.active
    ? { bg_color: C.blue, bg_opa: 'LV_OPA_COVER' }
    : { bg_color: C.white, bg_opa: 'LV_OPA_60' }));
  quick.children.push(b);
  q.ico(b, 13, 13, q.active ? C.white : C.blue);
  quick.children.push(label('quick_txt_' + i, x + 7, QY + 50, q.text, {
    text_font: 'cjk14',
    text_color: q.active ? C.blue : C.ink2
  }));
});

// ================================================================ 输出
const doc = {
  format: 'lvgl-webdesigner',
  version: 3,
  activeScreenId: 'scr_glass_0',
  screens: [{ id: 'scr_glass_0', name: 'scr_glass', w: W, h: H, root: root }],
  styles: {},
  assets: {}
};

const json = JSON.stringify(doc, null, 2);
const header =
  '/* 由 tools/make-glass-panel.js 生成，勿手改。file:// 下用 <script> 引入，绕开 fetch 的跨域限制。 */\n' +
  'window.LV_DEMOS = window.LV_DEMOS || {};\n';
const js = header + 'window.LV_DEMOS["glass-panel"] = ' + json + ';\n';

const dl = path.join(os.homedir(), 'Downloads');
fs.mkdirSync(dl, { recursive: true });
fs.writeFileSync(path.join(dl, 'lvgl-glass-panel.js'), js);
fs.writeFileSync(path.join(dl, 'lvgl-glass-panel.json'), json);

const demoDir = path.join(__dirname, '..', 'demos');
fs.mkdirSync(demoDir, { recursive: true });
fs.writeFileSync(path.join(demoDir, 'glass-panel.js'), js);
fs.writeFileSync(path.join(demoDir, 'glass-panel.json'), json);

let count = 0;
(function walk(n) { count += 1; (n.children || []).forEach(walk); })(root);
console.log('对象 ' + count + ' 个，' + W + '×' + H);
console.log('-> ' + path.join(dl, 'lvgl-glass-panel.js'));
console.log('-> ' + path.join(dl, 'lvgl-glass-panel.json'));
console.log('-> demos/glass-panel.js / .json');

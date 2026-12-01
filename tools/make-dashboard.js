/**
 * make-dashboard.js —— 生成「智能家居面板」示例工程
 *
 *   node tools/make-dashboard.js
 *   → demos/smart-home.json   可直接"读取"的工程
 *   → demos/smart-home.js     给 index.html 直接引的版本（file:// 也能用）
 *
 * 为什么用脚本拼而不是手写 JSON：
 *   这张图有 120 多个对象，手写坐标很快就会失去对齐关系。脚本里可以写
 *   网格常量（卡片宽、行高、间距），改一处全体跟着动 —— 布局才是可维护的，
 *   而不是一堆魔法数字。
 *
 * 设计约束（都是硬约束，不是偏好）：
 *   - 只用 LVGL 真有的东西。没有圆角图片、没有 flex 自动布局，
 *     所以所有位置都是算好的绝对坐标。
 *   - 模糊用 9.5 的 blur_radius / blur_backdrop，不是 CSS 那套：
 *     它只在自己这块矩形里做卷积，不会把颜色扩散到区域外（见下面 wash 的说明）。
 *   - 字号只能取 cjk14 / cjk16 / cjk20 和 montserrat 的 14/16/20：
 *     这些是 lv_conf.h 里真的编进去的字号，写别的链接不过。
 *   - 中文必须显式挂 cjk 字体。少了这一步，画布上一切正常，真机上是豆腐块。
 */
'use strict';

const fs = require('fs');
const path = require('path');

const W = 960;
const H = 600;

// ---------------------------------------------------------------- 设计令牌

const C = {
  bgTop: '#16211F',
  bgBot: '#0A1013',

  cardTop: '#243230',
  card: '#1B2624',
  cardLine: '#2E3D3A',
  chip: '#1B2724',
  chipLine: '#2C3A36',
  well: '#16211F',

  text: '#E9F0EE',
  /* 次级文字是压着"彩色柔光 + 深色玻璃"看的，比纯深底时得再亮一档，
     否则「已关闭」「17°」这种小字直接糊进背景里。 */
  sub: '#A7BBB5',
  dim: '#86998F',

  blue: '#2F7DF6',
  blueSoft: '#1B3E6E',
  blueText: '#7FB0FF',
  green: '#3ED598',
  amber: '#F2C14E',
  warm: '#FFD9A0',
  cool: '#A9C8FF'
};

// 栅格
const M = 20;                 // 页边距
const R1 = 132, H1 = 110;     // 第一行
const R2 = 254, H2 = 200;     // 第二行
const R3 = 466, H3 = 112;     // 第三行
const CA = { x: M, w: 316 };              // 左列
const CB = { x: 350, w: 316 };            // 中列
const CC = { x: 680, w: W - M - 680 };    // 右列 = 260

// ---------------------------------------------------------------- 构造器

let seq = 0;
const usedNames = new Set();

/** 节点名必须全局唯一：它就是生成的 C 变量名 */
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

/**
 * 玻璃卡片：半透明填充 + 背景模糊 + 一层更亮的描边。
 *
 * 三个参数缺一不可，少一个就不是毛玻璃：
 *   bg_opa < 100%   —— LVGL 只在"部件半透明"时才把背后的东西透出来；
 *   blur_backdrop   —— true 才是"糊背后已经画好的内容"。false 糊的是自己这层
 *                      填充，纯色糊完还是纯色，白花一次卷积的时间；
 *   border 用白色低透明度 —— 玻璃的厚度感全靠这一圈高光，深色描边会像塑料。
 *
 * blur_radius 28 是试出来的：再小看不出糊，再大卡片会自己糊成一团、边界消失。
 */
function card(name, x, y, w, h, extra) {
  return N('lv_obj', name, Object.assign({
    x: x, y: y, w: w, h: h,
    bg_color: '#16211F', bg_opa: 'LV_OPA_40',
    radius: 18, border_width: 1, border_color: '#FFFFFF',
    border_opa: 'LV_OPA_16',
    blur_radius: 28, blur_backdrop: true,
    pad_all: 0
  }, extra));
}

/**
 * 柔光：一整屏的线性渐变，从屏幕某一边的彩色渐隐到完全透明。
 *
 * 为什么不用"大圆 + 自身模糊"（试过了，不行）：
 * LVGL 的 blur 只在对象自己的矩形区域内做卷积，圆里的颜色不会往区域外扩散。
 * 所以圆的边缘永远是一条硬弧线 —— 近看就是贴了个色块，比不做还难看。
 *
 * 线性渐变没有这个问题：矩形跟屏幕一样大，四条边都在屏幕外；
 * 而渐变淡出的那一端本身就是 0% 透明，接缝根本不存在。
 *
 * bg_main_opa / bg_grad_opa 是渐变两端的透明度，和 bg_opa 相乘。
 * 所以这里 bg_opa 给 COVER，浓淡完全交给两端。
 */
function wash(name, dir, fromOpa, toOpa, color) {
  return N('lv_obj', name, {
    x: 0, y: 0, w: W, h: H,
    bg_color: color, bg_grad_color: color, bg_grad_dir: dir,
    bg_main_opa: fromOpa, bg_grad_opa: toOpa,
    bg_opa: 'LV_OPA_COVER',
    radius: 0, border_width: 0, pad_all: 0
  });
}

function label(name, x, y, text, extra) {
  return N('lv_label', name, Object.assign({
    x: x, y: y, text: text, text_color: C.text, text_font: 'cjk14'
  }, extra));
}

function btn(name, x, y, w, h, text, extra) {
  return N('lv_button', name, Object.assign({
    x: x, y: y, w: w, h: h, text: text,
    text_color: C.text, text_font: 'cjk14',
    bg_color: '#0A0F14', bg_opa: 'LV_OPA_35',
    radius: Math.round(h / 2), border_width: 1,
    border_color: '#FFFFFF', border_opa: 'LV_OPA_16',
    blur_radius: 18, blur_backdrop: true,
    pad_all: 0
  }, extra));
}

function sw(name, x, y, w, h, on) {
  return N('lv_switch', name, {
    x: x, y: y, w: w, h: h,
    track_color: '#2A3835', ind_color: C.blue, checked: !!on
  });
}

/** 纯装饰色块（图标底座、进度点、圆形按钮都用它） */
function dot(name, x, y, w, h, color, radius) {
  return N('lv_obj', name, {
    x: x, y: y, w: w, h: h,
    bg_color: color, bg_opa: 'LV_OPA_COVER',
    radius: radius == null ? Math.round(Math.min(w, h) / 2) : radius,
    border_width: 0, pad_all: 0
  });
}

function led(name, x, y, color) {
  return N('lv_led', name, { x: x, y: y, w: 6, h: 6, led_color: color, brightness: 255, led_on: true });
}

function arc(name, x, y, size, track, ind, value, extra) {
  return N('lv_arc', name, Object.assign({
    x: x, y: y, w: size, h: size,
    track_color: track, ind_color: ind,
    arc_width: 10, arc_start: 135, arc_end: 45,
    min: 0, max: 100, value: value,
    knob_hide: true          // 仪表盘读数，不是可拖的旋钮
  }, extra));
}

// ---------------------------------------------------------------- 屏幕

const root = N('lv_obj', 'scr_home', {
  isScreen: true,
  bg_color: C.bgTop, bg_opa: 'LV_OPA_COVER',
  bg_grad_color: C.bgBot, bg_grad_dir: 'LV_GRAD_DIR_VER', bg_grad_stop: 255,
  radius: 0, border_width: 0, pad_all: 0
});

function add(node) { root.children.push(node); return node; }

// ================================================================ 背景光斑
//
// 毛玻璃最容易被忽略的前提：**背后得有东西可糊**。
// 纯深色渐变糊完还是纯深色，玻璃片等于不存在 —— 所以先铺三个光斑。
// 它们必须第一个进 root.children：LVGL 按加入顺序绘制，晚一步就被卡片盖住。

add(wash('wash_top', 'LV_GRAD_DIR_VER', 'LV_OPA_40', 'LV_OPA_TRANSP', C.blue));
add(wash('wash_right', 'LV_GRAD_DIR_HOR', 'LV_OPA_TRANSP', 'LV_OPA_30', C.green));
add(wash('wash_left', 'LV_GRAD_DIR_HOR', 'LV_OPA_20', 'LV_OPA_TRANSP', '#8B5CF6'));
add(wash('wash_bottom', 'LV_GRAD_DIR_VER', 'LV_OPA_TRANSP', 'LV_OPA_25', '#FF8A3D'));

// ================================================================ 背景"房间"
//
// 这是和参考效果图差距最大的地方：图里整个面板浮在一间屋子前面，
// 所以玻璃"糊了什么"是看得见的 —— 地板、窗光、家具的边界都被糊开。
// 我们这边原本背后只有一片平滑渐变，糊与不糊完全没区别，玻璃就只剩一个半透明色块。
//
// 没有图片导入器，就用图元搭一个：墙、地板木纹、窗光、家具。
// 三条自我约束：
//   1. 低对比 —— 它是背景，不该和卡片抢注意力；
//   2. 必须有硬边界 —— 圆角、直线、色块交界，这些才是"被糊的对象"；
//   3. 全部半透明 —— 要让下面的柔光透上来，否则房间会把彩色盖死。

/** 一块材质：墙、地板、家具都用它 */
function slab(name, x, y, w, h, color, opa, radius, extra) {
  return N('lv_obj', name, Object.assign({
    x: x, y: y, w: w, h: h,
    bg_color: color, bg_opa: opa,
    radius: radius || 0, border_width: 0, pad_all: 0
  }, extra));
}

// 墙：比屏幕底色亮一点点，给上半屏一个"面"
add(slab('room_wall', 0, 0, W, 380, '#2A4A42', 'LV_OPA_40', 0, {
  bg_grad_color: '#16211F', bg_grad_dir: 'LV_GRAD_DIR_VER', bg_grad_stop: 255
}));

// 地板：木纹靠"底色 + 一条条更深的板缝"表现。板缝是 1px 直线，
// 正是最考验模糊的东西 —— 玻璃盖上去之后它应该消失成一片，而不是清晰可见。
add(slab('room_floor', 0, 372, W, H - 372, '#3A2A1C', 'LV_OPA_55', 0, {
  bg_grad_color: '#241A10', bg_grad_dir: 'LV_GRAD_DIR_VER', bg_grad_stop: 255
}));
for (let i = 0; i < 9; i++) {
  const y = 372 + i * 26;
  add(N('lv_obj', 'floor_seam' + i, {
    x: 0, y: y, w: W, h: 1,
    bg_color: '#120C07', bg_opa: 'LV_OPA_45',
    radius: 0, border_width: 0, pad_all: 0
  }));
}

// 窗光：右上角一大一小两块亮面，斜着切进画面。
// 两块是故意的 —— 单块只是一个亮矩形，两块叠起来才有"窗户+反光"的层次。
add(slab('room_window', 604, 26, 300, 196, '#8FE6C8', 'LV_OPA_COVER', 10, {
  bg_grad_color: '#8FE6C8', bg_grad_dir: 'LV_GRAD_DIR_VER',
  bg_main_opa: 'LV_OPA_26', bg_grad_opa: 'LV_OPA_10'
}));
add(slab('room_window2', 660, 150, 210, 130, '#BFF3E0', 'LV_OPA_COVER', 8, {
  bg_grad_color: '#BFF3E0', bg_grad_dir: 'LV_GRAD_DIR_HOR',
  bg_main_opa: 'LV_OPA_18', bg_grad_opa: 'LV_OPA_TRANSP'
}));

// 家具：三个色块，压在地板线上。颜色都往背景里靠，只在被玻璃盖住时才"哎这里有东西"
add(slab('room_sofa', 26, 286, 236, 104, '#4A5C54', 'LV_OPA_60', 14));
add(slab('room_sofa_back', 40, 262, 208, 44, '#556A61', 'LV_OPA_50', 12));
add(slab('room_table', 288, 330, 132, 56, '#6B533A', 'LV_OPA_55', 10));
add(slab('room_plant', 872, 250, 56, 130, '#2F5C3A', 'LV_OPA_60', 10));

// ================================================================ 顶栏

add(label('hdr_title', 28, 14, '你好，Weston', {
  text_font: 'cjk20', text_color: C.text
}));

add(label('hdr_sub', 28, 48, '今天 24° · 空气优 · 6 个设备在线', {
  text_font: 'cjk14', text_color: C.sub
}));

// 搜索框
const search = add(N('lv_obj', 'search_box', {
  x: 360, y: 22, w: 300, h: 36,
  bg_color: '#0A0F14', bg_opa: 'LV_OPA_35',
  radius: 18, border_width: 1, border_color: '#FFFFFF', border_opa: 'LV_OPA_16',
  blur_radius: 18, blur_backdrop: true, pad_all: 0
}));
// 放大镜：一个空心圆 + 一条斜线，14px 下足够辨认
search.children.push(N('lv_obj', 'search_ring', {
  x: 15, y: 11, w: 12, h: 12,
  bg_opa: 'LV_OPA_TRANSP', radius: 6,
  border_width: 2, border_color: C.sub, pad_all: 0
}));
search.children.push(N('lv_line', 'search_handle', {
  x: 25, y: 22, w: 8, h: 8,
  points: '0,0 5,5', line_width: 2, line_color: C.sub, line_rounded: true
}));
search.children.push(label('search_text', 38, 9, '搜索设备或场景', {
  text_color: C.dim, text_font: 'cjk14'
}));

// 顶栏右侧：通知 / 设置 / 头像
const bell = add(N('lv_obj', 'hdr_bell', {
  x: 786, y: 24, w: 34, h: 34,
  bg_color: '#0A0F14', bg_opa: 'LV_OPA_35',
  radius: 17, border_width: 1, border_color: '#FFFFFF', border_opa: 'LV_OPA_16',
  blur_radius: 18, blur_backdrop: true, pad_all: 0
}));
bell.children.push(N('lv_obj', 'bell_body', {
  x: 11, y: 10, w: 12, h: 12,
  bg_opa: 'LV_OPA_TRANSP', radius: 6,
  border_width: 2, border_color: C.sub, pad_all: 0
}));
bell.children.push(led('bell_dot', 22, 8, C.green));

const gear = add(N('lv_obj', 'hdr_gear', {
  x: 826, y: 24, w: 34, h: 34,
  bg_color: '#0A0F14', bg_opa: 'LV_OPA_35',
  radius: 17, border_width: 1, border_color: '#FFFFFF', border_opa: 'LV_OPA_16',
  blur_radius: 18, blur_backdrop: true, pad_all: 0
}));
gear.children.push(N('lv_obj', 'gear_ring', {
  x: 9, y: 9, w: 16, h: 16,
  bg_opa: 'LV_OPA_TRANSP', radius: 8,
  border_width: 2, border_color: C.sub, pad_all: 0
}));
gear.children.push(dot('gear_core', 15, 15, 4, 4, C.sub));

add(btn('hdr_avatar', 866, 24, 34, 34, 'W', {
  bg_color: '#E0A87C', border_color: '#E0A87C',
  text_color: '#3A2418', text_font: '20'
}));

// ================================================================ 标签栏

const TABS = [
  ['tab_home', '我的家', 84, C.blue, '#FFFFFF', 0],
  ['tab_living', '客厅', 72, C.card, C.sub, 1],
  ['tab_bath', '浴室', 72, C.card, C.sub, 1],
  ['tab_study', '书房', 72, C.card, C.sub, 1],
  ['tab_kids', '儿童房', 84, C.card, C.sub, 1]
];
let tx = 28;
TABS.forEach(function (t) {
  add(btn(t[0], tx, 84, t[2], 32, t[1], {
    bg_color: t[3], border_color: t[3], text_color: t[4], text_font: 'cjk14',
    shadow_width: 0
  }));
  tx += t[2] + 8;
});
add(btn('tab_new', tx, 84, 80, 32, '+ 新建', {
  bg_color: C.well, border_color: C.blue, text_color: C.blueText
}));

// 右上角在线状态
const onChip = add(N('lv_obj', 'online_chip', {
  x: W - M - 128, y: 88, w: 128, h: 24,
  bg_color: C.well, bg_opa: 'LV_OPA_COVER',
  radius: 12, border_width: 1, border_color: C.chipLine, pad_all: 0
}));
onChip.children.push(led('online_dot', 12, 9, C.green));
onChip.children.push(label('online_text', 26, 3, '6 个设备在线', {
  text_color: C.sub, text_font: 'cjk14'
}));

// ================================================================ 第一行

// ---- 升级卡（唯一带渐变的卡：让它在整屏里最先被看到）
const pro = add(card('card_pro', CA.x, R1, CA.w, H1, {
  bg_color: '#2F7DF6', bg_opa: 'LV_OPA_30',
  bg_grad_color: '#1C3A63', bg_grad_dir: 'LV_GRAD_DIR_VER', bg_grad_stop: 255,
  border_color: '#8FB6FF', border_opa: 'LV_OPA_30'
}));
pro.children.push(label('pro_title', 20, 16, '升级到 Pro', {
  text_font: 'cjk16', text_color: '#FFFFFF'
}));
pro.children.push(label('pro_sub', 20, 42, '解锁 12 个高级自动化场景', {
  text_font: 'cjk14', text_color: '#A9C2E8'
}));
pro.children.push(btn('pro_btn', 20, 70, 96, 30, '立即升级', {
  bg_color: C.blue, border_color: C.blue, text_color: '#FFFFFF'
}));
// 右侧 PRO 徽章：空心环 + 文字。比一个实心色块有意义 —— 实心圆读起来像个按钮
pro.children.push(N('lv_obj', 'pro_ring', {
  x: 238, y: 24, w: 54, h: 54,
  bg_opa: 'LV_OPA_TRANSP', radius: 27,
  border_width: 2, border_color: '#3F6DA8', pad_all: 0
}));
pro.children.push(label('pro_badge', 251, 42, 'PRO', {
  text_color: '#9CC2F0', text_font: '14'
}));

// ---- 正在播放
const play = add(card('card_play', CB.x, R1, CB.w, H1));
// 封面：一块暖色渐变当作专辑图，比纯色更像"图"
play.children.push(N('lv_obj', 'play_cover', {
  x: 18, y: 18, w: 74, h: 74,
  bg_color: '#4A3A2A', bg_grad_color: '#1D1913', bg_grad_dir: 'LV_GRAD_DIR_VER',
  bg_grad_stop: 255,
  radius: 14, border_width: 0, pad_all: 0
}));
play.children.push(label('play_kicker', 106, 16, '正在播放', {
  text_color: C.sub, text_font: 'cjk14'
}));
play.children.push(label('play_song', 106, 36, 'Be Honest', {
  text_color: C.text, text_font: '20'
}));
play.children.push(label('play_artist', 106, 64, 'Jorja Smith', {
  text_color: C.sub, text_font: 'cjk14'
}));
// 播放键：圆底 + 两根竖条（暂停），用兄弟节点而不是子节点 ——
// lv_button 在设计器里是叶子，挂子对象在导出时会丢。
play.children.push(dot('play_btn', 262, 36, 36, 36, C.blue));
play.children.push(dot('play_bar_l', 273, 45, 4, 18, '#FFFFFF', 2));
play.children.push(dot('play_bar_r', 281, 45, 4, 18, '#FFFFFF', 2));
/*
 * 这里原本是一根 3px 的进度条。在真机上它读起来不是"进度"，是"一根多余的线"：
 * 轨道色和卡片底几乎同色，只剩一小截蓝色横在那里。改成时间文字 —— 
 * 信息量一样，但不会被误读成一个没画完的边框。
 */
play.children.push(label('play_time', 106, 84, '1:24 / 3:58', {
  text_color: C.dim, text_font: 'cjk14'
}));

// ---- 走廊摄像头
const cam = add(card('card_cam', CC.x, R1, CC.w, H1, {
  bg_color: '#2A3B37', bg_grad_color: '#101A18', bg_grad_dir: 'LV_GRAD_DIR_VER',
  bg_grad_stop: 255, border_color: '#354744'
}));
cam.children.push(label('cam_title', 16, 12, '走廊', {
  text_font: 'cjk16', text_color: '#FFFFFF'
}));
cam.children.push(led('cam_dot', 17, 46, C.green));
cam.children.push(label('cam_state', 30, 40, '在线', {
  text_color: '#9FE3C0', text_font: 'cjk14'
}));
// 底部三个控制圆钮（截图 / 回放 / 全屏 的占位）
cam.children.push(dot('cam_btn_1', 16, 72, 26, 26, '#33564E'));
cam.children.push(dot('cam_btn_2', 48, 72, 26, 26, '#33564E'));
cam.children.push(dot('cam_btn_3', 80, 72, 26, 26, '#33564E'));
cam.children.push(label('cam_res', 200, 76, '1080P', {
  text_color: '#7C8D89', text_font: 'cjk14'
}));

// ================================================================ 第二行

// ---- 室内温度
const temp = add(card('card_temp', CA.x, R2, CA.w, H2));
temp.children.push(label('temp_title', 20, 16, '室内温度', {
  text_font: 'cjk16', text_color: C.text
}));
temp.children.push(sw('temp_switch', 254, 14, 44, 24, true));
temp.children.push(arc('temp_arc', 20, 44, 148, '#33443F', C.blue, 62));
temp.children.push(label('temp_value', 74, 100, '25°', {
  text_font: '20', text_color: '#FFFFFF'
}));
temp.children.push(label('temp_hint', 78, 128, '舒适', {
  text_font: 'cjk14', text_color: C.sub
}));
// 右列控制
temp.children.push(label('temp_mode_k', 186, 54, '模式', {
  text_font: 'cjk14', text_color: C.dim
}));
temp.children.push(label('temp_mode_v', 186, 74, '制冷 · 自动', {
  text_font: 'cjk16', text_color: C.text
}));
temp.children.push(N('lv_slider', 'temp_slider', {
  x: 186, y: 110, w: 110, h: 8,
  track_color: '#2A3835', ind_color: C.blue, knob_color: '#FFFFFF',
  radius: 4, min: 16, max: 30, value: 25
}));
temp.children.push(label('temp_lo', 186, 128, '16°', {
  text_font: 'cjk14', text_color: C.dim
}));
temp.children.push(label('temp_hi', 280, 128, '30°', {
  text_font: 'cjk14', text_color: C.dim
}));
temp.children.push(btn('temp_minus', 186, 152, 34, 30, '-', {
  bg_color: C.chip, border_color: C.chipLine, text_color: C.text, text_font: '20'
}));
temp.children.push(btn('temp_plus', 226, 152, 34, 30, '+', {
  bg_color: C.chip, border_color: C.chipLine, text_color: C.text, text_font: '20'
}));

// ---- 卧室灯
const light = add(card('card_light', CB.x, R2, CB.w, H2));
light.children.push(label('light_title', 20, 16, '卧室灯', {
  text_font: 'cjk16', text_color: C.text
}));
light.children.push(sw('light_switch', 254, 14, 44, 24, true));
light.children.push(arc('light_arc', 20, 44, 148, '#33443F', C.amber, 72));
light.children.push(label('light_value', 66, 100, '72%', {
  text_font: '20', text_color: '#FFFFFF'
}));
light.children.push(label('light_hint', 78, 128, '亮度', {
  text_font: 'cjk14', text_color: C.sub
}));
light.children.push(label('light_ct_k', 186, 54, '色温', {
  text_font: 'cjk14', text_color: C.dim
}));
light.children.push(dot('ct_warm', 186, 76, 26, 26, C.warm));
light.children.push(dot('ct_mid', 220, 76, 26, 26, '#FFC98A'));
light.children.push(dot('ct_cool', 254, 76, 26, 26, C.cool));
light.children.push(N('lv_slider', 'light_slider', {
  x: 186, y: 118, w: 110, h: 8,
  track_color: '#2A3835', ind_color: C.amber, knob_color: '#FFFFFF',
  radius: 4, min: 0, max: 100, value: 72
}));
light.children.push(label('light_lo', 186, 136, '暖', {
  text_font: 'cjk14', text_color: C.dim
}));
light.children.push(label('light_hi', 290, 136, '冷', {
  text_font: 'cjk14', text_color: C.dim
}));
light.children.push(btn('light_scene', 186, 158, 96, 28, '睡眠模式', {
  bg_color: C.chip, border_color: C.chipLine, text_color: C.sub
}));

// ---- 右列四个小设备卡
const MINI_W = (CC.w - 10) / 2;   // 125
const MINI_H = (H2 - 10) / 2;     // 95

const DEVICES = [
  { name: 'mini_ac', title: '空调', sub: '24°C', on: true, tint: '#22354F', ico: '#6FA8FF' },
  { name: 'mini_tv', title: '电视', sub: '已关闭', on: false, tint: '#2B2B33', ico: '#B9A7FF' },
  { name: 'mini_bulb', title: '智能灯', sub: '暖光 60%', on: true, tint: '#3A2F1A', ico: C.amber },
  { name: 'mini_vac', title: '扫地机', sub: '充电中', on: false, tint: '#1F3330', ico: C.green }
];

DEVICES.forEach(function (d, i) {
  const x = CC.x + (i % 2) * (MINI_W + 10);
  const y = R2 + Math.floor(i / 2) * (MINI_H + 10);
  const m = add(card(d.name, x, y, MINI_W, MINI_H, { radius: 16 }));
  m.children.push(N('lv_obj', d.name + '_chip', {
    x: 12, y: 12, w: 30, h: 30,
    bg_color: d.tint, bg_opa: 'LV_OPA_COVER',
    radius: 10, border_width: 0, pad_all: 0
  }));
  m.children.push(dot(d.name + '_ico', 21, 21, 12, 12, d.ico));
  m.children.push(sw(d.name + '_sw', 73, 13, 40, 22, d.on));
  m.children.push(label(d.name + '_title', 12, 50, d.title, {
    text_font: 'cjk14', text_color: C.text
  }));
  m.children.push(label(d.name + '_sub', 12, 70, d.sub, {
    text_font: 'cjk14', text_color: C.dim
  }));
});

// ================================================================ 第三行

// ---- 用电量
const energy = add(card('card_energy', CA.x, R3, CA.w, H3));
energy.children.push(label('energy_title', 20, 14, '用电量 (kWh)', {
  text_font: 'cjk14', text_color: C.sub
}));
energy.children.push(label('energy_value', 20, 34, '38.2', {
  text_font: '20', text_color: C.text
}));
energy.children.push(btn('energy_range', 244, 14, 52, 24, '本周', {
  bg_color: C.chip, border_color: C.chipLine, text_color: C.sub, text_font: 'cjk14'
}));
energy.children.push(N('lv_chart', 'energy_chart', {
  x: 20, y: 56, w: 276, h: 42,
  chart_type: 'LV_CHART_TYPE_LINE', series_count: 1,
  series_color: C.blue, data: '12,26,18,34,22,48,38',
  min: 0, max: 60, div_h: 3, div_v: 6,
  bg_opa: 'LV_OPA_TRANSP', border_width: 0, pad_all: 0
}));

// ---- Home Pad
const pad = add(card('card_pad', CB.x, R3, CB.w, H3));
pad.children.push(label('pad_title', 20, 14, 'Home Pad Mini', {
  text_font: 'cjk16', text_color: C.text
}));
pad.children.push(label('pad_sub', 20, 40, '上次使用 6:30', {
  text_font: 'cjk14', text_color: C.sub
}));
pad.children.push(led('pad_dot', 21, 68, C.green));
pad.children.push(label('pad_state', 34, 62, '已连接', {
  text_font: 'cjk14', text_color: '#9FE3C0'
}));
pad.children.push(btn('pad_open', 20, 82, 76, 24, '打开', {
  bg_color: C.blue, border_color: C.blue, text_color: '#FFFFFF', text_font: 'cjk14'
}));
// 白色圆盘：设备本体
pad.children.push(N('lv_obj', 'pad_disc', {
  x: 218, y: 20, w: 74, h: 74,
  bg_color: '#E8EDEB', bg_grad_color: '#A9B4B0', bg_grad_dir: 'LV_GRAD_DIR_VER',
  bg_grad_stop: 255,
  radius: 37, border_width: 0, pad_all: 0
}));
pad.children.push(N('lv_obj', 'pad_screen', {
  x: 227, y: 29, w: 56, h: 56,
  bg_color: '#F5F8F7', bg_opa: 'LV_OPA_COVER',
  radius: 28, border_width: 0, pad_all: 0
}));
pad.children.push(led('pad_led', 255, 88, C.green));

// ---- 天气
const weather = add(card('card_weather', CC.x, R3, CC.w, H3));
weather.children.push(label('weather_now', 18, 14, '24°', {
  text_font: '20', text_color: '#FFFFFF'
}));
weather.children.push(label('weather_low', 62, 18, '/ 17°', {
  text_font: 'cjk14', text_color: C.sub
}));
weather.children.push(label('weather_desc', 18, 42, '今天 · 多云转晴', {
  text_font: 'cjk14', text_color: C.sub
}));

const WEEK = ['一', '二', '三', '四', '五', '六', '日'];
const TEMPS = ['17°', '18°', '19°', '20°', '21°', '22°', '23°'];
WEEK.forEach(function (w, i) {
  const x = 18 + i * 32;
  weather.children.push(label('week_' + i, x + 8, 66, w, {
    text_font: 'cjk14', text_color: C.dim
  }));
  weather.children.push(label('week_t' + i, x + 3, 86, TEMPS[i], {
    text_font: 'cjk14', text_color: i === 2 ? '#FFFFFF' : C.sub
  }));
});

// ================================================================ 输出

const doc = {
  format: 'lvgl-webdesigner',
  version: 3,
  activeScreenId: null,
  screens: [{ id: 'scr_home_0', name: 'scr_home', w: W, h: H, root: root }],
  styles: {},
  assets: {}
};
doc.activeScreenId = doc.screens[0].id;

const ROOTDIR = path.resolve(__dirname, '..');
const outDir = path.join(ROOTDIR, 'demos');
fs.mkdirSync(outDir, { recursive: true });

const json = JSON.stringify(doc, null, 2);
fs.writeFileSync(path.join(outDir, 'smart-home.json'), json);
fs.writeFileSync(path.join(outDir, 'smart-home.js'),
  '/* 由 tools/make-dashboard.js 生成，勿手改。file:// 下用 <script> 引入，绕开 fetch 的跨域限制。 */\n' +
  'window.LV_DEMOS = window.LV_DEMOS || {};\n' +
  'window.LV_DEMOS["smart-home"] = ' + json + ';\n');

let count = 0;
(function walk(n) { count += 1; (n.children || []).forEach(walk); })(root);
console.log('对象 ' + count + ' 个，' + W + '×' + H);
console.log('-> demos/smart-home.json / demos/smart-home.js');

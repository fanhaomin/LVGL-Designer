/**
 * sim/scale.js —— 把整份文档按整数倍放大，用来"按 N 倍分辨率真渲染"
 *
 * 为什么需要它：模拟器画的是 960×600 个像素。1:1 显示时这是"真机原尺寸"，
 * 一个字 16px 就只有 16 行采样点，在桌面窗口里看必然带颗粒感；把它当位图
 * 放大 2 倍，颗粒也被一起放大 —— 那正是"锯齿"的来源。
 *
 * 真正的办法是让 LVGL **照着 2 倍的坐标系重新画一遍**：坐标、尺寸、圆角、
 * 线宽、字号全部 ×2，屏幕也变成 1920×1200。字形是 32px 重新光栅化的，
 * 不是 16px 放大的；圆角是 24px 的弧，不是 12px 的弧拉大。
 *
 * 所以这里做的不是"缩放显示"，是"缩放进素材"：只在 sim 端用，
 * 导出给板子的 C 代码永远是设计原始尺寸。
 *
 * 判据为什么是白名单而不是"所有 int 都乘"：属性里混着大量无量纲量 ——
 * opacity(0-255)、transform_scale(256=1.0)、角度(0.1°)、模式枚举、计数。
 * 乘错了不会崩，只会让某个控件"看着有点不对"，很难回头查。
 */
'use strict';

/* 长度型属性：单位都是 px，放大时跟屏幕一起乘 */
const PX_EXACT = new Set([
  'x', 'y', 'w', 'h', 'width', 'height', 'length', 'radius', 'size',
  'min_width', 'max_width', 'min_height', 'max_height',
  'border_width', 'outline_width', 'arc_width', 'line_width',
  'blur_radius', 'clip_corner', 'knob_radius',
  'shadow_width', 'shadow_offset_x', 'shadow_offset_y', 'shadow_spread',
  'text_letter_space', 'text_line_space',
  'translate_x', 'translate_y', 'translate_radial',
  'transform_width', 'transform_height', 'transform_pivot_x', 'transform_pivot_y',
  'pad_all', 'pad_x', 'pad_y', 'pad_top', 'pad_bottom', 'pad_left', 'pad_right',
  'pad_row', 'pad_column', 'pad_radial',
  'margin_all', 'margin_h', 'margin_v',
  'margin_top', 'margin_bottom', 'margin_left', 'margin_right'
]);

/** 明确不是长度的，先挡掉，免得被下面的后缀规则误伤 */
const NOT_PX = /_opa$|^opa$|_scale_[xy]$|_rotation$|_skew_[xy]$|_angle$|_duration$|_time$|_count$|_stop$|^div_[hv]$/;

function isPx(key) {
  if (NOT_PX.test(key)) return false;
  if (PX_EXACT.has(key)) return true;
  /* 兜底：控件专属的尺寸类属性（track_width / knob_radius / ...）按后缀认 */
  return /_(width|height|radius|space)$/.test(key);
}

function mul(v, k) {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return v;
  return Math.round(n * k);
}

/*
 * 字体：字号本身就是"像素高度"，必须跟着放大。
 * 统一落到 cjkNN —— 这些字体是用 --range 0x20-0x7F 生成的，ASCII 也在里面，
 * 所以英文/数字用同一份字体不会缺字，也就不必再去生成 montserrat 的每个字号。
 */
function scaleFont(v, k) {
  const m = /^cjk(\d+)$/.exec(String(v));
  if (m) return 'cjk' + Math.round(Number(m[1]) * k);
  const n = Number(v);
  if (String(v).trim() !== '' && Number.isFinite(n)) return 'cjk' + Math.round(n * k);
  return v;                       /* 认不出的格式原样留着，交给生成器报错 */
}

function walk(node, k, seen) {
  if (!node || typeof node !== 'object' || seen.has(node)) return;
  seen.add(node);

  for (const key of Object.keys(node)) {
    const v = node[key];
    if (key === 'children' || key === 'id' || key === 'type' || key === 'name') continue;
    if (v && typeof v === 'object') continue;      /* 样式表、事件表另走 */

    if (key === 'text_font' || key === 'font') {
      node[key] = scaleFont(v, k);
    } else if (isPx(key)) {
      node[key] = mul(v, k);
    }
  }
  (node.children || []).forEach((c) => walk(c, k, seen));
}

/**
 * 返回放大后的文档副本（不改原文档：它还要用于导出和撤销）。
 * @param {object} doc
 * @param {number} k 整数倍，1 表示原样
 */
function scaleDoc(doc, k) {
  if (!k || k === 1) return doc;
  const out = JSON.parse(JSON.stringify(doc));
  const seen = new Set();

  out.screens.forEach((s) => {
    s.w = Math.round(s.w * k);
    s.h = Math.round(s.h * k);
    walk(s.root, k, seen);
  });

  /* 共享样式表里的尺寸同样要放大，否则"用样式的卡片"和"手写属性的卡片"会一半大一半小 */
  const styles = out.styles || out.sharedStyles;
  if (styles && typeof styles === 'object') {
    Object.keys(styles).forEach((id) => {
      const st = styles[id];
      if (!st || typeof st !== 'object') return;
      const props = st.props || st;
      Object.keys(props).forEach((key) => {
        if (key === 'text_font' || key === 'font') props[key] = scaleFont(props[key], k);
        else if (isPx(key)) props[key] = mul(props[key], k);
      });
    });
  }

  return out;
}

module.exports = { scaleDoc, isPx, scaleFont };

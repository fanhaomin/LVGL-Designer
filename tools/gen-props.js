/**
 * tools/gen-props.js —— 生成属性数据库
 *
 * 输入：tools/lvgl-style-props.txt
 *   这份文件是从 LVGL 9.5 的 src/misc/lv_style_gen.h 提取的
 *   `lv_style_set_<name>(lv_style_t * style, <type> value)` 全量清单，
 *   并把 src/core/lv_obj_style_gen.h 交叉比对过一遍（两份必须一致）。
 *
 * 输出：js/props.gen.js
 *
 * 为什么要走这一步，而不是手写一张表：
 *   LVGL 的 lv_style_set_xxx 和 lv_obj_set_style_xxx 命名完全一致，
 *   所以「属性名 + 类型」这两个字段一旦是真实的，就能同时驱动
 *   ①属性面板渲染 ②画布应用 ③C 代码发射 三条链路，且不可能对不上。
 *
 * 将来把 txt 换成直接解析头文件，这个脚本一行都不用改。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const RAW = path.join(__dirname, 'lvgl-style-props.txt');
const OUT = path.join(ROOT, 'js', 'props.gen.js');

// ---------------------------------------------------------------- 分类

/**
 * 面板的 12 个分组。前 9 个对应官方 Style Properties 的语义分区，
 * 后 3 个是为了让「哪些属性属于图片 / 属于控件自己」看得清楚。
 */
const GROUPS = [
  ['base', '基础属性'],
  ['layout', '布局属性'],
  ['bg', '背景属性'],
  ['border', '边框属性'],
  ['shadow', '阴影属性'],
  ['transform', '变换属性'],
  ['text', '字体属性'],
  ['blur', '模糊特效'],
  ['anim', '动画属性'],
  ['shape', '图形属性'],
  ['advanced', '高级属性'],
  ['widget', '控件专属']
];

/** 显式覆盖，优先级高于前缀规则 */
const GROUP_OF = {
  width: 'base', height: 'base',
  min_width: 'base', max_width: 'base',
  min_height: 'base', max_height: 'base',
  length: 'base',

  x: 'layout', y: 'layout', align: 'layout',
  layout: 'layout', radial_offset: 'layout', rotary_sensitivity: 'layout',

  radius: 'advanced', clip_corner: 'advanced',
  opa: 'advanced', opa_layered: 'advanced',
  color_filter_dsc: 'advanced', color_filter_opa: 'advanced',
  recolor: 'advanced', recolor_opa: 'advanced',
  blend_mode: 'advanced', base_dir: 'advanced', bitmap_mask_src: 'advanced',

  anim: 'anim', anim_duration: 'anim', transition: 'anim'
};

function groupOf(name) {
  if (GROUP_OF[name]) return GROUP_OF[name];
  if (/^(bg)_/.test(name)) return 'bg';
  if (/^(border|outline)_/.test(name)) return 'border';
  if (/^(shadow|drop_shadow)_/.test(name)) return 'shadow';
  if (/^transform_/.test(name)) return 'transform';
  if (/^text_/.test(name)) return 'text';
  if (/^blur_/.test(name)) return 'blur';
  if (/^(image|line|arc)_/.test(name)) return 'shape';
  if (/^(flex|grid|pad|margin|translate)_/.test(name)) return 'layout';
  return 'advanced';
}

// ---------------------------------------------------------------- 类型

function kindOf(c) {
  if (c === 'lv_color_t') return 'color';
  if (c === 'lv_opa_t') return 'opa';
  if (c === 'bool') return 'bool';
  if (c === 'const lv_font_t *') return 'font';
  if (/^lv_\w+_t$/.test(c)) return 'enum';
  if (/\*$/.test(c)) return 'ptr';
  if (/^(u?int(8|16|32)_t)$/.test(c)) return 'int';
  return 'raw';
}

// ---------------------------------------------------------------- 中文标签

const LABEL = {
  width: '宽度', min_width: '最小宽度', max_width: '最大宽度',
  height: '高度', min_height: '最小高度', max_height: '最大高度',
  length: '长度',
  x: 'X 偏移', y: 'Y 偏移', align: '对齐方式',
  transform_width: '变换宽度', transform_height: '变换高度',
  translate_x: '平移 X', translate_y: '平移 Y', translate_radial: '径向平移',
  transform_scale_x: '缩放 X', transform_scale_y: '缩放 Y',
  transform_rotation: '旋转角度',
  transform_pivot_x: '轴心 X', transform_pivot_y: '轴心 Y',
  transform_skew_x: '倾斜 X', transform_skew_y: '倾斜 Y',

  pad_top: '上内边距', pad_bottom: '下内边距', pad_left: '左内边距', pad_right: '右内边距',
  pad_row: '行间距', pad_column: '列间距', pad_radial: '径向内边距',
  margin_top: '上外边距', margin_bottom: '下外边距', margin_left: '左外边距', margin_right: '右外边距',

  bg_color: '背景色', bg_opa: '背景不透明度',
  bg_grad_color: '渐变终点色', bg_grad_dir: '渐变方向',
  bg_main_stop: '渐变起点', bg_grad_stop: '渐变终点',
  bg_main_opa: '起点不透明度', bg_grad_opa: '终点不透明度',
  bg_grad: '渐变描述符',
  bg_image_src: '背景图', bg_image_opa: '背景图不透明度',
  bg_image_recolor: '背景图着色', bg_image_recolor_opa: '背景图着色强度',
  bg_image_tiled: '背景图平铺',

  border_color: '边框色', border_opa: '边框不透明度', border_width: '边框宽度',
  border_side: '边框边', border_post: '边框绘制于前景',
  outline_width: '轮廓宽度', outline_color: '轮廓色',
  outline_opa: '轮廓不透明度', outline_pad: '轮毂间距',

  shadow_width: '阴影宽度', shadow_offset_x: '阴影偏移 X', shadow_offset_y: '阴影偏移 Y',
  shadow_spread: '阴影扩散', shadow_color: '阴影色', shadow_opa: '阴影不透明度',

  image_opa: '图片不透明度', image_recolor: '图片着色',
  image_recolor_opa: '图片着色强度', image_colorkey: '抠图色键',

  line_width: '线宽', line_dash_width: '虚线宽', line_dash_gap: '虚线间隔',
  line_rounded: '线端圆角', line_color: '线色', line_opa: '线不透明度',

  arc_width: '弧宽', arc_rounded: '弧端圆角', arc_color: '弧色',
  arc_opa: '弧不透明度', arc_image_src: '弧图片',

  text_color: '文字色', text_opa: '文字不透明度', text_font: '字体',
  text_letter_space: '字间距', text_line_space: '行间距',
  text_decor: '文字装饰', text_align: '文字对齐',
  text_outline_stroke_color: '描边色',
  text_outline_stroke_width: '描边宽度',
  text_outline_stroke_opa: '描边不透明度',

  blur_radius: '模糊半径', blur_backdrop: '背景模糊', blur_quality: '模糊质量',
  drop_shadow_radius: '投影模糊半径',
  drop_shadow_offset_x: '投影偏移 X', drop_shadow_offset_y: '投影偏移 Y',
  drop_shadow_color: '投影色', drop_shadow_opa: '投影不透明度',
  drop_shadow_quality: '投影质量',

  radius: '圆角', radial_offset: '径向偏移', clip_corner: '裁剪圆角',
  opa: '整体不透明度', opa_layered: '分层不透明度',
  color_filter_dsc: '颜色滤镜', color_filter_opa: '滤镜强度',
  recolor: '着色', recolor_opa: '着色强度',
  anim: '过渡动画', anim_duration: '动画时长', transition: '状态过渡描述符',
  blend_mode: '混合模式', layout: '布局类型', base_dir: '书写方向',
  bitmap_mask_src: '位图蒙版', rotary_sensitivity: '旋钮灵敏度',

  flex_flow: '排列方向', flex_main_place: '主轴对齐',
  flex_cross_place: '交叉轴对齐', flex_track_place: '轨道对齐', flex_grow: '弹性系数',
  grid_column_dsc_array: '列描述数组', grid_column_align: '列对齐',
  grid_row_dsc_array: '行描述数组', grid_row_align: '行对齐',
  grid_cell_column_pos: '所在列', grid_cell_x_align: '格内水平对齐',
  grid_cell_column_span: '跨列数', grid_cell_row_pos: '所在行',
  grid_cell_y_align: '格内垂直对齐', grid_cell_row_span: '跨行数'
};

// ---------------------------------------------------------------- 枚举值

/**
 * 只收录把握得住的值。标注 uncertain 的会在面板上允许自由输入，
 * 避免「下拉框把人锁死在一个编造出来的集合里」。
 */
const ENUMS = {
  align: ['LV_ALIGN_DEFAULT', 'LV_ALIGN_TOP_LEFT', 'LV_ALIGN_TOP_MID', 'LV_ALIGN_TOP_RIGHT',
    'LV_ALIGN_BOTTOM_LEFT', 'LV_ALIGN_BOTTOM_MID', 'LV_ALIGN_BOTTOM_RIGHT',
    'LV_ALIGN_LEFT_MID', 'LV_ALIGN_RIGHT_MID', 'LV_ALIGN_CENTER'],
  bg_grad_dir: ['LV_GRAD_DIR_NONE', 'LV_GRAD_DIR_VER', 'LV_GRAD_DIR_HOR'],
  border_side: ['LV_BORDER_SIDE_NONE', 'LV_BORDER_SIDE_BOTTOM', 'LV_BORDER_SIDE_TOP',
    'LV_BORDER_SIDE_LEFT', 'LV_BORDER_SIDE_RIGHT', 'LV_BORDER_SIDE_FULL'],
  text_decor: ['LV_TEXT_DECOR_NONE', 'LV_TEXT_DECOR_UNDERLINE', 'LV_TEXT_DECOR_STRIKETHROUGH'],
  text_align: ['LV_TEXT_ALIGN_AUTO', 'LV_TEXT_ALIGN_LEFT', 'LV_TEXT_ALIGN_CENTER', 'LV_TEXT_ALIGN_RIGHT'],
  blend_mode: ['LV_BLEND_MODE_NORMAL', 'LV_BLEND_MODE_ADDITIVE', 'LV_BLEND_MODE_SUBTRACTIVE',
    'LV_BLEND_MODE_MULTIPLY', 'LV_BLEND_MODE_DIFFERENCE'],
  base_dir: ['LV_BASE_DIR_LTR', 'LV_BASE_DIR_RTL', 'LV_BASE_DIR_AUTO'],
  flex_flow: ['LV_FLEX_FLOW_ROW', 'LV_FLEX_FLOW_COLUMN', 'LV_FLEX_FLOW_ROW_WRAP',
    'LV_FLEX_FLOW_COLUMN_WRAP', 'LV_FLEX_FLOW_ROW_REVERSE', 'LV_FLEX_FLOW_COLUMN_REVERSE'],
  flex_align: ['LV_FLEX_ALIGN_START', 'LV_FLEX_ALIGN_END', 'LV_FLEX_ALIGN_CENTER',
    'LV_FLEX_ALIGN_SPACE_EVENLY', 'LV_FLEX_ALIGN_SPACE_AROUND', 'LV_FLEX_ALIGN_SPACE_BETWEEN'],
  grid_align: ['LV_GRID_ALIGN_START', 'LV_GRID_ALIGN_END', 'LV_GRID_ALIGN_CENTER',
    'LV_GRID_ALIGN_STRETCH', 'LV_GRID_ALIGN_SPACE_EVENLY', 'LV_GRID_ALIGN_SPACE_AROUND',
    'LV_GRID_ALIGN_SPACE_BETWEEN'],
  blur_quality: ['LV_BLUR_QUALITY_AUTO', 'LV_BLUR_QUALITY_SPEED', 'LV_BLUR_QUALITY_PRECISION']
};

function enumsOf(name) {
  if (ENUMS[name]) return ENUMS[name];
  if (/^flex_(main|cross|track)_place$/.test(name)) return ENUMS.flex_align;
  if (/^grid_(column|row)_align$/.test(name)) return ENUMS.grid_align;
  if (/^grid_cell_[xy]_align$/.test(name)) return ENUMS.grid_align;
  if (name === 'layout') return null;
  return null;
}

/** 需要资源库 / 结构体、不能当普通值直接编辑的属性 */
const NEEDS_RESOURCE = {
  bg_grad: '渐变描述符需 lv_grad_dsc_t 结构，应该走「渐变编辑器」而不是一个输入框',
  bg_image_src: '需要图片资源，从资源库选',
  image_colorkey: '需要 lv_image_colorkey_t 结构',
  arc_image_src: '需要图片资源，从资源库选',
  color_filter_dsc: '需要 lv_color_filter_dsc_t 结构',
  anim: '需要动画描述，见「动画属性」的完整设计',
  transition: '需要 lv_style_transition_dsc_t 结构',
  bitmap_mask_src: '需要位图蒙版资源',
  grid_column_dsc_array: '需要列宽数组，应该走「栅格编辑器」',
  grid_row_dsc_array: '需要行高数组，应该走「栅格编辑器」'
};

// ---------------------------------------------------------------- 生成

const lines = fs.readFileSync(RAW, 'utf8')
  .split('\n')
  .map((l) => l.trim())
  .filter((l) => l && !l.startsWith('#'));

/**
 * 便捷函数：不在 lv_style_gen.h 里（它们是 lv_style.h 手写的便捷封装），
 * 但 LVGL 9.5 真实存在。单独标注，不混进 128 条里充数。
 */
const EXTRA = [
  { name: 'pad_all', ctype: 'int32_t', group: 'layout', label: '内边距（四向）' },
  { name: 'pad_hor', ctype: 'int32_t', group: 'layout', label: '内边距（左右）' },
  { name: 'pad_ver', ctype: 'int32_t', group: 'layout', label: '内边距（上下）' },
  { name: 'margin_all', ctype: 'int32_t', group: 'layout', label: '外边距（四向）' }
];

const props = lines.map((line) => {
  const [name, ctype] = line.split('|');
  const kind = kindOf(ctype);
  const enums = enumsOf(name);
  return {
    name: name.trim(),
    ctype: ctype.trim(),
    kind,
    group: groupOf(name.trim()),
    label: LABEL[name.trim()] || name.trim(),
    enums: enums || null,
    needsResource: NEEDS_RESOURCE[name.trim()] || null
  };
});

EXTRA.forEach((e) => {
  props.push({
    name: e.name,
    ctype: e.ctype,
    kind: kindOf(e.ctype),
    group: e.group,
    label: e.label,
    enums: null,
    needsResource: null,
    ext: true
  });
});

// 完整性检查：类型不认识的属性必须显式处理，不能默默放过去
const unknown = props.filter((p) => p.kind === 'raw');
if (unknown.length) {
  console.error('未知类型，需要补充 kindOf 规则：');
  unknown.forEach((p) => console.error('  ' + p.name + ' : ' + p.ctype));
  process.exit(1);
}

// 中文标签缺失也要报出来
const noLabel = props.filter((p) => p.label === p.name);
if (noLabel.length) {
  console.error('缺少中文标签：' + noLabel.map((p) => p.name).join(', '));
  process.exit(1);
}

const byGroup = {};
props.forEach((p) => {
  byGroup[p.group] = (byGroup[p.group] || 0) + 1;
});

const out = [];
out.push('/**');
out.push(' * props.gen.js —— 属性数据库（自动生成，请勿手改）');
out.push(' *');
out.push(' * 生成器：tools/gen-props.js');
out.push(' * 数据源：tools/lvgl-style-props.txt（LVGL 9.5 lv_style_gen.h 全量提取）');
out.push(' * 生成时间：' + new Date().toISOString().slice(0, 10));
out.push(' *');
const extCount = props.filter((p) => p.ext).length;
out.push(' * 共 ' + props.length + ' 个属性（其中 ' + extCount + " 个是 lv_style.h 里的便捷函数，标 ext:true）。");
out.push(' * 每个 name 都对应真实的 lv_style_set_<name>，');
out.push(' * 也就能直接发射 lv_obj_set_style_<name> —— 两者在 LVGL 里同名，这是本项目的根基。');
out.push(' */');
out.push('(function (global) {');
out.push("  'use strict';");
out.push('');
out.push('  var GROUPS = [');
GROUPS.forEach(([id, label]) => {
  const n = byGroup[id] || 0;
  out.push("    { id: '" + id + "', label: '" + label + "', count: " + n + ' },');
});
out.push('  ];');
out.push('');
out.push('  var PROPS = [');
props.forEach((p) => {
  const bits = ["name: '" + p.name + "'", "kind: '" + p.kind + "'", "group: '" + p.group + "'", "label: '" + p.label + "'", "ctype: '" + p.ctype + "'"];
  if (p.enums) bits.push('enums: ' + JSON.stringify(p.enums));
  if (p.needsResource) bits.push('needsResource: ' + JSON.stringify(p.needsResource));
  if (p.ext) bits.push('ext: true');
  out.push('    { ' + bits.join(', ') + ' },');
});
out.push('  ];');
out.push('');
out.push('  var BY_NAME = {};');
out.push('  PROPS.forEach(function (p) { BY_NAME[p.name] = p; });');
out.push('');
out.push('  global.LV = global.LV || {};');
out.push('  global.LV.PROP_GROUPS = GROUPS;');
out.push('  global.LV.PROPS = PROPS;');
out.push('  global.LV.PROP = BY_NAME;');
out.push('})(window);');
out.push('');

fs.writeFileSync(OUT, out.join('\n'), 'utf8');

// ---------------------------------------------------------------- 顺带生成 C 桩声明

/**
 * 编译验证需要每个属性都有对应的 lv_obj_set_style_<name> 声明。
 * 手写 128 条声明必然和属性表脱节，所以从同一份数据生成。
 *
 * 注意局限：桩头文件只能验证「函数名存在、参数个数、参数类型」，
 * 验证不了枚举值的实际数值。枚举名按声明存在性生成，数值按出现顺序编。
 */
const KIND_TO_C = {
  int: 'int32_t',
  color: 'lv_color_t',
  opa: 'lv_opa_t',
  bool: 'bool',
  font: 'const lv_font_t *'
};

const enumTypes = [...new Set(props.filter((p) => p.kind === 'enum').map((p) => p.ctype))];

const stub = [];
stub.push('/**');
stub.push(' * lv_style_stub_gen.h —— 自动生成，请勿手改');
stub.push(' * 生成器：tools/gen-props.js   数据源：tools/lvgl-style-props.txt');
stub.push(' *');
stub.push(' * 为 ' + props.length + ' 个样式属性生成 lv_obj_set_style_<name> 声明，');
stub.push(' * 供 tools/cbuild.js 用 gcc 编译生成的 C 代码时校验签名。');
stub.push(' *');
stub.push(' * 局限：只验证函数名 / 参数个数 / 参数类型；枚举值按出现顺序编号，');
stub.push(' *       不代表 LVGL 里的真实数值，真机上以 LVGL 头文件为准。');
stub.push(' */');
stub.push('#ifndef LV_STYLE_STUB_GEN_H');
stub.push('#define LV_STYLE_STUB_GEN_H');
stub.push('');
stub.push('/* 枚举类型占位 */');
enumTypes.forEach((t) => stub.push('typedef int ' + t + ';'));
stub.push('');
stub.push('/* 枚举值名占位（值仅为让代码通过编译） */');
const emittedEnums = {};
props.filter((p) => p.enums).forEach((p) => {
  const key = p.enums.join(',');
  if (emittedEnums[key]) return;
  emittedEnums[key] = true;
  stub.push('');
  p.enums.forEach((e, i) => stub.push('#define ' + e.replace(/[^A-Za-z0-9_]/g, '_') + ' ' + i));
});
stub.push('');
stub.push('/* 样式设置函数：对象私有 */');
props.forEach((p) => {
  if (p.kind === 'ptr') {
    stub.push('void lv_obj_set_style_' + p.name + '(lv_obj_t * obj, const void * value, lv_style_selector_t selector);');
    return;
  }
  const c = KIND_TO_C[p.kind] || p.ctype;
  stub.push('void lv_obj_set_style_' + p.name + '(lv_obj_t * obj, ' + c + ' value, lv_style_selector_t selector);');
});
stub.push('');
stub.push('/* 样式设置函数：共享样式定义 */');
props.forEach((p) => {
  if (p.kind === 'ptr') {
    stub.push('void lv_style_set_' + p.name + '(lv_style_t * style, const void * value);');
    return;
  }
  const c = KIND_TO_C[p.kind] || p.ctype;
  stub.push('void lv_style_set_' + p.name + '(lv_style_t * style, ' + c + ' value);');
});
stub.push('');
stub.push('#endif /* LV_STYLE_STUB_GEN_H */');
stub.push('');

const STUB_OUT = path.join(__dirname, 'lvgl_stub', 'lv_style_stub_gen.h');
fs.writeFileSync(STUB_OUT, stub.join('\n'), 'utf8');

console.log('属性 ' + props.length + ' 个 → ' + path.relative(ROOT, OUT));
console.log('        ' + props.length + ' 条 C 声明 → ' + path.relative(ROOT, STUB_OUT));
GROUPS.forEach(([id, label]) => {
  console.log('  ' + label.padEnd(8, '　') + String(byGroup[id] || 0).padStart(3) + ' 个');
});
const byKind = {};
props.forEach((p) => { byKind[p.kind] = (byKind[p.kind] || 0) + 1; });
console.log('  类型：' + JSON.stringify(byKind));
console.log('✓ 已生成');

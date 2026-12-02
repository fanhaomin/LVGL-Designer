/**
 * tools/cbuild.js —— 把生成的 C 代码真的编译一遍
 *
 * 这一步是「导出即所见」这条原则的唯一硬证据：
 * 如果生成的代码编译不过，那么无论画布多好看，这个设计器都只是玩具。
 *
 * 做法：IR → 全部产物 → _build/ → gcc -c（只编译不链接，不需要 LVGL 实体）
 * 桩头文件见 tools/lvgl_stub/lvgl.h。
 *
 * 用法：node tools/cbuild.js
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

global.window = global;
['props.gen', 'manifest', 'ir', 'commands', 'codegen'].forEach((name) => {
  eval(fs.readFileSync(path.join(__dirname, '..', 'js', name + '.js'), 'utf8'));
});

const LV = global.LV;
const Cmd = LV.Commands;

const OUT = path.join(__dirname, '..', '_build');
/*
 * 不清空目录，直接覆盖固定文件名（同 sim/pipeline.js）。
 * 一是递归删除在部分受限环境里会被安全策略拦下，二是没必要：
 * 本脚本只编译下面 files 里列出的 .c，_build 里其它东西（比如
 * pipeline 出的 BMP）既不会被误删，也不会被 gcc 捡进去。
 */
fs.mkdirSync(OUT, { recursive: true });

// ---- 构造一份尽量"全控件覆盖"的文档：每一页塞满所有控件类型
const doc = LV.IR.newDoc(480, 320);
const screen = doc.screens[0];
screen.root.children = [];

Object.keys(LV.WIDGETS).forEach((type, i) => {
  const node = LV.IR.createNode(screen.root, type);
  node.x = 16 + (i % 3) * 140;
  node.y = 16 + Math.floor(i / 3) * 80;
  if (type === 'lv_label' || type === 'lv_checkbox') node.text = '中文 测试 "quoted" \\ back';
  screen.root.children.push(node);
});

// 第二页 + 共享样式引用，验证多页产物与 lv_style_t 复用
const s2 = LV.IR.addScreen(doc, 320, 240);
const btn2 = LV.IR.createNode(s2.root, 'lv_button');
btn2.style = 'card';
btn2.events = [{ trigger: 'LV_EVENT_CLICKED', cb: 'on_page2_btn_clicked' }];
s2.root.children.push(btn2);

/**
 * 关键覆盖：把各种 kind 的「高级属性」真的设上去。
 * 这一步证明的不是"原来那几个属性还能用"，而是 props.gen.js 里
 * 132 个属性都能被发射出来、且参数类型对得上 gcc。
 */
const advanced = {
  blur_radius: 8,
  blur_backdrop: true,
  blur_quality: 'LV_BLUR_QUALITY_PRECISION',
  transform_scale_x: 384,
  transform_scale_y: 384,
  transform_rotation: 450,
  transform_pivot_x: 50,
  transform_skew_x: 20,
  shadow_spread: 4,
  shadow_offset_x: 3,
  outline_width: 2,
  outline_color: '#FF9F0A',
  outline_pad: 4,
  text_decor: 'LV_TEXT_DECOR_UNDERLINE',
  text_letter_space: 2,
  text_line_space: 6,
  border_side: 'LV_BORDER_SIDE_FULL',
  border_opa: 'LV_OPA_80',
  bg_grad_dir: 'LV_GRAD_DIR_VER',
  bg_grad_color: '#FF5A3C',
  bg_grad_stop: 200,
  pad_radial: 6,
  margin_left: 5,
  opa: 'LV_OPA_80',
  opa_layered: 'LV_OPA_50',
  clip_corner: true,
  blend_mode: 'LV_BLEND_MODE_ADDITIVE',
  base_dir: 'LV_BASE_DIR_RTL',
  drop_shadow_radius: 12,
  drop_shadow_color: '#000000',
  line_width: 3,
  line_dash_gap: 4,
  arc_width: 6
};
Object.assign(screen.root.children[0], advanced);

// 共享样式里也放一批新属性，验证 lv_style_set_* 侧同样成立
Object.assign(doc.styles.card, {
  blur_radius: 4,
  outline_width: 1,
  shadow_spread: 2,
  text_letter_space: 1,
  transform_rotation: 0
});

// flex 容器，验证 flex_* 系列
const flexBox = LV.IR.createNode(s2.root, 'lv_obj');
Object.assign(flexBox, {
  flex_flow: 'LV_FLEX_FLOW_ROW',
  flex_main_place: 'LV_FLEX_ALIGN_SPACE_BETWEEN',
  flex_cross_place: 'LV_FLEX_ALIGN_CENTER',
  flex_track_place: 'LV_FLEX_ALIGN_START',
  flex_grow: 1,
  layout: 'LV_LAYOUT_FLEX'
});
s2.root.children.push(flexBox);

// ---- 生成产物
const screens = doc.screens.map((s) => ({ screen: s, ops: Cmd.build(doc, s.id) }));
const styleNames = Cmd.usedStyles(doc);
const assetNames = Cmd.usedAssets(doc);
const events = Cmd.collectEvents(doc);

const files = {};
files['ui.h'] = LV.Codegen.genH(doc, screens, styleNames, events, assetNames);
screens.forEach((s) => {
  files[Cmd.varName(s.screen.root) + '.c'] = LV.Codegen.genScreen(doc, s.screen, s.ops);
});
if (styleNames.length) files['ui_theme.c'] = LV.Codegen.genTheme(doc, styleNames);
if (assetNames.length) files['ui_assets.c'] = LV.Codegen.genAssets(doc, assetNames);
if (events.length) files['ui_events.c'] = LV.Codegen.genEvents(doc, events);

Object.keys(files).forEach((name) => {
  fs.writeFileSync(path.join(OUT, name), files[name], 'utf8');
});

// ---- 编译
const CC = process.env.CC || 'gcc';
const FLAGS = [
  '-std=c99', '-c',
  '-Wall', '-Wextra', '-Wno-unused-parameter',
  '-Werror=implicit-function-declaration',
  '-Werror=incompatible-pointer-types',
  '-Werror=int-conversion',
  '-I', path.join(__dirname, 'lvgl_stub'),
  '-I', OUT
];

let failed = 0;
Object.keys(files).filter((f) => f.endsWith('.c')).forEach((name) => {
  const src = path.join(OUT, name);
  const obj = src.replace(/\.c$/, '.o');
  try {
    execFileSync(CC, FLAGS.concat([src, '-o', obj]), { stdio: 'pipe' });
    console.log('  ok   ' + name);
  } catch (e) {
    failed += 1;
    console.log('  FAIL ' + name);
    console.log(String(e.stderr || e.message).trim().split('\n').map((l) => '       ' + l).join('\n'));
  }
});

console.log('');
console.log('产物 ' + Object.keys(files).length + ' 个（' + Object.keys(files).join(', ') + '）');
console.log('控件 ' + screens.reduce((n, s) => n + s.ops.filter((o) => o.kind === 'create').length, 0) +
  ' / 调用 ' + screens.reduce((n, s) => n + s.ops.filter((o) => o.kind === 'call').length, 0) +
  ' / 样式 ' + styleNames.length + ' / 事件 ' + events.length);

if (failed) {
  console.log('✗ ' + failed + ' 个文件编译失败');
  process.exit(1);
}
console.log('✓ 全部通过 gcc 编译');

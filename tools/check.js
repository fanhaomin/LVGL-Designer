/**
 * tools/check.js —— 无浏览器环境下的核心链路自检
 *
 * 跑通 manifest / ir / commands / codegen 四个纯逻辑文件：
 *   IR → 每页调用序列 → ui_<screen>.c / ui_theme.c / ui_events.c / ui.h
 *
 * 用法：node tools/check.js [--full]
 */
const fs = require('fs');
const path = require('path');

global.window = global;
['props.gen', 'manifest', 'ir', 'commands', 'codegen'].forEach((name) => {
  // eslint-disable-next-line no-eval
  eval(fs.readFileSync(path.join(__dirname, '..', 'js', name + '.js'), 'utf8'));
});

const LV = global.LV;
const Cmd = LV.Commands;
const doc = LV.IR.newDoc(480, 320);

// 补一个图片控件，覆盖资源链路（种子文档里没有）
const img = LV.IR.createNode(doc.screens[0].root, 'lv_image');
doc.screens[0].root.children.push(img);

const screens = doc.screens.map((s) => ({ screen: s, ops: Cmd.build(doc, s.id) }));
const styleNames = Cmd.usedStyles(doc);
const assetNames = Cmd.usedAssets(doc);
const events = Cmd.collectEvents(doc);

const files = {
  [Cmd.varName(screens[0].screen.root) + '.c']: LV.Codegen.genScreen(doc, screens[0].screen, screens[0].ops),
  'ui.h': LV.Codegen.genH(doc, screens, styleNames, events, assetNames)
};
if (styleNames.length) files['ui_theme.c'] = LV.Codegen.genTheme(doc, styleNames);
if (assetNames.length) files['ui_assets.c'] = LV.Codegen.genAssets(doc, assetNames);
if (events.length) files['ui_events.c'] = LV.Codegen.genEvents(doc, events);

if (process.argv.includes('--full')) {
  console.log('--- 调用序列 ---');
  console.log(Cmd.toText(screens[0].ops));
  Object.keys(files).forEach((k) => {
    console.log('\n--- ' + k + ' ---');
    console.log(files[k]);
  });
}

// ---- 断言
const ops = screens[0].ops;
const creates = ops.filter((o) => o.kind === 'create');
const calls = ops.filter((o) => o.kind === 'call');
const styles = ops.filter((o) => o.kind === 'addstyle');

if (!creates.length) throw new Error('没有生成任何对象');
if (!calls.length) throw new Error('没有生成任何调用');
if (!styles.length) throw new Error('共享样式没有被引用');

const mainC = files[Object.keys(files)[0]] || '';
if (!/lv_button_create\(ui_scr_main\)/.test(mainC)) throw new Error('缺少 lv_button_create');
if (!/lv_obj_add_style\(ui_card_1, &ui_style_card, 0\)/.test(mainC)) throw new Error('缺少 lv_obj_add_style');
if (!/lv_obj_add_event_cb\(ui_button_1, on_button_1_clicked, LV_EVENT_CLICKED, NULL\)/.test(mainC)) {
  throw new Error('缺少 lv_obj_add_event_cb');
}

const theme = files['ui_theme.c'] || '';
if (!/lv_style_init\(&ui_style_card\)/.test(theme)) throw new Error('样式表未初始化');
if (!/lv_style_set_radius\(&ui_style_card, 12\)/.test(theme)) throw new Error('样式属性缺失');

const ev = files['ui_events.c'] || '';
if (!/void on_button_1_clicked\(lv_event_t \* e\)/.test(ev)) throw new Error('事件空实现缺失');

const assets = files['ui_assets.c'] || '';
if (!/const lv_image_dsc_t ui_img_logo = \{/.test(assets)) throw new Error('图片资源实体缺失');
if (!/\.header\.cf\s*=\s*LV_COLOR_FORMAT_RGB565/.test(assets)) throw new Error('图片资源缺少像素格式');
if (!/\.data_size\s*=\s*sizeof\(/.test(assets)) throw new Error('图片资源缺少 data_size');
if (!/lv_image_set_src\(ui_image_1, &ui_img_logo\)/.test(mainC)) throw new Error('图片引用未指向资源描述符');
if (!/extern const lv_image_dsc_t ui_img_logo;/.test(files['ui.h'])) throw new Error('ui.h 缺少资源声明');

console.log('对象 ' + creates.length + ' / 调用 ' + calls.length + ' / 共享样式引用 ' + styles.length +
  ' / 样式表 ' + styleNames.length + ' / 事件 ' + events.length);
console.log('产物：' + Object.keys(files).join(', '));

// =====================================================================
// 第二阶段：全控件覆盖
//
// 这一段断言的是「每个控件都真的转成了它自己的构造器」，而不是
// 「所有控件都被当成 lv_obj 建出来」—— 后者也能跑过第一阶段的检查。
// =====================================================================

const all = LV.IR.newDoc(480, 320);
all.screens[0].root.children = [];
const types = Object.keys(LV.WIDGETS);
types.forEach((t, i) => {
  const n = LV.IR.createNode(all.screens[0].root, t);
  n.x = 8 + (i % 4) * 110;
  n.y = 8 + Math.floor(i / 4) * 70;
  all.screens[0].root.children.push(n);
});

const allOps = Cmd.build(all, all.screens[0].id);
const allC = LV.Codegen.genScreen(all, all.screens[0], allOps);
const allH = LV.Codegen.genH(all, [{ screen: all.screens[0], ops: allOps }],
  Cmd.usedStyles(all), Cmd.collectEvents(all), Cmd.usedAssets(all));

// 1) 每个控件都用它自己的 ctor 建出来
const missing = types.filter((t) => {
  const ctor = LV.WIDGETS[t].ctor;
  return !new RegExp('\\w+ = ' + ctor + '\\(').test(allC);
});
if (missing.length) throw new Error('这些控件没有用自己的构造器创建：' + missing.join(', '));

// 2) 类型不是 lv_obj_t * 的必须照实声明 —— 否则真机编译不过
if (!/lv_span_t \* ui_spangroup_1_span_0;/.test(allC)) {
  throw new Error('spangroup 的 span 变量类型错了（应为 lv_span_t *）');
}
if (!/lv_chart_series_t \* ui_chart_1_ser_0;/.test(allC)) {
  throw new Error('chart 的 series 变量类型错了（应为 lv_chart_series_t *）');
}

// 3) 静态数组必须真的生成出来，否则 lv_line_set_points 会拿到空指针
[
  /static const lv_point_precise_t ui_line_1_pts\[\]/,
  /static const int32_t ui_chart_1_ser_0_data\[\]/,
  /static const char \* ui_buttonmatrix_1_map\[\]/,
  /static const void \* ui_animimg_1_frames\[\]/,
  /static uint8_t ui_canvas_1_buf\[\d+\]/
].forEach((re) => {
  if (!re.test(allC)) throw new Error('缺少静态数据：' + re);
});

// 4) 临时子对象不能进头文件（否则 ui.h 里全是 tab/条目/系列的句柄）
if (/extern lv_obj_t \* ui_tabview_1_tab_0;/.test(allH)) {
  throw new Error('tabview 的临时 tab 容器泄漏到了 ui.h');
}
if (/extern lv_span_t/.test(allH)) throw new Error('span 泄漏到了 ui.h');

// 5) 依赖外部后端的控件必须留下明确的 TODO，而不是假装能跑
if (!/TODO: Lottie 需要 ThorVG/.test(allC)) throw new Error('Lottie 缺少 TODO 说明');
if (!/TODO: 纹理句柄必须来自 GL 后端/.test(allC)) throw new Error('3D 纹理缺少 TODO 说明');

// 6) 关键 API 必须按 9.5 的真实名字发出（这几条是踩过的坑）
if (/lv_chart_set_range\(/.test(allC)) throw new Error('用了不存在的 lv_chart_set_range');
if (!/lv_chart_set_axis_range\(/.test(allC)) throw new Error('缺少 lv_chart_set_axis_range');
if (/lv_btnmatrix_create/.test(allC)) throw new Error('用了 v8 的 lv_btnmatrix');
if (!/lv_roller_set_options\(ui_roller_1, ".*", LV_ROLLER_MODE_NORMAL\)/.test(allC)) {
  throw new Error('lv_roller_set_options 少了 mode 参数');
}
if (!/lv_calendar_header_arrow_create\(ui_calendar_1\)/.test(allC)) {
  throw new Error('日历头部未创建');
}
if (!/lv_menu_set_page\(ui_menu_1, ui_menu_1_page\)/.test(allC)) {
  throw new Error('菜单未 set_page');
}
if (!/ui_tabview_1_tab_0 = lv_tabview_add_tab\(ui_tabview_1, "首页"\)/.test(allC)) {
  throw new Error('tabview 标签页未创建');
}

/*
 * 7) 哪些控件能装子控件，必须是一份明确的名单。
 * lv_button 在 LVGL 里技术上能挂子对象，但一旦标成容器，
 * 用户连续点「按钮 → 其它控件」时新控件就全被塞进按钮里，
 * 画布上看起来像「加不进去」。这条断言把名单锁死，防止再改回去。
 */
const CONTAINERS = ['lv_obj', 'lv_list', 'lv_msgbox', 'lv_menu', 'lv_tabview', 'lv_tileview', 'lv_win'];
const badContainer = Object.keys(LV.WIDGETS).filter((t) =>
  !!LV.WIDGETS[t].acceptChildren !== CONTAINERS.includes(t));
if (badContainer.length) {
  throw new Error('可容纳子控件的控件名单不符：' + badContainer.join(', '));
}
types.forEach((t) => {
  const w = LV.WIDGETS[t];
  if (!w.label || !w.glyph || !w.cat) throw new Error(t + ' 缺少 label/glyph/cat');
  if (!LV.CATEGORIES.some((c) => c.id === w.cat)) throw new Error(t + ' 的分类不存在：' + w.cat);
});

/*
 * 8) 开关。
 *
 * 这一条是补的：之前 lv_switch 在 emitSpecific 里根本没有 case，
 * checked 和 track_color / ind_color 全被静默丢掉 —— 生成的开关永远是
 * "默认主题 + 未选中"。画布上它长得像个开关，代码里它不是。
 * 这类"看起来对、实际没生成"的洞只能靠断言堵。
 */
if (!/lv_obj_add_state\(ui_switch_1, LV_STATE_CHECKED\)/.test(allC)) {
  throw new Error('开关的选中状态没有生成');
}
if (!/lv_obj_set_style_bg_color\(ui_switch_1, lv_color_hex\(0x[0-9A-F]+\), LV_PART_INDICATOR\)/.test(allC)) {
  throw new Error('开关的指示色没有发到 INDICATOR 部件');
}

/*
 * 9) 中文字体必须在 ui.h 里声明。
 *
 * commands.js 会自动挂 &ui_font_cjkNN，但那个符号不来自 LVGL 本体，
 * 不声明的话导出的工程第一次编译就报 undeclared —— 而模拟器因为把
 * 字体 .c 一起丢给 gcc，反而看不出来。
 */
if (!/LV_FONT_DECLARE\(ui_font_cjk16\)/.test(allH)) {
  throw new Error('ui.h 缺少 ui_font_cjk16 声明（导出的工程会编译不过）');
}

/*
 * 10) 仪表盘圆弧：关掉旋钮必须真的调 remove_style。
 * 主题默认会在指示端画一个圆钮，只有可拖的控件才需要它。
 */
const arcKnob = LV.IR.newDoc(480, 320);
arcKnob.screens[0].root.children = [];
const arcNode = LV.IR.createNode(arcKnob.screens[0].root, 'lv_arc');
arcNode.knob_hide = true;
arcKnob.screens[0].root.children.push(arcNode);
const arcC = LV.Codegen.genScreen(arcKnob, arcKnob.screens[0], Cmd.build(arcKnob, arcKnob.screens[0].id));
if (!/lv_obj_remove_style\(ui_arc_1, NULL, LV_PART_KNOB\)/.test(arcC)) {
  throw new Error('圆弧的"隐藏旋钮"没有生成');
}

console.log('全控件：' + types.length + ' 种，' +
  allOps.filter((o) => o.kind === 'create').length + ' 个对象，' +
  allOps.filter((o) => o.kind === 'static').length + ' 段静态数据，' +
  allOps.filter((o) => o.kind === 'comment').length + ' 处 TODO');
console.log('✓ 自检通过');

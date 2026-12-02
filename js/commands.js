/**
 * commands.js — 从 IR 编译出"LVGL 调用序列"
 *
 * ★ 这是整个项目的枢纽 ★
 *
 * 输出的 ops 是唯一事实：它就是"这份设计在 LVGL 里到底执行了哪些调用"。
 * 两个消费者读同一份 ops：
 *    preview.js  —— 把 ops 执行到 DOM 上（运行期，即时反馈）
 *    codegen.js  —— 把 ops 逐条写成 C 文本（构建期，产物）
 *
 * 共享样式是唯一需要"展开"的地方：C 里它是一份 lv_style_t 被多个对象 add_style，
 * 画布上需要把它展开成逐条属性。展开用的也是同一张 STYLE_PROPS 表，
 * 所以样式定义与样式应用不会各写一套。
 *
 * ---------------------------------------------------------------- op 种类
 *
 *   create    建对象。ret 指定 C 变量类型；local 表示只在函数内可见（临时子对象）
 *   static    文件作用域的静态数据（数组 / 缓冲区）
 *   comment   原样输出的注释 —— 用于"这里必须由你补"的地方，不假装能生成
 *   addstyle  lv_obj_add_style
 *   call      一条普通调用
 *
 * ---------------------------------------------------------------- arg 种类
 *
 *   int / color / enum / str / font / bool / var / arr / pts
 *   arr 与 pts 携带两个字段：v（画布用的真实值）+ c（C 侧的符号名）
 *   —— 同一份数据喂两边，画布不需要知道 C 符号，C 不需要知道画布结构。
 */
(function (global) {
  'use strict';

  var W = function () { return global.LV.WIDGETS; };

  function I(v) { return { t: 'int', v: Math.round(Number(v) || 0) }; }
  function COL(v) { return { t: 'color', v: v || '#000000' }; }
  function EN(v) { return { t: 'enum', v: v }; }
  function STR(v) { return { t: 'str', v: v == null ? '' : String(v) }; }
  function FONT(v) { return { t: 'font', v: String(v) }; }
  function PTR(v) { return { t: 'var', v: v }; }
  function BOOL(v) { return { t: 'bool', v: !!v }; }
  /*
   * LVGL 只定义了 LV_OPA_TRANSP / COVER / MAX 和 LV_OPA_0,10,20,…,100 这些整十档。
   *
   * 设计稿里写 LV_OPA_45 是很自然的事，但真机上那个宏根本不存在 ——
   * 生成出来的就是一条 "'LV_OPA_45' undeclared"，而且是编译期才炸。
   * 这里兜住：认得的标准常量原样输出，其余一律折算成 0~255 的数值，
   * 既编得过，又保留了"45% 不透明"这个意图。
   */
  var OPA_CONST = (function () {
    var t = { LV_OPA_TRANSP: 1, LV_OPA_COVER: 1, LV_OPA_MAX: 1 };
    for (var i = 0; i <= 100; i += 10) t['LV_OPA_' + i] = 1;
    return t;
  })();

  function opaArg(val) {
    if (typeof val === 'number') {
      return I(Math.max(0, Math.min(255, Math.round(val))));
    }
    var s = String(val == null ? '' : val).trim();
    if (OPA_CONST[s]) return EN(s);
    var m = /^LV_OPA_(\d+)$/.exec(s);
    if (m) return I(Math.round(Math.max(0, Math.min(100, Number(m[1]))) * 255 / 100));
    var n = Number(s);
    return isFinite(n) ? I(Math.round(Math.max(0, Math.min(255, n)))) : I(255);
  }

  function ARR(vals, sym) { return { t: 'arr', v: vals, c: sym }; }
  function PTS(vals, sym) { return { t: 'pts', v: vals, c: sym }; }

  var PART_MAIN = I(0);
  var PART_IND = EN('LV_PART_INDICATOR');
  var PART_KNOB = EN('LV_PART_KNOB');

  function call(target, fn, args) {
    return { kind: 'call', target: target, fn: fn, args: args };
  }

  var OPA_MAP = {
    LV_OPA_COVER: 1, LV_OPA_80: 0.8, LV_OPA_50: 0.5, LV_OPA_40: 0.4,
    LV_OPA_20: 0.2, LV_OPA_TRANSP: 0
  };

  /** 属性名 → 参数构造。kind 来自 props.gen.js，是 LVGL 头文件里的真实 C 类型 */
  function argOf(kind, val) {
    switch (kind) {
      case 'color': return COL(val);
      case 'opa': return opaArg(val);
      case 'font': return FONT(val);
      case 'bool': return BOOL(val);
      case 'enum': return EN(val);
      default: return I(val);
    }
  }

  /**
   * 这些属性在编辑器里走「布局」块的 set_pos / set_size，不走 style。
   * 若强制按 style 生成，真机上会和 set_pos/set_size 打架。
   */
  var SKIP_AS_STYLE = {
    x: 1, y: 1, width: 1, height: 1, w: 1, h: 1
  };

  /**
   * 共享样式的属性表。
   *
   * 这张表不再手写：它直接由 props.gen.js 的 132 个真实属性派生。
   * LVGL 里 lv_style_set_<name> 和 lv_obj_set_style_<name> 同名，
   * 所以「属性名 + 类型」这一份数据能同时喂给：
   *   ① 样式定义 lv_style_set_xxx
   *   ② 画布应用 lv_obj_set_style_xxx
   *   ③ 属性面板渲染
   * 三处不可能对不上，因为它们读的是同一个 kind。
   *
   * 顺序很重要：pad_all / margin_all 这类便捷函数必须先于 pad_top 等具体方向，
   * 否则后设的 pad_all 会把用户单独调过的某一侧覆盖掉。
   */
  var STYLE_ORDER = (function () {
    var ext = [];
    var normal = [];
    (global.LV.PROPS || []).forEach(function (p) {
      /* ptr 一般需要外部资源/结构体，编辑器填不了；bg_image_src 是例外 ——
       * 它的值就是资源库里的图片名，面板用资源下拉就能填 */
      if (p.kind === 'ptr' && p.name !== 'bg_image_src') return;
      if (SKIP_AS_STYLE[p.name]) return;
      (p.ext ? ext : normal).push(p);
    });
    return ext.concat(normal);
  })();

  var STYLE_PROPS = (function () {
    var t = {};
    STYLE_ORDER.forEach(function (p) { t[p.name] = { suffix: p.name, kind: p.kind }; });
    return t;
  })();

  function styleArg(key, val) {
    /* 背景图存的是资源名（img_bg），C 侧要的是 &ui_img_bg 指针 */
    if (key === 'bg_image_src') return PTR('&' + assetVar(val));
    var p = STYLE_PROPS[key];
    return argOf(p ? p.kind : 'int', val);
  }

  /** 样式定义：lv_style_set_* */
  function styleDefCalls(style) {
    var out = [];
    Object.keys(STYLE_PROPS).forEach(function (k) {
      if (style[k] == null || style[k] === '') return;
      var p = STYLE_PROPS[k];
      out.push({ fn: 'lv_style_set_' + p.suffix, args: [styleArg(k, style[k])] });
    });
    return out;
  }

  /** 样式应用：展开成 lv_obj_set_style_* —— 给画布用 */
  function styleObjCalls(style) {
    var out = [];
    Object.keys(STYLE_PROPS).forEach(function (k) {
      if (style[k] == null || style[k] === '') return;
      var p = STYLE_PROPS[k];
      out.push({ fn: 'lv_obj_set_style_' + p.suffix, args: [styleArg(k, style[k]), PART_MAIN] });
    });
    return out;
  }

  function styleVar(name) {
    return 'ui_style_' + String(name).replace(/[^A-Za-z0-9_]/g, '_');
  }

  /** 图片资源的 C 符号名，与 ui_assets.c 的生成规则必须一致 */
  function assetVar(name) {
    var n = String(name || 'placeholder')
      .replace(/[^A-Za-z0-9_]/g, '_')
      .replace(/^img_/, '');
    return 'ui_img_' + n;
  }

  function varName(node) {
    return 'ui_' + String(node.name || node.id).replace(/[^A-Za-z0-9_]/g, '_');
  }

  function num(v, dflt) {
    var n = Number(v);
    return isFinite(n) ? n : (dflt || 0);
  }

  function str(v) { return v == null ? '' : String(v); }

  /** "a\nb\nc" → ['a','b','c']；忽略空行 */
  function lines(v) {
    return str(v).split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
  }

  /** "1|2|3\n4|5|6" → [['1','2','3'],['4','5','6']] */
  function grid(v) {
    return lines(v).map(function (row) {
      return row.split('|').map(function (c) { return c.trim(); });
    });
  }

  /** "0,50 30,20" → [[0,50],[30,20]] */
  function pointList(v) {
    return str(v).split(/\s+/).filter(Boolean).map(function (p) {
      var xy = p.split(',');
      return [Math.round(Number(xy[0]) || 0), Math.round(Number(xy[1]) || 0)];
    });
  }

  // ---------------------------------------------------------------- 公共外观

  /**
   * 不由通用样式循环处理的键：
   *   结构字段、布局字段（走 set_pos/set_size）、控件专属字段、
   *   以及 track_color / ind_color 这类「映射到某个部件」的别名
   *   （它们由 emitSpecific 决定发到 MAIN 还是 INDICATOR）。
   */
  var NON_STYLE = {
    id: 1, type: 1, name: 1, style: 1, children: 1, events: 1,
    isScreen: 1, x: 1, y: 1, w: 1, h: 1, width: 1, height: 1,
    text: 1, value: 1, min: 1, max: 1, checked: 1, src: 1,
    track_color: 1, ind_color: 1, knob_color: 1,
    placeholder: 1, one_line: 1, password: 1, max_len: 1,
    options: 1, selected: 1, digit_count: 1, dec_point: 1, step: 1, rollover: 1,
    total_tick: 1, major_every: 1, angle_range: 1, rotation: 1, label_show: 1,
    rows: 1, cols: 1, cells: 1, matrix: 1, items: 1,
    chart_type: 1, series_count: 1, series_color: 1, data: 1, div_h: 1, div_v: 1,
    title: 1, body: 1, buttons: 1, tabs: 1, tab_active: 1, tab_pos: 1,
    tile_cols: 1, tile_rows: 1, today: 1, shown: 1, points: 1, y_invert: 1,
    brightness: 1, led_on: 1, duration: 1, frames: 1,
    kbd_mode: 1, scale_mode: 1, span_mode: 1, overflow: 1, target: 1,
    long_mode: 1, led_color: 1, arc_start: 1, arc_end: 1, arc_size: 1,
    arc_radius: 1, arc_dir: 1, visible_rows: 1
  };

  /**
   * ★ 通用样式发射 ★
   *
   * 节点上存了哪个属性，就发哪一条 —— 因为属性名和 LVGL 的 setter 同名。
   * 132 个属性全部自动支持，不需要为任何一个单独写代码。
   */
  function emitStyles(node, v, ops) {
    STYLE_ORDER.forEach(function (p) {
      var val = node[p.name];
      if (val === undefined || val === null || val === '') return;
      ops.push(call(v, 'lv_obj_set_style_' + p.name, [styleArg(p.name, val), PART_MAIN]));
    });
  }

  function emitCommon(node, v, ops) {
    var w = W()[node.type];
    if (!w) return;

    if (!node.isScreen) {
      ops.push(call(v, 'lv_obj_set_pos', [I(node.x), I(node.y)]));
      if (w.fixed) {
        ops.push(call(v, 'lv_obj_set_size', [I(node.w), I(node.h)]));
      }
    }

    /*
     * 中文回退。
     *
     * 用户没指定字体、文案里又有汉字时，显式挂上思源黑体。
     * 不做这一步，真机上是豆腐块——而画布上一切正常，问题会一路带到
     * 烧进板子那天才被发现。字体挂在父对象上，子 label 会继承。
     */
    if (!node.isScreen && !node.style && !node.text_font && hasCJK(node.text)) {
      ops.push(call(v, 'lv_obj_set_style_text_font', [FONT('cjk16'), PART_MAIN]));
    }

    emitStyles(node, v, ops);
  }

  // ---------------------------------------------------------------- 各控件特化

  /**
   * 每个控件返回「子对象应该挂到哪个变量上」。
   *
   * 大多数返回 v 本身；tabview / tileview / win / menu / msgbox 不行 ——
   * 它们的子控件必须挂到内部容器（tab content / tile / content / page），
   * 挂到外层对象上在真机里就是"控件看不见"。
   */
  function emitSpecific(node, v, ops) {
    var min, max, val;
    var childParent = v;

    switch (node.type) {

      /* ---------------- 文本 ---------------- */

      case 'lv_label':
        ops.push(call(v, 'lv_label_set_text', [STR(node.text)]));
        if (node.long_mode) {
          ops.push(call(v, 'lv_label_set_long_mode', [EN(node.long_mode)]));
        }
        break;

      case 'lv_button':
        // 真实 LVGL 按钮没有文字属性：文字是一个子 lv_label + 居中
        if (node.text) {
          var lbVar = v + '_label';
          ops.push({
            kind: 'create', name: lbVar, ctor: 'lv_label_create', ret: 'lv_obj_t *',
            parent: v, nodeId: node.id, synthetic: true, local: true
          });
          ops.push(call(lbVar, 'lv_label_set_text', [STR(node.text)]));
          if (node.text_font) ops.push(call(lbVar, 'lv_obj_set_style_text_font', [FONT(node.text_font), PART_MAIN]));
          if (node.text_color) ops.push(call(lbVar, 'lv_obj_set_style_text_color', [COL(node.text_color), PART_MAIN]));
          ops.push(call(lbVar, 'lv_obj_center', []));
        }
        break;

      case 'lv_checkbox':
        ops.push(call(v, 'lv_checkbox_set_text', [STR(node.text)]));
        ops.push(call(v, node.checked ? 'lv_obj_add_state' : 'lv_obj_remove_state',
          [EN('LV_STATE_CHECKED')]));
        break;

      /*
       * 开关。
       *
       * 之前这里一条 case 都没有：checked 和两个颜色字段全部被静默丢掉，
       * 生成出来的永远是"默认主题 + 未选中"的开关。画布上看着像开关、
       * 代码里它不是 —— 两个开关并排一个亮一个灭，问题才会被看出来。
       *
       * track_color 是 MAIN（关闭时的轨道），ind_color 是 INDICATOR（打开时的填充），
       * 和 slider / bar / arc 的约定一致。
       */
      case 'lv_switch':
        ops.push(call(v, node.checked ? 'lv_obj_add_state' : 'lv_obj_remove_state',
          [EN('LV_STATE_CHECKED')]));
        if (node.track_color) ops.push(call(v, 'lv_obj_set_style_bg_color', [COL(node.track_color), PART_MAIN]));
        if (node.ind_color) ops.push(call(v, 'lv_obj_set_style_bg_color', [COL(node.ind_color), PART_IND]));
        break;

      /* ---------------- 数值类 ---------------- */

      case 'lv_slider':
        min = num(node.min, 0); max = num(node.max, 100); val = num(node.value, 0);
        ops.push(call(v, 'lv_slider_set_range', [I(min), I(max)]));
        ops.push(call(v, 'lv_slider_set_value', [I(val), EN('LV_ANIM_OFF')]));
        if (node.track_color) ops.push(call(v, 'lv_obj_set_style_bg_color', [COL(node.track_color), PART_MAIN]));
        if (node.ind_color) ops.push(call(v, 'lv_obj_set_style_bg_color', [COL(node.ind_color), PART_IND]));
        if (node.knob_color) ops.push(call(v, 'lv_obj_set_style_bg_color', [COL(node.knob_color), PART_KNOB]));
        if (num(node.radius) > 0) {
          ops.push(call(v, 'lv_obj_set_style_radius', [I(node.radius), PART_IND]));
          ops.push(call(v, 'lv_obj_set_style_radius', [EN('LV_RADIUS_CIRCLE'), PART_KNOB]));
        }
        break;

      case 'lv_bar':
        min = num(node.min, 0); max = num(node.max, 100); val = num(node.value, 0);
        ops.push(call(v, 'lv_bar_set_range', [I(min), I(max)]));
        ops.push(call(v, 'lv_bar_set_value', [I(val), EN('LV_ANIM_OFF')]));
        if (node.track_color) ops.push(call(v, 'lv_obj_set_style_bg_color', [COL(node.track_color), PART_MAIN]));
        if (node.ind_color) ops.push(call(v, 'lv_obj_set_style_bg_color', [COL(node.ind_color), PART_IND]));
        if (num(node.radius) > 0) ops.push(call(v, 'lv_obj_set_style_radius', [I(node.radius), PART_IND]));
        break;

      case 'lv_arc':
        min = num(node.min, 0); max = num(node.max, 100); val = num(node.value, 0);
        // LVGL 圆弧默认从 135° 顺时针扫到 45°，共 270°，底部留口
        ops.push(call(v, 'lv_arc_set_bg_angles',
          [I(node.arc_start == null ? 135 : node.arc_start),
          I(node.arc_end == null ? 45 : node.arc_end)]));
        ops.push(call(v, 'lv_arc_set_range', [I(min), I(max)]));
        ops.push(call(v, 'lv_arc_set_value', [I(val)]));
        if (node.track_color) ops.push(call(v, 'lv_obj_set_style_arc_color', [COL(node.track_color), PART_MAIN]));
        if (node.ind_color) ops.push(call(v, 'lv_obj_set_style_arc_color', [COL(node.ind_color), PART_IND]));
        /*
         * 旋钮是主题给 KNOB 部件加的样式，指示端那个圆点只有在控件可拖时才该出现。
         * 当仪表盘读数用的时候必须去掉 —— 移掉 KNOB 上的全部样式，圆点就没了。
         */
        if (node.knob_hide) ops.push(call(v, 'lv_obj_remove_style', [EN('NULL'), EN('LV_PART_KNOB')]));
        break;

      case 'lv_arclabel':
        ops.push(call(v, 'lv_arclabel_set_text', [STR(node.text)]));
        if (node.arc_radius != null) ops.push(call(v, 'lv_arclabel_set_radius', [I(node.arc_radius)]));
        if (node.arc_start != null) ops.push(call(v, 'lv_arclabel_set_angle_start', [I(node.arc_start)]));
        if (node.arc_size != null) ops.push(call(v, 'lv_arclabel_set_angle_size', [I(node.arc_size)]));
        if (node.arc_dir) ops.push(call(v, 'lv_arclabel_set_dir', [EN(node.arc_dir)]));
        break;

      case 'lv_spinner':
        ops.push(call(v, 'lv_spinner_set_anim_params',
          [I(node.duration == null ? 1000 : node.duration), I(node.angle_range == null ? 270 : node.angle_range)]));
        if (node.ind_color) ops.push(call(v, 'lv_obj_set_style_arc_color', [COL(node.ind_color), PART_IND]));
        break;

      case 'lv_spinbox':
        ops.push(call(v, 'lv_spinbox_set_range', [I(num(node.min, 0)), I(num(node.max, 999))]));
        ops.push(call(v, 'lv_spinbox_set_value', [I(num(node.value, 0))]));
        if (node.digit_count) {
          ops.push(call(v, 'lv_spinbox_set_digit_format', [I(node.digit_count), I(num(node.dec_point, 0))]));
        }
        if (node.step) ops.push(call(v, 'lv_spinbox_set_step', [I(node.step)]));
        ops.push(call(v, 'lv_spinbox_set_rollover', [BOOL(node.rollover)]));
        /*
         * 默认主题给 spinbox 的 LV_PART_CURSOR 无条件挂了不透明的 primary
         * 背景（lv_theme_default.c 里 bg_color_primary），真机上就是一块
         * 蓝色方块压在数字中间；DOM 画布则从来不画文本光标。
         * 移掉 CURSOR 部件的全部样式，两边才都是「纯数字、无光标」。
         * 和 lv_arc 的 knob_hide 用同一个 API，画布会忽略这条 op。
         */
        ops.push(call(v, 'lv_obj_remove_style', [EN('NULL'), EN('LV_PART_CURSOR')]));
        break;

      /* ---------------- 选项类 ---------------- */

      case 'lv_dropdown':
        ops.push(call(v, 'lv_dropdown_set_options', [STR(node.options)]));
        ops.push(call(v, 'lv_dropdown_set_selected', [I(num(node.selected, 0))]));
        break;

      case 'lv_roller':
        ops.push(call(v, 'lv_roller_set_options',
          [STR(node.options), EN('LV_ROLLER_MODE_NORMAL')]));
        ops.push(call(v, 'lv_roller_set_selected', [I(num(node.selected, 0)), EN('LV_ANIM_OFF')]));
        if (node.visible_rows) {
          ops.push(call(v, 'lv_roller_set_visible_row_count', [I(node.visible_rows)]));
        }
        break;

      case 'lv_textarea':
        ops.push(call(v, 'lv_textarea_set_one_line', [BOOL(node.one_line)]));
        if (node.placeholder) {
          ops.push(call(v, 'lv_textarea_set_placeholder_text', [STR(node.placeholder)]));
        }
        if (node.text) ops.push(call(v, 'lv_textarea_set_text', [STR(node.text)]));
        if (node.max_len) ops.push(call(v, 'lv_textarea_set_max_length', [I(node.max_len)]));
        if (node.password) ops.push(call(v, 'lv_textarea_set_password_mode', [BOOL(true)]));
        break;

      case 'lv_keyboard':
        if (node.kbd_mode) ops.push(call(v, 'lv_keyboard_set_mode', [EN(node.kbd_mode)]));
        ops.push(call(v, 'lv_keyboard_set_popovers', [BOOL(true)]));
        /*
         * 关联的输入框：只有用户显式指定了 target 才发。
         * 发 NULL 是合法的（键盘先建好，业务代码里再 set_textarea）。
         */
        ops.push(call(v, 'lv_keyboard_set_textarea',
          [node.target ? PTR(node.target) : EN('NULL')]));
        break;

      case 'lv_scale':
        if (node.scale_mode) ops.push(call(v, 'lv_scale_set_mode', [EN(node.scale_mode)]));
        ops.push(call(v, 'lv_scale_set_range', [I(num(node.min, 0)), I(num(node.max, 100))]));
        ops.push(call(v, 'lv_scale_set_total_tick_count', [I(num(node.total_tick, 11))]));
        ops.push(call(v, 'lv_scale_set_major_tick_every', [I(num(node.major_every, 5))]));
        ops.push(call(v, 'lv_scale_set_label_show', [BOOL(node.label_show)]));
        if (node.angle_range) ops.push(call(v, 'lv_scale_set_angle_range', [I(node.angle_range)]));
        if (node.rotation != null) ops.push(call(v, 'lv_scale_set_rotation', [I(node.rotation)]));
        break;

      /* ---------------- 指示灯 / 线条 ---------------- */

      case 'lv_led':
        if (node.led_color) ops.push(call(v, 'lv_led_set_color', [COL(node.led_color)]));
        if (node.brightness != null) {
          ops.push(call(v, 'lv_led_set_brightness', [I(node.brightness)]));
        }
        ops.push(call(v, node.led_on === false ? 'lv_led_off' : 'lv_led_on', []));
        break;

      case 'lv_line': {
        var pts = pointList(node.points);
        if (!pts.length) pts = [[0, 0]];
        var ptsSym = v + '_pts';
        ops.push({
          kind: 'static',
          text: 'static const lv_point_precise_t ' + ptsSym + '[] = {' +
            pts.map(function (p) { return '{' + p[0] + ', ' + p[1] + '}'; }).join(', ') + '};'
        });
        ops.push(call(v, 'lv_line_set_points', [PTS(pts, ptsSym), I(pts.length)]));
        ops.push(call(v, 'lv_line_set_y_invert', [BOOL(node.y_invert)]));
        break;
      }

      /* ---------------- 图片类 ---------------- */

      case 'lv_image':
        /*
         * lv_image_set_src 收的是 lv_image_dsc_t 指针，不是名字字符串。
         * 所以这里必须发 `&ui_img_xxx`，而 ui_img_xxx 由 ui_assets.c 提供实体定义。
         * 早期版本发的是裸标识符 img_logo，真机上直接编译失败。
         */
        ops.push(call(v, 'lv_image_set_src', [PTR('&' + assetVar(node.src || 'img_placeholder'))]));
        break;

      case 'lv_imagebutton':
        /*
         * 九宫格：left / mid / right。这里只给 middle —— LVGL 会把 mid 平铺，
         * 对单张图来说是最接近原作的行为。真正做九宫格切片在资源模块里。
         */
        ops.push(call(v, 'lv_imagebutton_set_src', [
          EN('LV_IMAGEBUTTON_STATE_RELEASED'),
          EN('NULL'),
          PTR('&' + assetVar(node.src || 'img_placeholder')),
          EN('NULL')
        ]));
        break;

      case 'lv_gif':
        ops.push(call(v, 'lv_gif_set_src', [PTR('&' + assetVar(node.src || 'img_placeholder'))]));
        break;

      case 'lv_animimg': {
        var cnt = Math.max(1, Math.round(num(node.frames, 1)));
        var frSym = v + '_frames';
        var items = [];
        for (var f = 0; f < cnt; f++) items.push('&' + assetVar(node.src || 'img_placeholder'));
        ops.push({
          kind: 'static',
          text: 'static const void * ' + frSym + '[] = {' + items.join(', ') + '};'
        });
        ops.push(call(v, 'lv_animimg_set_src', [ARR(items, frSym), I(cnt)]));
        ops.push(call(v, 'lv_animimg_set_duration', [I(num(node.duration, 500))]));
        ops.push(call(v, 'lv_animimg_set_repeat_count', [I(0xFFFFFFFF)]));
        ops.push(call(v, 'lv_animimg_start', []));
        break;
      }

      case 'lv_canvas': {
        var cw = Math.max(1, Math.round(num(node.w, 100)));
        var chh = Math.max(1, Math.round(num(node.h, 100)));
        var cbuf = v + '_buf';
        ops.push({
          kind: 'static',
          text: '/* ' + cw + ' x ' + chh + ' RGB565，约 ' +
            Math.round(cw * chh * 2 / 1024) + ' KB RAM */\n' +
            'static uint8_t ' + cbuf + '[' + (cw * chh * 2) + '];'
        });
        ops.push(call(v, 'lv_canvas_set_buffer',
          [PTR(cbuf), I(cw), I(chh), EN('LV_COLOR_FORMAT_RGB565')]));
        ops.push(call(v, 'lv_canvas_fill_bg',
          [COL(node.bg_color || '#1E2430'), EN(node.bg_opa || 'LV_OPA_COVER')]));
        break;
      }

      case 'lv_lottie':
        /*
         * 不假装能生成。Lottie 需要 ThorVG 后端 + JSON 资源，
         * 这两样编辑器都无法凭空造出来，硬编码一个假的 buffer 只会让人
         * 在真机上看到黑框却找不到原因。这里把该做的事写清楚。
         */
        ops.push({
          kind: 'comment',
          text: '/* TODO: Lottie 需要 ThorVG 后端 + JSON 资源，二选一：\n' +
            ' *   lv_lottie_set_buffer(' + v + ', w, h, buf);\n' +
            ' *   lv_lottie_set_src_data(' + v + ', lottie_json, sizeof(lottie_json));\n' +
            ' * 详见 https://docs.lvgl.io/9.5/details/libs/lottie.html */'
        });
        break;

      case 'lv_3dtexture':
        ops.push({
          kind: 'comment',
          text: '/* TODO: 纹理句柄必须来自 GL 后端，例如 \n' +
            ' *   lv_3dtexture_set_src(' + v + ', texture_id);\n' +
            ' * 编辑器无法凭空生成纹理，故此处留空。 */'
        });
        break;

      /* ---------------- 复杂控件 ---------------- */

      case 'lv_chart': {
        ops.push(call(v, 'lv_chart_set_type', [EN(node.chart_type || 'LV_CHART_TYPE_LINE')]));
        ops.push(call(v, 'lv_chart_set_point_count', [I(Math.max(1, num(node.value, 7)))]));
        ops.push(call(v, 'lv_chart_set_div_line_count',
          [I(num(node.div_h, 3)), I(num(node.div_v, 4))]));
        // 9.5 里没有 lv_chart_set_range，是 set_axis_range
        ops.push(call(v, 'lv_chart_set_axis_range',
          [EN('LV_CHART_AXIS_PRIMARY_Y'), I(num(node.min, 0)), I(num(node.max, 80))]));

        var dataArr = str(node.data).split(',').map(function (s) {
          return Math.round(Number(s.trim()) || 0);
        }).filter(function (n) { return isFinite(n); });
        if (!dataArr.length) dataArr = [0];
        var serCount = Math.max(1, Math.round(num(node.series_count, 1)));

        for (var si = 0; si < serCount; si++) {
          var serVar = v + '_ser_' + si;
          ops.push({
            kind: 'create', name: serVar, ctor: 'lv_chart_add_series',
            ret: 'lv_chart_series_t *', parent: v, nodeId: node.id, local: true,
            args: [COL(node.series_color || '#2D7FF9'), EN('LV_CHART_AXIS_PRIMARY_Y')]
          });
          var dSym = serVar + '_data';
          ops.push({
            kind: 'static',
            text: 'static const int32_t ' + dSym + '[] = {' + dataArr.join(', ') + '};'
          });
          ops.push(call(v, 'lv_chart_set_series_values',
            [PTR(serVar), ARR(dataArr, dSym), I(dataArr.length)]));
        }
        ops.push(call(v, 'lv_chart_refresh', []));
        break;
      }

      case 'lv_table': {
        var tbl = grid(node.cells);
        var rCnt = Math.max(1, Math.round(num(node.rows, tbl.length || 1)));
        var cCnt = Math.max(1, Math.round(num(node.cols, (tbl[0] || []).length || 1)));
        ops.push(call(v, 'lv_table_set_column_count', [I(cCnt)]));
        ops.push(call(v, 'lv_table_set_row_count', [I(rCnt)]));
        for (var r = 0; r < rCnt; r++) {
          for (var c = 0; c < cCnt; c++) {
            var cellText = (tbl[r] && tbl[r][c]) || '';
            ops.push(call(v, 'lv_table_set_cell_value', [I(r), I(c), STR(cellText)]));
          }
        }
        break;
      }

      case 'lv_calendar': {
        var td = str(node.today || '2026-12-01').split('-');
        var sm = str(node.shown || '2026-12').split('-');
        ops.push(call(v, 'lv_calendar_set_today_date',
          [I(td[0] || 2026), I(td[1] || 1), I(td[2] || 1)]));
        ops.push(call(v, 'lv_calendar_set_month_shown',
          [I(sm[0] || 2026), I(sm[1] || 1)]));
        ops.push({
          kind: 'static',
          text: 'static const char * ' + v + '_day_names[7] = ' +
            '{"Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"};'
        });
        ops.push(call(v, 'lv_calendar_set_day_names', [PTR(v + '_day_names')]));
        // 头部是独立的子对象，必须建出来才有切换月份的能力
        ops.push({
          kind: 'create', name: v + '_header', ctor: 'lv_calendar_header_arrow_create',
          ret: 'lv_obj_t *', parent: v, nodeId: node.id, local: true
        });
        break;
      }

      case 'lv_buttonmatrix': {
        var rows = grid(node.matrix);
        var flat = [];
        rows.forEach(function (row) { row.forEach(function (t) { flat.push(t); }); });
        if (!flat.length) flat = ['Btn'];
        var mapSym = v + '_map';
        ops.push({
          kind: 'static',
          text: 'static const char * ' + mapSym + '[] = {' +
            flat.map(function (t) { return '"' + String(t).replace(/"/g, '\\"') + '"'; })
              .join(', ') + ', ""};  /* 末尾空串必须有 */'
        });
        ops.push(call(v, 'lv_buttonmatrix_set_map', [ARR(flat, mapSym)]));
        if (node.selected != null) {
          ops.push(call(v, 'lv_buttonmatrix_set_selected_button',
            [I(node.selected === 0xFFFF ? 0xFFFF : num(node.selected, 0))]));
        }
        break;
      }

      case 'lv_list': {
        var listItems = lines(node.items);
        if (node.title) {
          ops.push({
            kind: 'create', name: v + '_title', ctor: 'lv_list_add_text',
            ret: 'lv_obj_t *', parent: v, nodeId: node.id, local: true,
            args: [STR(node.title)]
          });
        }
        listItems.forEach(function (item, i) {
          ops.push({
            kind: 'create', name: v + '_item_' + i, ctor: 'lv_list_add_button',
            ret: 'lv_obj_t *', parent: v, nodeId: node.id, local: true,
            args: [EN('NULL'), STR(item)]
          });
        });
        break;
      }

      case 'lv_msgbox': {
        if (node.title) {
          ops.push({
            kind: 'create', name: v + '_title', ctor: 'lv_msgbox_add_title',
            ret: 'lv_obj_t *', parent: v, nodeId: node.id, local: true,
            args: [STR(node.title)]
          });
        }
        if (node.body) {
          ops.push({
            kind: 'create', name: v + '_text', ctor: 'lv_msgbox_add_text',
            ret: 'lv_obj_t *', parent: v, nodeId: node.id, local: true,
            args: [STR(node.body)]
          });
        }
        lines(str(node.buttons).replace(/,/g, '\n')).forEach(function (b, i) {
          ops.push({
            kind: 'create', name: v + '_btn_' + i, ctor: 'lv_msgbox_add_footer_button',
            ret: 'lv_obj_t *', parent: v, nodeId: node.id, local: true,
            args: [STR(b)]
          });
        });
        // 子控件挂在内容区，不挂在 msgbox 本身
        ops.push({
          kind: 'create', name: v + '_content', ctor: 'lv_msgbox_get_content',
          ret: 'lv_obj_t *', parent: v, nodeId: node.id, local: true
        });
        childParent = v + '_content';
        break;
      }

      case 'lv_spangroup': {
        /*
         * lv_spangroup_add_span 返回 lv_span_t *，不是 lv_obj_t *。
         * 变量类型写错就是编译错误 —— 这也是 manifest 里 ret 字段存在的理由。
         */
        var spanVar = v + '_span_0';
        ops.push({
          kind: 'create', name: spanVar, ctor: 'lv_spangroup_add_span',
          ret: 'lv_span_t *', parent: v, nodeId: node.id, local: true
        });
        ops.push(call(spanVar, 'lv_span_set_text', [STR(node.text)]));
        if (node.span_mode) ops.push(call(v, 'lv_spangroup_set_mode', [EN(node.span_mode)]));
        if (node.overflow) ops.push(call(v, 'lv_spangroup_set_overflow', [EN(node.overflow)]));
        ops.push(call(v, 'lv_spangroup_refresh', []));
        break;
      }

      /* ---------------- 容器与导航 ---------------- */

      case 'lv_menu': {
        /*
         * 菜单是 menu → page → section → cont 四级。
         * 少任何一层，条目就不会显示 —— 这是 LVGL 菜单的固定结构。
         */
        var pageVar = v + '_page';
        var secVar = v + '_section';
        var contVar = v + '_cont';
        ops.push({
          kind: 'create', name: pageVar, ctor: 'lv_menu_page_create',
          ret: 'lv_obj_t *', parent: v, nodeId: node.id, local: true,
          args: [STR(node.title || '页面')]
        });
        ops.push({
          kind: 'create', name: secVar, ctor: 'lv_menu_section_create',
          ret: 'lv_obj_t *', parent: pageVar, nodeId: node.id, local: true
        });
        ops.push(call(v, 'lv_menu_set_page', [PTR(pageVar)]));

        lines(node.items).forEach(function (item, i) {
          ops.push({
            kind: 'create', name: v + '_item_' + i, ctor: 'lv_menu_cont_create',
            ret: 'lv_obj_t *', parent: secVar, nodeId: node.id, local: true
          });
          ops.push({
            kind: 'create', name: v + '_item_' + i + '_label', ctor: 'lv_label_create',
            ret: 'lv_obj_t *', parent: v + '_item_' + i, nodeId: node.id, local: true
          });
          ops.push(call(v + '_item_' + i + '_label', 'lv_label_set_text', [STR(item)]));
          if (node.text_font) {
            ops.push(call(v + '_item_' + i + '_label', 'lv_obj_set_style_text_font',
              [FONT(node.text_font), PART_MAIN]));
          }
          if (node.text_color) {
            ops.push(call(v + '_item_' + i + '_label', 'lv_obj_set_style_text_color',
              [COL(node.text_color), PART_MAIN]));
          }
        });
        childParent = contVar;
        break;
      }

      case 'lv_tabview': {
        var tabs = lines(node.tabs);
        if (!tabs.length) tabs = ['Tab'];
        ops.push(call(v, 'lv_tabview_set_tab_bar_position', [EN(node.tab_pos || 'LV_DIR_TOP')]));
        tabs.forEach(function (t, i) {
          ops.push({
            kind: 'create', name: v + '_tab_' + i, ctor: 'lv_tabview_add_tab',
            ret: 'lv_obj_t *', parent: v, nodeId: node.id, local: true, args: [STR(t)]
          });
        });
        ops.push(call(v, 'lv_tabview_set_active',
          [I(num(node.tab_active, 0)), EN('LV_ANIM_OFF')]));
        // 子控件挂到当前标签页的容器上
        childParent = v + '_tab_' + Math.min(num(node.tab_active, 0), tabs.length - 1);
        break;
      }

      case 'lv_tileview': {
        var tcols = Math.max(1, Math.round(num(node.tile_cols, 1)));
        var trows = Math.max(1, Math.round(num(node.tile_rows, 1)));
        for (var tr = 0; tr < trows; tr++) {
          for (var tc = 0; tc < tcols; tc++) {
            ops.push({
              kind: 'create', name: v + '_tile_' + tc + '_' + tr, ctor: 'lv_tileview_add_tile',
              ret: 'lv_obj_t *', parent: v, nodeId: node.id, local: true,
              args: [I(tc), I(tr), EN('LV_DIR_ALL')]
            });
          }
        }
        childParent = v + '_tile_0_0';
        break;
      }

      case 'lv_win':
        if (node.title) {
          ops.push({
            kind: 'create', name: v + '_title', ctor: 'lv_win_add_title',
            ret: 'lv_obj_t *', parent: v, nodeId: node.id, local: true,
            args: [STR(node.title)]
          });
        }
        ops.push({
          kind: 'create', name: v + '_content', ctor: 'lv_win_get_content',
          ret: 'lv_obj_t *', parent: v, nodeId: node.id, local: true
        });
        childParent = v + '_content';
        break;
    }

    return childParent;
  }

  function emitEvents(node, v, ops) {
    (node.events || []).forEach(function (ev) {
      if (!ev || !ev.cb) return;
      ops.push(call(v, 'lv_obj_add_event_cb', [PTR(ev.cb), EN(ev.trigger || 'LV_EVENT_CLICKED'), EN('NULL')]));
    });
  }

  // ---------------------------------------------------------------- 遍历

  function emitNode(node, parentVar, ops) {
    var w = W()[node.type];
    if (!w) return;
    var v = varName(node);

    ops.push({
      kind: 'create',
      name: v,
      ctor: w.ctor,
      ret: w.ret || 'lv_obj_t *',
      parent: parentVar,
      nodeId: node.id,
      isScreen: !!node.isScreen,
      type: node.type,
      guard: w.guard
    });

    if (node.style) {
      ops.push({ kind: 'addstyle', target: v, styleRef: node.style, nodeId: node.id });
    }

    emitCommon(node, v, ops);
    var childParent = emitSpecific(node, v, ops);
    emitEvents(node, v, ops);

    (node.children || []).forEach(function (c) {
      emitNode(c, childParent, ops);
    });
  }

  function build(doc, screenId) {
    var scr = global.LV.IR.getScreen(doc, screenId);
    var ops = [];
    emitNode(scr.root, null, ops);

    /*
     * target 字段里存的是节点名，但 C 里要的是变量名（ui_keyboard_1）。
     * 这里统一在编译期把名字翻成变量名，免得用户在面板里手填 ui_ 前缀。
     */
    var byName = {};
    (function walk(n) {
      if (n.name) byName[n.name] = varName(n);
      (n.children || []).forEach(walk);
    })(scr.root);
    ops.forEach(function (op) {
      if (op.kind !== 'call' || op.fn !== 'lv_keyboard_set_textarea') return;
      var a = op.args[0];
      if (a && a.t === 'var' && byName[a.v]) a.v = byName[a.v];
    });

    return ops;
  }

  /** 收集文档里所有用到的共享样式（按名排序，保证输出稳定） */
  function usedStyles(doc) {
    var used = {};
    doc.screens.forEach(function (s) {
      (function walk(n) {
        if (n.style && doc.styles && doc.styles[n.style]) used[n.style] = true;
        (n.children || []).forEach(walk);
      })(s.root);
    });
    return Object.keys(used).sort();
  }

  /** 收集所有事件回调，供 ui_events.c 生成空实现 */
  function collectEvents(doc) {
    var out = [];
    doc.screens.forEach(function (s) {
      (function walk(n) {
        (n.events || []).forEach(function (ev) {
          if (ev && ev.cb) out.push({ cb: ev.cb, trigger: ev.trigger, node: n.name, screen: s.name });
        });
        (n.children || []).forEach(walk);
      })(s.root);
    });
    return out;
  }

  /** 收集文档里所有被引用的图片资源（按名排序，保证输出稳定） */
  function usedAssets(doc) {
    var used = {};
    var IMG = {
      lv_image: 1, lv_imagebutton: 1, lv_gif: 1, lv_animimg: 1
    };
    doc.screens.forEach(function (s) {
      (function walk(n) {
        if (IMG[n.type] && n.src) used[n.src] = true;
        /* 任意对象的背景图也引用资源：不收集的话 ui.h 少声明，编译必挂 */
        if (n.bg_image_src) used[n.bg_image_src] = true;
        (n.children || []).forEach(walk);
      })(s.root);
    });
    if (doc.styles) {
      Object.keys(doc.styles).forEach(function (name) {
        if (doc.styles[name] && doc.styles[name].bg_image_src) used[doc.styles[name].bg_image_src] = true;
      });
    }
    return Object.keys(used).sort();
  }

  /** 收集文档里所有控件类型，供 README / 统计用 */
  function usedTypes(doc) {
    var t = {};
    doc.screens.forEach(function (s) {
      (function walk(n) {
        t[n.type] = (t[n.type] || 0) + 1;
        (n.children || []).forEach(walk);
      })(s.root);
    });
    return t;
  }

  // ---------------------------------------------------------------- 文本视图

  /**
   * 字体引用。
   *
   * LVGL 内置的 montserrat 是纯西文字体，一个汉字都没有——在真机上写
   * `lv_label_set_text(obj, "设备状态")` 得到的是四个豆腐块。
   * 这件事只有真跑起来才看得见：DOM 画布用的是系统字体，中文一直是好的。
   *
   * 所以字体值分两种写法：
   *   '14' / '16' / '20'  → montserrat（西文）
   *   'cjk14' / 'cjk16'   → 思源黑体简体，含 1338 个常用汉字
   */
  function fontRef(v) {
    var m = /^cjk(\d+)$/.exec(String(v));
    if (m) return '&ui_font_cjk' + m[1];
    return '&lv_font_montserrat_' + v;
  }

  /** 文本里有没有汉字（含全角标点） */
  function hasCJK(s) {
    return /[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uff00-\uffef]/.test(String(s || ''));
  }

  function describeArg(a) {
    if (a.t === 'color') return 'lv_color_hex(0x' + String(a.v).replace('#', '').toUpperCase() + ')';
    if (a.t === 'font') return fontRef(a.v);
    if (a.t === 'str') return '"' + String(a.v).replace(/"/g, '\\"') + '"';
    if (a.t === 'bool') return a.v ? 'true' : 'false';
    if (a.t === 'arr' || a.t === 'pts') return a.c;
    return String(a.v);
  }

  function toText(ops) {
    return ops.map(function (op) {
      if (op.kind === 'create') {
        var args = [op.parent || 'NULL'];
        (op.args || []).forEach(function (a) { args.push(describeArg(a)); });
        return op.name + ' = ' + op.ctor + '(' + args.join(', ') + ')';
      }
      if (op.kind === 'static') return op.text;
      if (op.kind === 'comment') return op.text;
      if (op.kind === 'addstyle') {
        return 'lv_obj_add_style(' + op.target + ', &' + styleVar(op.styleRef) + ', 0)';
      }
      return op.fn + '(' + [op.target].concat(op.args.map(describeArg)).join(', ') + ')';
    }).join('\n');
  }

  global.LV.Commands = {
    build: build,
    toText: toText,
    varName: varName,
    styleVar: styleVar,
    assetVar: assetVar,
    styleDefCalls: styleDefCalls,
    styleObjCalls: styleObjCalls,
    STYLE_PROPS: STYLE_PROPS,
    usedStyles: usedStyles,
    usedAssets: usedAssets,
    usedTypes: usedTypes,
    collectEvents: collectEvents,
    fontRef: fontRef,
    hasCJK: hasCJK,
    OPA_MAP: OPA_MAP
  };
})(window);

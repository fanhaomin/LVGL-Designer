/**
 * manifest.js —— 控件清单（LVGL 9.5 全量）
 *
 * 分界线很清楚：
 *
 *   样式属性（132 个）→ 由 props.gen.js 提供，从 LVGL 9.5 头文件得到，
 *                       属性名与 lv_obj_set_style_<name> 同名，不要在这里重复定义。
 *
 *   控件专属字段 → 写在这里。它们是控件自己的 API，不是公共 Style。
 *
 * ★ 本表的每一个 ctor / setter 都对着 release/v9.5 的真实头文件核过 ★
 *   几处容易写错的（记在这里，避免以后再踩）：
 *     - 头文件叫 lv_animimage.h，但函数是 lv_animimg_create
 *     - lv_buttonmatrix_create（v8 的 lv_btnmatrix 已废）
 *     - lv_imagebutton_create（v8 的 lv_imgbtn 已废）
 *     - lv_chart_set_range 不存在，是 lv_chart_set_axis_range
 *     - lv_roller_set_options 是三个参数（带 mode）
 *     - lv_spinner_create / lv_tabview_create / lv_win_create 都没有尺寸/时间参数
 *
 * ret：C 侧变量类型。不是所有 create 都返回 lv_obj_t ——
 *      lv_spangroup_add_span 返回 lv_span_t *，lv_chart_add_series 返回
 *      lv_chart_series_t *，这两个一旦声明成 lv_obj_t * 就编译不过。
 */
(function (global) {
  'use strict';

  /**
   * 控件专属字段的编辑器定义。
   * 样式属性不在这里——它们的类型来自 props.gen.js 的 kind。
   *
   * type 取值：number / text / textarea / checkbox / color / asset / select / points / node
   */
  var FIELDS = {
    x: { label: 'X', type: 'number', unit: 'px' },
    y: { label: 'Y', type: 'number', unit: 'px' },
    w: { label: '宽', type: 'number', unit: 'px', min: 1 },
    h: { label: '高', type: 'number', unit: 'px', min: 1 },

    text: { label: '文本', type: 'text' },
    placeholder: { label: '占位文本', type: 'text' },

    min: { label: '最小值', type: 'number' },
    max: { label: '最大值', type: 'number' },
    value: { label: '当前值', type: 'number' },

    checked: { label: '选中', type: 'checkbox' },

    src: { label: '图片资源', type: 'asset' },

    /* 「别名」：不是 LVGL 属性名，而是编辑器给某个部件上色的入口 */
    track_color: { label: '轨道色', type: 'color' },
    ind_color: { label: '指示条色', type: 'color' },
    knob_color: { label: '旋钮色', type: 'color' },

    /* ---- 文本类控件 ---- */
    one_line: { label: '单行', type: 'checkbox' },
    password: { label: '密码模式', type: 'checkbox' },
    max_len: { label: '最大长度', type: 'number' },

    /* ---- 选项类控件 ---- */
    options: { label: '选项（每行一个）', type: 'textarea' },
    selected: { label: '选中项', type: 'number' },

    /* ---- 数字输入 ---- */
    digit_count: { label: '位数', type: 'number' },
    dec_point: { label: '小数点位置', type: 'number' },
    step: { label: '步长', type: 'number' },
    rollover: { label: '循环', type: 'checkbox' },

    /* ---- 文本长模式 ---- */
    long_mode: { label: '长文本模式', type: 'text' },

    /* ---- 圆弧 / 弧形文字 ---- */
    arc_start: { label: '起始角度', type: 'number' },
    arc_end: { label: '结束角度', type: 'number' },
    arc_size: { label: '角度大小', type: 'number' },
    arc_radius: { label: '半径', type: 'number' },
    arc_dir: { label: '方向', type: 'text' },
    knob_hide: { label: '隐藏旋钮', type: 'checkbox' },

    /* ---- LED ---- */
    led_color: { label: '颜色', type: 'color' },

    /* ---- 滚轮 ---- */
    visible_rows: { label: '可见行数', type: 'number' },

    /* ---- 键盘 / 刻度 / 富文本 ---- */
    kbd_mode: { label: '键盘模式', type: 'text' },
    scale_mode: { label: '刻度模式', type: 'text' },
    span_mode: { label: '排版模式', type: 'text' },
    overflow: { label: '溢出处理', type: 'text' },
    target: { label: '关联对象', type: 'node' },

    /* ---- 旋转 / 刻度 ---- */
    total_tick: { label: '刻度总数', type: 'number' },
    major_every: { label: '主刻度间隔', type: 'number' },
    angle_range: { label: '角度范围', type: 'number' },
    rotation: { label: '旋转', type: 'number' },
    label_show: { label: '显示刻度文字', type: 'checkbox' },

    /* ---- 表格 / 矩阵 ---- */
    rows: { label: '行数', type: 'number' },
    cols: { label: '列数', type: 'number' },
    cells: { label: '单元格（行用换行，列用 | 分隔）', type: 'textarea' },
    matrix: { label: '按钮（行用换行，| 分隔）', type: 'textarea' },

    /* ---- 列表 / 菜单 ---- */
    items: { label: '条目（每行一个）', type: 'textarea' },

    /* ---- 图表 ---- */
    chart_type: { label: '图表类型', type: 'text' },
    series_count: { label: '系列数', type: 'number' },
    series_color: { label: '系列颜色', type: 'color' },
    data: { label: '数据（逗号分隔）', type: 'text' },
    div_h: { label: '水平网格', type: 'number' },
    div_v: { label: '垂直网格', type: 'number' },

    /* ---- 容器与导航 ---- */
    title: { label: '标题', type: 'text' },
    body: { label: '正文', type: 'text' },
    buttons: { label: '按钮（逗号分隔）', type: 'text' },
    tabs: { label: '标签页（每行一个）', type: 'textarea' },
    tab_active: { label: '当前标签', type: 'number' },
    tab_pos: { label: '标签栏位置', type: 'text' },
    tile_cols: { label: '列数', type: 'number' },
    tile_rows: { label: '行数', type: 'number' },

    /* ---- 日期 ---- */
    today: { label: '今天（YYYY-MM-DD）', type: 'text' },
    shown: { label: '显示月份（YYYY-MM）', type: 'text' },

    /* ---- 线条 ---- */
    points: { label: '坐标点（x,y 空格分隔）', type: 'points' },
    y_invert: { label: 'Y 轴反向', type: 'checkbox' },

    /* ---- LED / 动画 ---- */
    brightness: { label: '亮度', type: 'number' },
    led_on: { label: '点亮', type: 'checkbox' },
    duration: { label: '帧间隔 (ms)', type: 'number' },
    frames: { label: '帧数', type: 'number' }
  };

  /** 布局四件套，固定显示在最前 */
  var LAYOUT_FIELDS = ['x', 'y', 'w', 'h'];

  /** 控件库分组 */
  var CATEGORIES = [
    { id: 'basic', label: '基础' },
    { id: 'input', label: '数值与输入' },
    { id: 'complex', label: '复杂控件' },
    { id: 'container', label: '容器与导航' },
    { id: 'media', label: '多媒体' }
  ];

  /**
   * 控件词表。
   *
   * fixed: true  → 有固定尺寸，可 set_size
   * fixed: false → 尺寸由内容撑开（如 lv_label），只调位置
   *
   * fields 只是推荐集，不是白名单。
   * needs: 需要 lv_conf.h 打开对应宏，面板上会提示。
   */
  var WIDGETS = {
    /* ============================ 基础 ============================ */

    lv_obj: {
      label: '容器', glyph: '▢', ctor: 'lv_obj_create', cat: 'basic',
      fixed: true, acceptChildren: true, size: [180, 120],
      fields: ['bg_color', 'bg_opa', 'radius', 'border_width', 'border_color', 'pad_all'],
      init: { w: 180, h: 120, bg_color: '#1E2430', bg_opa: 'LV_OPA_COVER', radius: 10, pad_all: 10 }
    },

    lv_button: {
      label: '按钮', glyph: '⬭', ctor: 'lv_button_create', cat: 'basic',
      /* LVGL 里 button 技术上能挂子对象，但设计器把它当叶子：它的文字由 text 属性托管，
         如果在里面再塞控件，画布上只会叠在文字上，用户也会以为没加进去。 */
      fixed: true, acceptChildren: false, size: [120, 44],
      fields: ['text', 'bg_color', 'bg_opa', 'radius', 'border_width', 'border_color',
        'shadow_width', 'text_color', 'text_font'],
      init: {
        w: 120, h: 44, bg_color: '#2D7FF9', bg_opa: 'LV_OPA_COVER', radius: 8,
        text: '确认', text_color: '#FFFFFF', text_font: 'cjk16'
      }
    },

    lv_label: {
      label: '文本', glyph: 'T', ctor: 'lv_label_create', cat: 'basic',
      fixed: false, acceptChildren: false, size: [64, 22],
      fields: ['text', 'text_color', 'text_font', 'long_mode'],
      init: { text: '文本', text_color: '#E8EAED', text_font: 'cjk16' }
    },

    lv_image: {
      label: '图片', glyph: '▣', ctor: 'lv_image_create', cat: 'basic',
      fixed: true, acceptChildren: false, size: [64, 64],
      fields: ['src', 'image_opa', 'image_recolor', 'image_recolor_opa'],
      init: { w: 64, h: 64, src: 'img_logo' }
    },

    lv_imagebutton: {
      label: '图片按钮', glyph: '🖼', ctor: 'lv_imagebutton_create', cat: 'basic',
      fixed: true, acceptChildren: false, size: [64, 48],
      fields: ['src', 'checked'],
      note: '中段图用 middle 位（会被平铺）；九宫格切片需在 ui_events.c 里补 left/right。',
      init: { w: 64, h: 48, src: 'img_logo' }
    },

    lv_line: {
      label: '线条', glyph: '╱', ctor: 'lv_line_create', cat: 'basic',
      fixed: true, acceptChildren: false, size: [100, 60],
      fields: ['points', 'y_invert', 'line_width', 'line_color', 'line_opa', 'line_rounded'],
      note: '坐标点会生成 static lv_point_precise_t 数组，lv_line_set_points 只保存地址。',
      init: { w: 100, h: 60, points: '0,50 30,20 60,35 100,0', line_width: 3, line_color: '#2D7FF9' }
    },

    lv_led: {
      label: 'LED', glyph: '●', ctor: 'lv_led_create', cat: 'basic',
      fixed: true, acceptChildren: false, size: [24, 24],
      fields: ['led_color', 'brightness', 'led_on'],
      init: { w: 24, h: 24, led_color: '#34C759', brightness: 255, led_on: true }
    },

    lv_checkbox: {
      label: '复选', glyph: '☑', ctor: 'lv_checkbox_create', cat: 'basic',
      fixed: false, acceptChildren: false, size: [90, 22],
      fields: ['text', 'text_color', 'text_font', 'checked'],
      init: { text: '启用', text_color: '#E8EAED', text_font: 'cjk16', checked: false }
    },

    lv_switch: {
      label: '开关', glyph: '◑', ctor: 'lv_switch_create', cat: 'basic',
      fixed: true, acceptChildren: false, size: [52, 28],
      fields: ['track_color', 'ind_color', 'checked'],
      init: { w: 52, h: 28, track_color: '#333A46', ind_color: '#2D7FF9', checked: true }
    },

    /* ============================ 数值与输入 ============================ */

    lv_arc: {
      label: '圆弧', glyph: '◜', ctor: 'lv_arc_create', cat: 'input',
      fixed: true, acceptChildren: false, size: [90, 90],
      fields: ['track_color', 'ind_color', 'arc_width', 'min', 'max', 'value', 'arc_start', 'arc_end', 'knob_hide'],
      note: '当作仪表盘读数用就打开"隐藏旋钮"——LVGL 默认会在指示端画一个圆钮，交互控件才对。',
      init: { w: 90, h: 90, track_color: '#333A46', ind_color: '#FF9F0A', min: 0, max: 100, value: 70 }
    },

    lv_arclabel: {
      label: '弧形文字', glyph: '◠', ctor: 'lv_arclabel_create', cat: 'input',
      fixed: true, acceptChildren: false, size: [120, 120],
      fields: ['text', 'text_color', 'text_font', 'arc_radius', 'arc_start', 'arc_size', 'arc_dir'],
      needs: 'LV_USE_ARCLABEL',
      init: {
        w: 120, h: 120, text: 'ARC LABEL', text_color: '#E8EAED', text_font: 'cjk16',
        arc_radius: 50, arc_start: 0, arc_size: 360, arc_dir: 'LV_ARCLABEL_DIR_CLOCKWISE'
      }
    },

    lv_bar: {
      label: '进度条', glyph: '▬', ctor: 'lv_bar_create', cat: 'input',
      fixed: true, acceptChildren: false, size: [160, 12],
      fields: ['track_color', 'ind_color', 'radius', 'min', 'max', 'value'],
      init: { w: 160, h: 12, track_color: '#333A46', ind_color: '#34C759', radius: 6, min: 0, max: 100, value: 65 }
    },

    lv_slider: {
      label: '滑块', glyph: '—', ctor: 'lv_slider_create', cat: 'input',
      fixed: true, acceptChildren: false, size: [160, 12],
      fields: ['track_color', 'ind_color', 'knob_color', 'radius', 'min', 'max', 'value'],
      init: { w: 160, h: 12, track_color: '#333A46', ind_color: '#2D7FF9', radius: 6, min: 0, max: 100, value: 50 }
    },

    lv_spinbox: {
      label: '数字框', glyph: '⇅', ctor: 'lv_spinbox_create', cat: 'input',
      fixed: true, acceptChildren: false, size: [120, 40],
      fields: ['min', 'max', 'value', 'digit_count', 'dec_point', 'step', 'rollover', 'text_font'],
      needs: 'LV_USE_SPINBOX（依赖 TEXTAREA）',
      init: {
        w: 120, h: 40, min: 0, max: 999, value: 120, digit_count: 4, dec_point: 0, step: 1,
        rollover: false, text_font: 'cjk16'
      }
    },

    lv_spinner: {
      label: '加载环', glyph: '◌', ctor: 'lv_spinner_create', cat: 'input',
      fixed: true, acceptChildren: false, size: [60, 60],
      fields: ['ind_color', 'duration', 'angle_range', 'arc_width'],
      needs: 'LV_USE_SPINNER（依赖 ARC）',
      init: { w: 60, h: 60, ind_color: '#2D7FF9', duration: 1000, angle_range: 270, arc_width: 6 }
    },

    lv_dropdown: {
      label: '下拉框', glyph: '▾', ctor: 'lv_dropdown_create', cat: 'input',
      fixed: true, acceptChildren: false, size: [140, 40],
      fields: ['options', 'selected', 'text_color', 'text_font', 'bg_color', 'border_width', 'radius'],
      init: {
        w: 140, h: 40, options: '选项一\n选项二\n选项三', selected: 0,
        text_color: '#E8EAED', text_font: 'cjk16', bg_color: '#1E2430', radius: 6, border_width: 1
      }
    },

    lv_roller: {
      label: '滚轮', glyph: '☰', ctor: 'lv_roller_create', cat: 'input',
      fixed: true, acceptChildren: false, size: [120, 84],
      fields: ['options', 'selected', 'visible_rows', 'text_color', 'text_font'],
      init: {
        w: 120, h: 84, options: '一月\n二月\n三月\n四月\n五月', selected: 0,
        visible_rows: 3, text_color: '#E8EAED', text_font: 'cjk16'
      }
    },

    lv_textarea: {
      label: '输入框', glyph: '▤', ctor: 'lv_textarea_create', cat: 'input',
      fixed: true, acceptChildren: false, size: [160, 44],
      fields: ['text', 'placeholder', 'one_line', 'password', 'max_len',
        'text_color', 'text_font', 'bg_color', 'radius', 'border_width'],
      init: {
        w: 160, h: 44, text: '', placeholder: '请输入…', one_line: true, password: false,
        text_color: '#E8EAED', text_font: 'cjk16', bg_color: '#1E2430', radius: 6, border_width: 1
      }
    },

    lv_keyboard: {
      label: '键盘', glyph: '⌨', ctor: 'lv_keyboard_create', cat: 'input',
      fixed: true, acceptChildren: false, size: [300, 140],
      fields: ['kbd_mode', 'target', 'bg_color'],
      needs: 'LV_USE_KEYBOARD（依赖 BUTTONMATRIX）',
      note: '默认不自动弹出，需要业务代码在 LV_EVENT_FOCUSED 时 lv_obj_remove_flag(kb, LV_OBJ_FLAG_HIDDEN)。',
      init: { w: 300, h: 140, kbd_mode: 'LV_KEYBOARD_MODE_TEXT_LOWER', bg_color: '#1E2430' }
    },

    lv_scale: {
      label: '刻度', glyph: '⌇', ctor: 'lv_scale_create', cat: 'input',
      fixed: true, acceptChildren: false, size: [140, 60],
      fields: ['scale_mode', 'min', 'max', 'total_tick', 'major_every', 'label_show',
        'angle_range', 'rotation', 'line_color', 'text_color', 'text_font'],
      needs: 'LV_USE_SCALE',
      init: {
        w: 140, h: 60, scale_mode: 'LV_SCALE_MODE_HORIZONTAL_BOTTOM', min: 0, max: 100,
        total_tick: 11, major_every: 5, label_show: true, angle_range: 270, rotation: 135,
        line_color: '#8FA3BF', text_color: '#C9D1DC', text_font: 'cjk14'
      }
    },

    /* ============================ 复杂控件 ============================ */

    lv_chart: {
      label: '图表', glyph: '📈', ctor: 'lv_chart_create', cat: 'complex',
      fixed: true, acceptChildren: false, size: [200, 120],
      fields: ['chart_type', 'series_count', 'series_color', 'data', 'div_h', 'div_v',
        'min', 'max', 'border_width', 'radius', 'pad_all'],
      needs: 'LV_USE_CHART',
      note: '数据会生成 static 数组；LVGL 9.5 的范围 API 是 lv_chart_set_axis_range，不是 set_range。',
      init: {
        w: 200, h: 120, chart_type: 'LV_CHART_TYPE_LINE', series_count: 1,
        series_color: '#2D7FF9', data: '10,32,18,45,28,60,40', div_h: 3, div_v: 4,
        min: 0, max: 80, border_width: 1, radius: 8, pad_all: 8
      }
    },

    lv_table: {
      label: '表格', glyph: '▦', ctor: 'lv_table_create', cat: 'complex',
      fixed: true, acceptChildren: false, size: [200, 120],
      fields: ['rows', 'cols', 'cells', 'text_color', 'text_font'],
      needs: 'LV_USE_TABLE（依赖 LABEL）',
      init: {
        w: 200, h: 120, rows: 3, cols: 3,
        cells: '名称|数值|状态\n温度|26.4|正常\n湿度|58|正常',
        text_color: '#E8EAED', text_font: 'cjk14'
      }
    },

    lv_calendar: {
      label: '日历', glyph: '📅', ctor: 'lv_calendar_create', cat: 'complex',
      fixed: true, acceptChildren: false, size: [200, 200],
      fields: ['today', 'shown', 'text_color', 'text_font', 'bg_color'],
      needs: 'LV_USE_CALENDAR',
      init: {
        w: 200, h: 200, today: '2026-12-01', shown: '2026-12',
        text_color: '#E8EAED', text_font: 'cjk14', bg_color: '#1E2430'
      }
    },

    lv_buttonmatrix: {
      label: '按钮矩阵', glyph: '▩', ctor: 'lv_buttonmatrix_create', cat: 'complex',
      fixed: true, acceptChildren: false, size: [200, 120],
      fields: ['matrix', 'selected', 'text_color', 'text_font'],
      needs: 'LV_USE_BUTTONMATRIX',
      init: {
        w: 200, h: 120, matrix: '1|2|3\n4|5|6\n7|8|9', selected: 0xFFFF,
        text_color: '#E8EAED', text_font: 'cjk16'
      }
    },

    lv_list: {
      label: '列表', glyph: '≡', ctor: 'lv_list_create', cat: 'complex',
      fixed: true, acceptChildren: true, size: [160, 140],
      fields: ['items', 'title', 'text_color', 'text_font', 'bg_color'],
      needs: 'LV_USE_LIST（依赖 FLEX）',
      note: '每个条目是一次 lv_list_add_text / lv_list_add_button，返回新的子对象。',
      init: {
        w: 160, h: 140, items: 'Wi-Fi\n蓝牙\n显示', title: '设置',
        text_color: '#E8EAED', text_font: 'cjk16', bg_color: '#1E2430'
      }
    },

    lv_msgbox: {
      label: '消息框', glyph: '💬', ctor: 'lv_msgbox_create', cat: 'complex',
      /* 子控件会被 addWidget 挂到 msgbox 的 content 容器里，所以这里放开 */
      fixed: true, acceptChildren: true, size: [240, 140],
      fields: ['title', 'body', 'buttons', 'text_color', 'text_font', 'bg_color', 'radius'],
      needs: 'LV_USE_MSGBOX',
      init: {
        w: 240, h: 140, title: '提示', body: '确定要开始采集吗？', buttons: '取消,确定',
        text_color: '#E8EAED', text_font: 'cjk16', bg_color: '#262C38', radius: 10
      }
    },

    lv_spangroup: {
      label: '富文本', glyph: '𝑆', ctor: 'lv_spangroup_create', cat: 'complex',
      fixed: true, acceptChildren: false, size: [160, 40],
      fields: ['text', 'span_mode', 'overflow', 'text_color', 'text_font'],
      needs: 'LV_USE_SPAN',
      note: 'lv_spangroup_add_span 返回 lv_span_t *，不是 lv_obj_t * —— 声明类型写错就编译不过。',
      init: {
        w: 160, h: 40, text: '混合样式文本', span_mode: 'LV_SPAN_MODE_BREAK',
        overflow: 'LV_SPAN_OVERFLOW_ELLIPSIS', text_color: '#E8EAED', text_font: 'cjk16'
      }
    },

    /* ============================ 容器与导航 ============================ */

    lv_menu: {
      label: '菜单', glyph: '☰', ctor: 'lv_menu_create', cat: 'container',
      /* 子控件会挂到 menu 的 page cont 上 */
      fixed: true, acceptChildren: true, size: [220, 180],
      fields: ['title', 'items', 'text_color', 'text_font', 'bg_color'],
      needs: 'LV_USE_MENU（依赖 FLEX）',
      note: '菜单是 menu → page → section → cont 四级结构，生成器会自动铺好这四层。',
      init: {
        w: 220, h: 180, title: '主菜单', items: '常规\n网络\n关于',
        text_color: '#E8EAED', text_font: 'cjk16', bg_color: '#1E2430'
      }
    },

    lv_tabview: {
      label: '标签页', glyph: '⊟', ctor: 'lv_tabview_create', cat: 'container',
      fixed: true, acceptChildren: true, size: [240, 160],
      fields: ['tabs', 'tab_active', 'tab_pos', 'text_color', 'text_font', 'bg_color'],
      needs: 'LV_USE_TABVIEW',
      note: 'lv_tabview_create 在 9.5 里没有尺寸参数；add_tab 返回该页容器，子控件应挂到它上面。',
      init: {
        w: 240, h: 160, tabs: '首页\n设置\n关于', tab_active: 0, tab_pos: 'LV_DIR_TOP',
        text_color: '#E8EAED', text_font: 'cjk14', bg_color: '#1E2430'
      }
    },

    lv_tileview: {
      label: '磁贴视图', glyph: '⊞', ctor: 'lv_tileview_create', cat: 'container',
      fixed: true, acceptChildren: true, size: [220, 160],
      fields: ['tile_cols', 'tile_rows', 'text_color', 'bg_color'],
      needs: 'LV_USE_TILEVIEW',
      init: { w: 220, h: 160, tile_cols: 2, tile_rows: 1, text_color: '#C9D1DC', bg_color: '#1E2430' }
    },

    lv_win: {
      label: '窗口', glyph: '▭', ctor: 'lv_win_create', cat: 'container',
      fixed: true, acceptChildren: true, size: [240, 160],
      fields: ['title', 'text_color', 'text_font', 'bg_color', 'radius'],
      needs: 'LV_USE_WIN',
      init: {
        w: 240, h: 160, title: '窗口', text_color: '#E8EAED', text_font: 'cjk16',
        bg_color: '#1E2430', radius: 8
      }
    },

    /* ============================ 多媒体 ============================ */

    lv_gif: {
      label: 'GIF', glyph: '◍', ctor: 'lv_gif_create', cat: 'media',
      fixed: true, acceptChildren: false, size: [64, 64],
      fields: ['src'],
      needs: 'LV_USE_GIF',
      note: 'lv_gif_set_src 收 &ui_img_xxx（含有 GIF 原始字节的 lv_image_dsc_t），或文件系统路径。',
      init: { w: 64, h: 64, src: 'img_logo' }
    },

    lv_animimg: {
      label: '帧动画', glyph: '🎞', ctor: 'lv_animimg_create', cat: 'media',
      fixed: true, acceptChildren: false, size: [64, 64],
      fields: ['src', 'frames', 'duration'],
      needs: 'LV_USE_ANIMIMG',
      note: '头文件名是 lv_animimage.h，但函数是 lv_animimg_*。帧数组会生成 static const void * 数组。',
      init: { w: 64, h: 64, src: 'img_logo', frames: 1, duration: 500 }
    },

    lv_canvas: {
      label: '画布', glyph: '▨', ctor: 'lv_canvas_create', cat: 'media',
      fixed: true, acceptChildren: false, size: [100, 100],
      fields: ['bg_color', 'bg_opa'],
      needs: 'LV_USE_CANVAS',
      note: '会生成 static 缓冲区（w×h×2 字节），100×100 约占 20 KB RAM。',
      init: { w: 100, h: 100, bg_color: '#1E2430', bg_opa: 'LV_OPA_COVER' }
    },

    lv_lottie: {
      label: 'Lottie', glyph: '◈', ctor: 'lv_lottie_create', cat: 'media', guard: 'LV_USE_LOTTIE',
      fixed: true, acceptChildren: false, size: [100, 100],
      fields: ['duration'],
      needs: 'LV_USE_LOTTIE + LV_USE_THORVG',
      note: '需要 ThorVG 后端与 JSON 资源，生成器只负责建对象并留 TODO —— 不假装能凭空跑。',
      init: { w: 100, h: 100, duration: 1000 }
    },

    lv_3dtexture: {
      label: '3D 纹理', glyph: '◫', ctor: 'lv_3dtexture_create', cat: 'media', guard: 'LV_USE_3DTEXTURE',
      fixed: true, acceptChildren: false, size: [100, 100],
      fields: [],
      needs: 'LV_USE_3DTEXTURE + OpenGL 后端',
      note: '纹理句柄来自 GL 后端，编辑器无法凭空生成，只建对象并留 TODO。',
      init: { w: 100, h: 100 }
    }
  };


  /**
   * 控件 → 图标。
   *
   * 图标画在 index.html 的 <symbol> 精灵里，全部 24×24 线性描边、
   * 统一 1.7 的线宽和圆头端点。原来每个控件配一个 Unicode 字符
   * （⬭ ▣ ◜ ▤ …），字重、基线、可见范围全靠字体说话，混在一起
   * 既不是一个体系，换个系统还会掉字形 —— 这是必须换掉的。
   */
  var WICON = {
    lv_obj: 'w-obj',
    lv_button: 'w-button',
    lv_label: 'w-label',
    lv_image: 'w-image',
    lv_imagebutton: 'w-imagebutton',
    lv_line: 'w-line',
    lv_led: 'w-led',
    lv_checkbox: 'w-checkbox',
    lv_switch: 'w-switch',
    lv_arc: 'w-arc',
    lv_arclabel: 'w-arclabel',
    lv_bar: 'w-bar',
    lv_slider: 'w-slider',
    lv_spinbox: 'w-spinbox',
    lv_spinner: 'w-spinner',
    lv_dropdown: 'w-dropdown',
    lv_roller: 'w-roller',
    lv_textarea: 'w-textarea',
    lv_keyboard: 'w-keyboard',
    lv_scale: 'w-scale',
    lv_chart: 'w-chart',
    lv_table: 'w-table',
    lv_calendar: 'w-calendar',
    lv_buttonmatrix: 'w-buttonmatrix',
    lv_list: 'w-list',
    lv_msgbox: 'w-msgbox',
    lv_spangroup: 'w-spangroup',
    lv_menu: 'w-menu',
    lv_tabview: 'w-tabview',
    lv_tileview: 'w-tileview',
    lv_win: 'w-win',
    lv_gif: 'w-gif',
    lv_animimg: 'w-animimg',
    lv_canvas: 'w-canvas',
    lv_lottie: 'w-lottie',
    lv_3dtexture: 'w-3dtexture'
  };

  global.LV = global.LV || {};
  global.LV.FIELDS = FIELDS;
  global.LV.LAYOUT_FIELDS = LAYOUT_FIELDS;
  global.LV.WIDGETS = WIDGETS;
  global.LV.CATEGORIES = CATEGORIES;
  global.LV.WICON = WICON;
})(window);

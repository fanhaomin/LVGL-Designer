/**
 * preview.js — 调用序列的"运行期"消费者
 *
 * 它把 commands.js 产出的 ops 逐条执行到一个 DOM 上。
 * 注意：这里没有任何"从设计数据推导样式"的逻辑，只有"这个调用应该产生什么视觉效果"。
 * 换句话说，它和 codegen.js 一样是在实现 lv_xxx() 的语义，而不是在实现设计器。
 *
 * 将来接入真 LVGL：把 execute() 换成调用 WASM 里同名函数即可，
 * ops 结构和 commands.js 都不需要改。
 */
(function (global) {
  'use strict';

  /*
   * LVGL 的不透明度有两套写法：LV_OPA_NN 百分比常量，和 0~255 的裸数值。
   * 早先这里只手写了 5 档，别的档位一律当 null 处理 —— 于是设计稿里写
   * LV_OPA_30，画布上当 100% 画，真机上却是 30%，两边对不上还没人发现。
   * 现在统一走这里解析，认得多少档就是多少档。
   */
  function opaOf(v) {
    if (typeof v === 'number') return Math.max(0, Math.min(1, v / 255));
    var s = String(v == null ? '' : v).trim();
    if (s === 'LV_OPA_COVER' || s === 'LV_OPA_MAX') return 1;
    if (s === 'LV_OPA_TRANSP') return 0;
    var m = /^LV_OPA_(\d+)$/.exec(s);
    if (m) return Math.max(0, Math.min(1, Number(m[1]) / 100));
    var n = Number(s);
    return isFinite(n) ? Math.max(0, Math.min(1, n / 255)) : 1;
  }
  var OPA = { get LV_OPA_COVER() { return 1; }, get LV_OPA_TRANSP() { return 0; } };

  function hexToRgb(hex) {
    var h = String(hex || '#000000').replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    return [
      parseInt(h.slice(0, 2), 16) || 0,
      parseInt(h.slice(2, 4), 16) || 0,
      parseInt(h.slice(4, 6), 16) || 0
    ];
  }

  function rgba(hex, a) {
    var c = hexToRgb(hex);
    return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')';
  }

  // ---------------------------------------------------------------- 造元素

  /** 这些 create 只返回 C 侧的"数据对象"，画布上不该出现新元素 */
  var VIRTUAL = {
    lv_chart_add_series: 1,
    lv_spangroup_add_span: 1
  };

  /** 这些 create 返回的是"已经存在的容器"：值是画布上对应的内部容器选择器 */
  var ALIAS = {
    lv_msgbox_get_content: '.mb-body',
    lv_win_get_content: '.win-body'
  };

  /** 这些子对象要挂到父控件的内部容器里，不能直接堆在外壳上 */
  var SUBHOST = {
    lv_msgbox_add_title: '.mb-head',
    lv_msgbox_add_text: '.mb-body',
    lv_msgbox_add_footer_button: '.mb-footer'
  };

  /**
   * 这些 create 把文字直接当参数传进来（lv_list_add_button(NULL, "Wi-Fi")）。
   * 值 = 文字在第几个参数上。不登记的话画布上就是一个空盒子。
   */
  var TEXTARG = {
    lv_list_add_text: 0,
    lv_list_add_button: 1,
    lv_msgbox_add_title: 0,
    lv_msgbox_add_text: 0,
    lv_msgbox_add_footer_button: 0
  };

  function elem(cls, html) {
    var d = document.createElement('div');
    d.className = 'el ' + cls;
    if (html) d.innerHTML = html;
    return d;
  }

  var KEYS = [
    'q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p',
    'a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l',
    '⇧', 'z', 'x', 'c', 'v', 'b', 'n', 'm', '⌫',
    '1#', '空格', '↵'
  ];

  function make(ctor) {
    var d;
    switch (ctor) {
      case 'lv_obj_create': return elem('obj');
      case 'lv_label_create': return elem('label');

      case 'lv_button_create': return elem('button');

      case 'lv_slider_create':
        d = elem('slider', '<div class="slider-ind"><div class="slider-knob"></div></div>');
        return d;

      case 'lv_bar_create': return elem('bar', '<div class="bar-ind"></div>');
      case 'lv_switch_create': return elem('switch', '<div class="switch-knob"></div>');

      case 'lv_checkbox_create':
        return elem('checkbox', '<div class="cb-box"></div><span class="cb-label"></span>');

      case 'lv_arc_create':
        d = elem('arc', '<div class="arc-knob"></div>');
        return d;
      case 'lv_spinner_create': return elem('arc spinner');

      case 'lv_arclabel_create':
        d = elem('label arclabel');
        d.dataset.hint = '弧形';
        return d;

      case 'lv_image_create':
      case 'lv_imagebutton_create':
      case 'lv_gif_create':
      case 'lv_animimg_create':
      case 'lv_lottie_create':
      case 'lv_3dtexture_create':
        return elem('image');

      case 'lv_canvas_create':
        return elem('image canvas');

      case 'lv_line_create':
        return elem('line', '<svg viewBox="0 0 100 100" preserveAspectRatio="none">' +
          '<polyline points="" fill="none" stroke="#2196F3" stroke-width="3" ' +
          'stroke-linejoin="round" stroke-linecap="round"/></svg>');

      case 'lv_led_create': return elem('led');

      case 'lv_dropdown_create': return elem('dropdown', '<span class="dd-text"></span><span class="dd-caret">▾</span>');
      case 'lv_roller_create': return elem('roller');

      case 'lv_textarea_create': return elem('textarea', '<span class="ta-text"></span>');
      case 'lv_spinbox_create': return elem('textarea spinbox', '<span class="ta-text"></span>');

      case 'lv_keyboard_create':
        return elem('keyboard', KEYS.map(function (k) {
          return '<span class="kb-key">' + k + '</span>';
        }).join(''));

      case 'lv_scale_create': return elem('scale');
      case 'lv_chart_create':
        return elem('chart', '<svg viewBox="0 0 100 100" preserveAspectRatio="none"></svg>');

      case 'lv_table_create': return elem('table');
      case 'lv_calendar_create':
        var cal = elem('calendar');
        buildCalendar(cal);
        return cal;

      case 'lv_buttonmatrix_create': return elem('btnmatrix');

      case 'lv_list_create': return elem('list');

      case 'lv_msgbox_create':
        return elem('msgbox', '<div class="mb-head"></div><div class="mb-body"></div><div class="mb-footer"></div>');

      case 'lv_spangroup_create': return elem('label span');

      case 'lv_menu_create': return elem('menu');

      case 'lv_tabview_create':
        return elem('tabview', '<div class="tab-bar"></div><div class="tab-body"></div>');

      case 'lv_tileview_create': return elem('tileview');

      case 'lv_win_create': return elem('win', '<div class="win-head"></div><div class="win-body"></div>');

      /* ---- 子对象 ---- */
      case 'lv_list_add_text': return elem('list-title');
      case 'lv_list_add_button': return elem('list-item');
      case 'lv_msgbox_add_title': return elem('mb-title');
      case 'lv_msgbox_add_text': return elem('mb-text');
      case 'lv_msgbox_add_footer_button': return elem('mb-btn');
      case 'lv_tabview_add_tab': return elem('tab-page');
      case 'lv_tileview_add_tile': return elem('tile');
      case 'lv_win_add_title': return elem('win-title');
      case 'lv_calendar_header_arrow_create': return elem('cal-header', '‹  2026  ›');
      case 'lv_menu_page_create': return elem('menu-page');
      case 'lv_menu_section_create': return elem('menu-section');
      case 'lv_menu_cont_create': return elem('menu-cont');

      default: return elem('obj');
    }
  }

  // ---------------------------------------------------------------- 绘制辅助

  function ind(el) {
    return el.querySelector('.slider-ind, .bar-ind');
  }

  /**
   * 背景：纯色，或线性渐变。
   *
   * 关键在透明度是三层的乘积：bg_opa × 端点自己的 bg_main_opa / bg_grad_opa。
   * 这在 LVGL 里是三个独立样式属性，画布这里必须乘起来 ——
   * 漏掉端点那两个，"45% 渐变到全透明"的柔光就会被画成一块不透明的色块。
   *
   * 柔光（wash）就是靠这个做出来的：整屏矩形 + 一端 0% 透明，
   * 所以矩形边界处和背景完全融合，看不出接缝。
   */
  function applyBg(el) {
    /* 同 text_color：日历外壳被内部 buttonmatrix 盖死，bg 画了也看不见 */
    if (el.classList.contains('calendar')) {
      el.style.background = '';
      return;
    }
    var opa = el._opa == null ? 1 : el._opa;
    /*
     * _bgImage = 这个元素还铺着背景图（bg_image_src）。
     * background 简写会把 backgroundImage 一起清掉，所以设过背景图的元素
     * 改用 background-color / 渐变二选一的长属性写法，图留在上面。
     */
    if (!el._bg || opa === 0) {
      if (el._bgImage) { el.style.backgroundColor = 'transparent'; return; }
      /* 不写死 transparent：doc 没设置的属性，外观交给 preview.css 里的
         LVGL 默认主题值 —— 真机上这个位置由 lv_theme_default 决定 */
      el.style.background = '';
      return;
    }

    var dir = el._gdir === 'LV_GRAD_DIR_VER' ? 'to bottom'
      : el._gdir === 'LV_GRAD_DIR_HOR' ? 'to right' : null;
    if (!dir || !el._gcol) {
      if (el._bgImage) { el.style.backgroundColor = rgba(el._bg, opa); return; }
      el.style.background = rgba(el._bg, opa);
      return;
    }

    /* 渐变和背景图不做叠加（真机是图盖在渐变上），有图时只保底色 */
    if (el._bgImage) { el.style.backgroundColor = rgba(el._bg, opa); return; }

    var a0 = opa * (el._mainOpa == null ? 1 : el._mainOpa);
    var a1 = opa * (el._gradOpa == null ? 1 : el._gradOpa);
    var stop = el._gstop == null ? 255 : el._gstop;
    el.style.background = 'linear-gradient(' + dir + ', ' +
      rgba(el._bg, a0) + ' 0%, ' + rgba(el._gcol, a1) + ' ' +
      Math.round(stop / 2.55) + '%)';
  }

  function applyShadow(el) {
    var w = el._shw || 0;
    if (!w) { el.style.boxShadow = 'none'; return; }
    var dy = el._shdy == null ? 2 : el._shdy;
    var dx = el._shdx || 0;
    var spread = el._shspread || 0;
    el.style.boxShadow = dx + 'px ' + dy + 'px ' + w + 'px ' + spread + 'px ' +
      rgba(el._shcol || '#000000', (el._shopa == null ? 0.4 : el._shopa));
  }

  function applyBorder(el) {
    if (el._bw == null) {
      /* 完全没设过 border_width → 用 CSS 里的 LVGL 默认主题（2px #E0E0E0） */
      el.style.border = '';
      return;
    }
    if (!el._bw) {
      /*
       * 显式写了 border_width: 0 —— C 侧是 lv_obj_set_style_border_width(0)，
       * 真机就是没有边框。之前这里也走"清掉 inline 让 CSS 默认生效"，
       * 结果色块平白多一圈 2px 白描边，画布和真机对不上。
       */
      el.style.border = 'none';
      return;
    }
    el.style.border = el._bw + 'px solid ' + (el._bcol || '#000000');
  }

  function pct(el) {
    var min = el._min == null ? 0 : el._min;
    var max = el._max == null ? 100 : el._max;
    var val = el._val == null ? 0 : el._val;
    if (max <= min) return 0;
    return Math.max(0, Math.min(1, (val - min) / (max - min)));
  }

  function applyRangeFill(el) {
    var i = ind(el);
    if (!i) return;
    i.style.width = (pct(el) * 100) + '%';
  }

  function applyArc(el) {
    var p = pct(el);
    var trackColor = el._arcTrack || '#E0E0E0';
    var indColor = el._arcInd || '#2196F3';
    var knob = el.querySelector('.arc-knob');
    // LVGL 的角度 0° 在 3 点钟方向、顺时针递增；CSS conic-gradient 的 0° 在 12 点钟
    var start = el._arcStart == null ? 0 : el._arcStart;
    var sweep = el._arcSweep == null ? 360 : el._arcSweep;
    var deg = p * sweep;

    el.style.background = 'conic-gradient(from ' + start + 'deg, ' +
      indColor + ' 0deg ' + deg + 'deg, ' +
      trackColor + ' ' + deg + 'deg ' + sweep + 'deg, ' +
      'transparent ' + sweep + 'deg 360deg)';

    var mask = 'radial-gradient(farthest-side, transparent calc(100% - 15px), #000 calc(100% - 15px))';
    el.style.webkitMask = mask;
    el.style.mask = mask;

    /*
     * knob 压在弧的末端。注意 mask 会把整个元素裁掉，所以 knob 放不进
     * 元素自己的背景里 —— 用 ::after 也不行（一起被裁），只能放到 mask 之外。
     * 这里用一个不参与 mask 的子节点，位置按 LVGL 角度系（0° 在 3 点钟、顺时针）算。
     */
    if (knob) {
      var w = el.offsetWidth || 100, h = el.offsetHeight || 100;
      var r = Math.min(w, h) / 2 - 7.5;
      var a = (start + deg) * Math.PI / 180;      /* 0° = 3 点钟，顺时针 */
      var cx = w / 2 + r * Math.cos(a);
      var cy = h / 2 + r * Math.sin(a);
      knob.style.left = (cx - 11) + 'px';
      knob.style.top = (cy - 11) + 'px';
    }
  }

  function applySwitch(el) {
    if (!el.classList.contains('switch')) return;
    var on = el.classList.contains('checked');
    var knob = el.querySelector('.switch-knob');
    if (knob) knob.style.background = '#FFFFFF';
    if (on && el._indBg) el.style.background = el._indBg;
    else if (el._bg) el.style.background = el._bg;
  }

  function svgOf(el) {
    return el.querySelector('svg');
  }

  /* 当前文档的图片资源：lv_image_set_src 只拿到符号名，像素得从这里取 */
  var currentAssets = {};
  /* 符号名 -> 资源：资源键 img_xxx 生成符号 ui_img_xxx（见 commands.assetVar），
   * 查找必须按同一条规则走，否则 "img_bg" 这类带前缀的名字会查不到 */
  var assetsBySymbol = {};

  function refreshAssetMap(assets) {
    assetsBySymbol = {};
    Object.keys(assets || {}).forEach(function (k) {
      assetsBySymbol['ui_img_' + k.replace(/^img_/, '')] = assets[k];
    });
  }

  /**
   * 把资源的字节数组还原成一张带透明的位图，作为 DOM 元素的背景。
   * RGB565 是不透明底图；ARGB8888 是图标（B,G,R,A，见 LVGL 的 lv_color32_t）。
   * 画布以前只显示资源名文字，导入了真实图标也看不见 —— 这里补上真正的渲染。
   */
  /* px 数组 -> dataURL 缓存：整屏背景 23 万像素，重复渲染不重算。
   * 键是数组引用，数组被替换（重新导入图片）时自然失效重算 */
  var assetUrlCache = new Map();

  /**
   * 把资源的字节数组转成浏览器能显示的 dataURL。
   * RGB565 是不透明底图；ARGB8888 是图标（B,G,R,A，见 LVGL 的 lv_color32_t）。
   * 画布渲染和资源管理面板的缩略图都走这一条路。
   */
  function assetToDataUrl(asset) {
    var w = Math.max(1, Math.round(asset.w || 1));
    var h = Math.max(1, Math.round(asset.h || 1));
    var px = asset.px;
    var cached = assetUrlCache.get(px);
    if (cached) return cached;
    var c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    var ctx = c.getContext('2d');
    var img = ctx.createImageData(w, h);
    var d = img.data;
    var i, o, v;
    if (asset.cf === 'ARGB8888') {
      for (i = 0; i < w * h; i++) {
        o = i * 4;
        d[o] = px[o + 2];       /* R */
        d[o + 1] = px[o + 1];   /* G */
        d[o + 2] = px[o];       /* B */
        d[o + 3] = px[o + 3];   /* A */
      }
    } else {
      for (i = 0; i < w * h; i++) {
        v = (px[i * 2 + 1] << 8) | px[i * 2];
        d[i * 4] = ((v >> 11) & 31) * 255 / 31;
        d[i * 4 + 1] = ((v >> 5) & 63) * 255 / 63;
        d[i * 4 + 2] = (v & 31) * 255 / 31;
        d[i * 4 + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    var url = c.toDataURL();
    if (assetUrlCache.size > 8) assetUrlCache.clear();
    assetUrlCache.set(px, url);
    return url;
  }

  function paintAsset(el, asset) {
    el.textContent = '';
    /* 占位态的灰色虚线框只该在「没有真实像素」时出现；
       导入了图片还留着它，图标外面会凭空多一圈框。 */
    el.classList.add('has-asset');
    el.style.backgroundImage = 'url(' + assetToDataUrl(asset) + ')';
    el.style.backgroundSize = '100% 100%';
    el.style.backgroundPosition = 'center';
    el.style.backgroundRepeat = 'no-repeat';
  }

  function drawChart(el) {
    var svg = svgOf(el);
    if (!svg) return;
    var series = el._series || [];
    var colors = el._serColors || ['#2196F3'];
    var min = el._min == null ? 0 : el._min;
    var max = el._max == null ? 80 : el._max;
    var span = max - min || 1;

    var out = '';
    series.forEach(function (vals, si) {
      if (!vals.length) return;
      var step = vals.length > 1 ? 100 / (vals.length - 1) : 100;
      var pts = vals.map(function (v, i) {
        var y = 100 - ((v - min) / span) * 100;
        return (i * step).toFixed(2) + ',' + Math.max(0, Math.min(100, y)).toFixed(2);
      }).join(' ');

      var color = colors[si % colors.length] || '#2196F3';
      if (el._ctype === 'LV_CHART_TYPE_BAR') {
        var bw = 100 / Math.max(1, vals.length) * 0.55;
        vals.forEach(function (v, i) {
          var h = ((v - min) / span) * 100;
          var x = i * (100 / Math.max(1, vals.length)) + (100 / Math.max(1, vals.length) - bw) / 2;
          out += '<rect x="' + x.toFixed(2) + '" y="' + (100 - h).toFixed(2) +
            '" width="' + bw.toFixed(2) + '" height="' + Math.max(0, h).toFixed(2) +
            '" fill="' + color + '"/>';
        });
      } else {
        out += '<polyline points="' + pts + '" fill="none" stroke="' + color +
          '" stroke-width="1.6" vector-effect="non-scaling-stroke" ' +
          'stroke-linejoin="round" stroke-linecap="round"/>';
      }
    });
    svg.innerHTML = out;
  }

  function drawLine(el) {
    var svg = svgOf(el);
    if (!svg || !el._pts) return;
    /*
     * svg 原本写死 viewBox="0 0 100 100"，于是 points 里的像素坐标被当成
     * 百分比、line_width 也被压成 1/100 —— 画布上的细线几乎看不见，和 C 侧
     * lv_line_set_points 的像素语义完全对不上。这里改成跟对象同尺寸。
     */
    var w = parseFloat(el.style.width) || 100;
    var h = parseFloat(el.style.height) || 100;
    svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
    var pl = svg.querySelector('polyline');
    pl.setAttribute('points', el._pts.map(function (p) { return p[0] + ',' + p[1]; }).join(' '));
    if (el._lcol) pl.setAttribute('stroke', el._lcol);
    if (el._lw != null) pl.setAttribute('stroke-width', el._lw);
  }

  function buildScale(el) {
    var total = el._totalTick == null ? 11 : el._totalTick;
    var major = el._majorEvery == null ? 5 : el._majorEvery;
    var showLabel = el._labelShow !== false;
    var vertical = String(el._smode || '').indexOf('VERTICAL') >= 0;
    var round = String(el._smode || '').indexOf('ROUND') >= 0;
    if (round) { el.innerHTML = '<div class="sc-round">◔</div>'; return; }

    var out = '';
    for (var i = 0; i < total; i++) {
      var isMajor = i % major === 0;
      var pos = total > 1 ? i / (total - 1) : 0;
      var label = showLabel && isMajor
        ? Math.round(el._min + (el._max - el._min) * pos) : '';
      out += '<span class="sc-tick' + (isMajor ? ' major' : '') + '" style="' +
        (vertical ? 'top:' + (pos * 100) + '%' : 'left:' + (pos * 100) + '%') + '">' +
        (label !== '' ? '<i>' + label + '</i>' : '') + '</span>';
    }
    el.innerHTML = out;
  }

  function buildTable(el) {
    var rows = el._rows == null ? 1 : el._rows;
    var cols = el._cols == null ? 1 : el._cols;
    var cells = el._cells || {};
    var html = '';
    for (var r = 0; r < rows; r++) {
      html += '<div class="tb-row">';
      for (var c = 0; c < cols; c++) {
        html += '<div class="tb-cell">' + (cells[r + '_' + c] || '') + '</div>';
      }
      html += '</div>';
    }
    el.innerHTML = html;
  }

  /**
   * 日历：按 set_month_shown 的月份真算格子。
   * LVGL 的默认星期名是 Su..Sa，代码里也是这么生成的，画布跟着用同一套，
   * 否则画布和烧到板子上的样子会对不上。
   */
  function buildCalendar(el) {
    var ym = el._ym || [2026, 12];
    var today = el._today || [2026, 12, 1];
    var names = el._names || ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

    var head = el.querySelector('.cal-header');
    if (!head) { head = document.createElement('div'); head.className = 'cal-header'; el.appendChild(head); }
    head.textContent = '‹  ' + ym[0] + ' 年 ' + ym[1] + ' 月  ›';

    var grid = el.querySelector('.cal-grid');
    if (!grid) { grid = document.createElement('div'); grid.className = 'cal-grid'; el.appendChild(grid); }

    var firstDow = new Date(ym[0], ym[1] - 1, 1).getDay();      /* 0 = 周日 */
    var dayCount = new Date(ym[0], ym[1], 0).getDate();         /* 当月天数 */

    var html = '';
    names.forEach(function (d) { html += '<div class="cal-dow">' + d + '</div>'; });
    for (var b = 0; b < firstDow; b++) html += '<div class="cal-day empty"></div>';
    for (var d = 1; d <= dayCount; d++) {
      var isToday = today[0] === ym[0] && today[1] === ym[1] && today[2] === d;
      html += '<div class="cal-day' + (isToday ? ' today' : '') + '">' + d + '</div>';
    }
    grid.innerHTML = html;
  }

  function buildButtonMatrix(el) {
    var map = el._map || [];
    var perRow = el._perRow || 3;
    var html = '';
    map.forEach(function (t, i) {
      if (i % perRow === 0) html += '<div class="bm-row">';
      html += '<div class="bm-btn">' + t + '</div>';
      if (i % perRow === perRow - 1 || i === map.length - 1) html += '</div>';
    });
    el.innerHTML = html;
  }

  function buildRoller(el) {
    var opts = el._options || [];
    var sel = el._sel == null ? 0 : el._sel;
    var vis = el._visRows == null ? 3 : el._visRows;
    var start = Math.max(0, Math.min(Math.max(0, opts.length - vis), sel - Math.floor(vis / 2)));
    var html = '';
    opts.slice(start, start + vis).forEach(function (t, i) {
      html += '<div class="rl-row' + (start + i === sel ? ' sel' : '') + '">' + t + '</div>';
    });
    el.innerHTML = html;
  }

  // ---------------------------------------------------------------- 调用语义

  /**
   * 数字框显示串 —— 必须和真 LVGL 的 lv_spinbox 一致。
   *
   * 真机会按 digit_count 补前导零（value=200 / digit_count=4 显示 "0200"），
   * 画布之前只写 String(value) 得到 "200"，同一份工程两边数字不一样。
   * dec_point > 0 时内部值是按 10^dec 缩放的整数，整数部分补到
   * digit_count - dec_point 位，小数部分固定 dec_point 位。
   *
   * 生成顺序是 set_value 在 set_digit_format 之前，所以两处都要重刷。
   */
  function spinText(el) {
    var v = Number(el._val == null ? 0 : el._val);
    var digits = Number(el._digits) || 0;
    var dec = Number(el._dec) || 0;
    var neg = v < 0;
    var av = Math.abs(v);
    var s;
    if (dec > 0) {
      var scale = Math.pow(10, dec);
      s = String(Math.floor(av / scale)) + '.' +
        ('000000' + String(Math.round(av % scale))).slice(-dec);
    } else {
      s = String(Math.round(av));
    }
    var intLen = dec > 0 ? s.indexOf('.') : s.length;
    var want = dec > 0 ? Math.max(1, digits - dec) : digits;
    if (want > intLen) s = new Array(want - intLen + 1).join('0') + s;
    return (neg ? '-' : '') + s;
  }

  function paintSpinbox(el) {
    var t = el.querySelector('.ta-text');
    if (t) t.textContent = spinText(el);
  }

  var H = {

    'lv_obj_set_pos': function (el, a) {
      el.style.left = a[0].v + 'px';
      el.style.top = a[1].v + 'px';
    },

    'lv_obj_set_size': function (el, a) {
      el.style.width = a[0].v + 'px';
      el.style.height = a[1].v + 'px';
      /* 尺寸可能晚于 points 到达，补一次让 viewBox 跟上 */
      if (svgOf(el)) drawLine(el);
    },

    'lv_obj_set_style_bg_color': function (el, a) {
      var part = a[1] && a[1].v;
      if (part === 'LV_PART_KNOB') {
        var k = el.querySelector('.slider-knob');
        if (k) k.style.background = a[0].v;
        return;
      }
      if (part === 'LV_PART_INDICATOR') {
        if (el.classList.contains('switch')) { el._indBg = a[0].v; applySwitch(el); return; }
        var i = ind(el);
        if (i) i.style.background = a[0].v;
        if (el.classList.contains('arc')) { el._arcInd = a[0].v; applyArc(el); }
        return;
      }
      el._bg = a[0].v;
      applyBg(el);
    },

    'lv_obj_set_style_bg_opa': function (el, a) {
      el._opa = opaOf(a[0].v);
      applyBg(el);
    },

    /*
     * 任意对象的背景图（页面根、容器、控件都行）。收到的是 &ui_img_xxx，
     * 查资源表还原位图后铺到元素背景上 —— 与 image 控件共用 paintAsset 的缓存。
     */
    'lv_obj_set_style_bg_image_src': function (el, a) {
      var sym = String(a[0].v == null ? '' : a[0].v).replace(/^&/, '');
      var asset = assetsBySymbol[sym];
      if (!asset) {
        el.style.backgroundImage = '';
        return;
      }
      el._bgImage = true;
      paintAsset(el, asset);
    },

    'lv_obj_set_style_bg_image_tiled': function (el, a) {
      el.style.backgroundRepeat = (a[0].v === true || a[0].v === 'true') ? 'repeat' : 'no-repeat';
      el.style.backgroundSize = (a[0].v === true || a[0].v === 'true') ? 'auto' : '100% 100%';
    },

    'lv_obj_set_style_radius': function (el, a) {
      var part = a[1] && a[1].v;
      if (part === 'LV_PART_INDICATOR') {
        var i = ind(el);
        if (i) i.style.borderRadius = a[0].v + 'px';
        return;
      }
      if (part === 'LV_PART_KNOB') {
        var k = el.querySelector('.slider-knob');
        if (k) k.style.borderRadius = a[0].v + 'px';
        return;
      }
      el.style.borderRadius = a[0].v + 'px';
    },

    'lv_obj_set_style_border_width': function (el, a) {
      el._bw = a[0].v;
      applyBorder(el);
    },

    'lv_obj_set_style_border_color': function (el, a) {
      el._bcol = a[0].v;
      applyBorder(el);
    },

    'lv_obj_set_style_pad_all': function (el, a) {
      el.style.padding = a[0].v + 'px';
    },

    'lv_obj_set_style_shadow_width': function (el, a) { el._shw = a[0].v; applyShadow(el); },
    'lv_obj_set_style_shadow_opa': function (el, a) {
      el._shopa = opaOf(a[0].v); applyShadow(el);
    },
    'lv_obj_set_style_shadow_color': function (el, a) { el._shcol = a[0].v; applyShadow(el); },
    'lv_obj_set_style_shadow_offset_y': function (el, a) { el._shdy = a[0].v; applyShadow(el); },

    'lv_obj_set_style_text_color': function (el, a) {
      /* 日历/表格的真机可见外观由内部部件决定（日历 = 铺满的 buttonmatrix，
         表格 cell 用主题的 bg_color_white + 显式黑字），主对象上的
         bg/text 根本显示不出来 —— 画布跳过，直接画主题可见效果。 */
      if (el.classList.contains('calendar') || el.classList.contains('table') ||
          el.classList.contains('menu')) return;
      el._tcol = a[0].v;
      el.style.color = a[0].v;
      var lab = el.querySelector('.cb-label, .dd-text, .ta-text');
      if (lab) lab.style.color = a[0].v;
    },

    'lv_obj_set_style_text_font': function (el, a) {
      /*
       * 字体值有两种写法：'16' 是 montserrat（纯西文），'cjk16' 是思源黑体
       * 简体（含汉字）。画布上两者都只需要字号——浏览器用的本来就是系统字体，
       * 中文一直显示得很好。真正的差别只体现在生成的 C 和真机渲染里。
       */
      var v = String(a[0].v);
      var cjk = /^cjk(\d+)$/.exec(v);
      el.style.fontSize = (cjk ? cjk[1] : v) + 'px';
    },

    'lv_obj_set_style_line_color': function (el, a) {
      el._lcol = a[0].v; drawLine(el);
    },
    'lv_obj_set_style_line_width': function (el, a) {
      el._lw = a[0].v; drawLine(el);
    },
    'lv_obj_set_style_arc_color': function (el, a) {
      var part = a[1] && a[1].v;
      if (part === 'LV_PART_INDICATOR') el._arcInd = a[0].v;
      else el._arcTrack = a[0].v;
      applyArc(el);
    },

    'lv_obj_center': function (el) {
      el.classList.add('centered');
    },

    /* ---------------- 文本 ---------------- */

    'lv_label_set_text': function (el, a) {
      el.textContent = a[0].v;
    },

    'lv_label_set_long_mode': function (el, a) {
      var m = String(a[0].v || '');
      if (m.indexOf('WRAP') >= 0) el.style.whiteSpace = 'pre-wrap';
      else if (m.indexOf('DOT') >= 0) {
        el.style.whiteSpace = 'nowrap';
        el.style.overflow = 'hidden';
        el.style.textOverflow = 'ellipsis';
      } else if (m.indexOf('SCROLL') >= 0 || m.indexOf('CLIP') >= 0) {
        el.style.whiteSpace = 'nowrap';
        el.style.overflow = 'hidden';
      }
    },

    'lv_checkbox_set_text': function (el, a) {
      var s = el.querySelector('.cb-label');
      if (s) s.textContent = a[0].v;
    },

    'lv_obj_add_state': function (el) {
      el.classList.add('checked');
      applySwitch(el);
    },
    'lv_obj_remove_state': function (el) {
      el.classList.remove('checked');
      applySwitch(el);
    },

    /* ---------------- 数值 ---------------- */

    'lv_slider_set_range': function (el, a) {
      el._min = a[0].v; el._max = a[1].v; applyRangeFill(el);
    },
    'lv_slider_set_value': function (el, a) { el._val = a[0].v; applyRangeFill(el); },

    'lv_bar_set_range': function (el, a) {
      el._min = a[0].v; el._max = a[1].v; applyRangeFill(el);
    },
    'lv_bar_set_value': function (el, a) { el._val = a[0].v; applyRangeFill(el); },

    'lv_arc_set_bg_angles': function (el, a) {
      el._arcStart = a[0].v + 90;
      var sweep = ((a[1].v - a[0].v) % 360 + 360) % 360;
      el._arcSweep = sweep === 0 ? 360 : sweep;
      applyArc(el);
    },
    'lv_arc_set_range': function (el, a) {
      el._min = a[0].v; el._max = a[1].v; applyArc(el);
    },
    'lv_arc_set_value': function (el, a) { el._val = a[0].v; applyArc(el); },

    'lv_spinner_set_anim_params': function (el, a) {
      el._arcStart = 0;
      el._arcSweep = a[1].v;
      el._min = 0; el._max = 100; el._val = 30;
      applyArc(el);
    },

    'lv_arclabel_set_text': function (el, a) { el.textContent = a[0].v; },
    'lv_arclabel_set_radius': function (el, a) { el._arcR = a[0].v; },
    'lv_arclabel_set_angle_start': function (el, a) { el._arcStart = a[0].v; },
    'lv_arclabel_set_angle_size': function (el, a) { el._arcSweep = a[0].v; },
    'lv_arclabel_set_dir': function () { },

    'lv_spinbox_set_range': function (el, a) {
      el._min = a[0].v; el._max = a[1].v;
    },
    'lv_spinbox_set_value': function (el, a) {
      el._val = a[0].v;
      paintSpinbox(el);
    },
    'lv_spinbox_set_digit_format': function (el, a) {
      el._digits = a[0].v;
      el._dec = a[1] && a[1].v;
      paintSpinbox(el);
    },
    'lv_spinbox_set_step': function () { },
    'lv_spinbox_set_rollover': function () { },

    /* ---------------- 选项 ---------------- */

    'lv_dropdown_set_options': function (el, a) {
      el._options = String(a[0].v || '').split('\n');
      var t = el.querySelector('.dd-text');
      if (t) t.textContent = el._options[el._sel || 0] || '';
    },
    'lv_dropdown_set_selected': function (el, a) {
      el._sel = a[0].v;
      var t = el.querySelector('.dd-text');
      if (t && el._options) t.textContent = el._options[a[0].v] || '';
    },

    'lv_roller_set_options': function (el, a) {
      el._options = String(a[0].v || '').split('\n');
      buildRoller(el);
    },
    'lv_roller_set_selected': function (el, a) { el._sel = a[0].v; buildRoller(el); },
    'lv_roller_set_visible_row_count': function (el, a) { el._visRows = a[0].v; buildRoller(el); },

    'lv_textarea_set_one_line': function () { },
    'lv_textarea_set_placeholder_text': function (el, a) {
      el._ph = a[0].v;
      var t = el.querySelector('.ta-text');
      if (t && !t.textContent) { t.textContent = a[0].v; t.classList.add('ph'); }
    },
    'lv_textarea_set_text': function (el, a) {
      var t = el.querySelector('.ta-text');
      if (t) { t.textContent = a[0].v; t.classList.remove('ph'); }
    },
    'lv_textarea_set_max_length': function () { },
    'lv_textarea_set_password_mode': function (el, a) {
      if (!a[0].v) return;
      var t = el.querySelector('.ta-text');
      if (t) t.textContent = '••••••';
    },

    'lv_keyboard_set_mode': function () { },
    'lv_keyboard_set_popovers': function () { },
    'lv_keyboard_set_textarea': function () { },

    'lv_scale_set_mode': function (el, a) { el._smode = a[0].v; buildScale(el); },
    'lv_scale_set_range': function (el, a) {
      el._min = a[0].v; el._max = a[1].v; buildScale(el);
    },
    'lv_scale_set_total_tick_count': function (el, a) {
      el._totalTick = a[0].v; buildScale(el);
    },
    'lv_scale_set_major_tick_every': function (el, a) {
      el._majorEvery = a[0].v; buildScale(el);
    },
    'lv_scale_set_label_show': function (el, a) {
      el._labelShow = !!a[0].v; buildScale(el);
    },
    'lv_scale_set_angle_range': function () { },
    'lv_scale_set_rotation': function () { },

    /* ---------------- LED / 线条 ---------------- */

    'lv_led_set_color': function (el, a) {
      el._ledColor = a[0].v;
      el.style.background = a[0].v;
      el.style.boxShadow = '0 0 8px ' + rgba(a[0].v, 0.7);
    },
    'lv_led_set_brightness': function (el, a) {
      el.style.opacity = Math.max(0.15, (a[0].v || 0) / 255);
    },
    'lv_led_on': function (el) {
      el.classList.add('on');
      el.style.opacity = 1;
      if (el._ledColor) el.style.boxShadow = '0 0 8px ' + rgba(el._ledColor, 0.7);
    },
    'lv_led_off': function (el) {
      el.classList.remove('on');
      el.style.opacity = 0.28;
      el.style.boxShadow = 'none';
    },

    'lv_line_set_points': function (el, a) {
      el._pts = a[0].v;
      drawLine(el);
    },
    'lv_line_set_y_invert': function () { },

    /* ---------------- 图片 ---------------- */

    'lv_image_set_src': function (el, a) {
      /* 收到的是 C 侧真实参数：&ui_img_<name>（lv_image_dsc_t 指针） */
      var ref = String(a[0].v == null ? '' : a[0].v);
      var sym = ref.replace(/^&/, '');
      var name = sym.replace(/^ui_img_/, '');
      el.dataset.img = name;
      el.title = 'lv_image_set_src(obj, ' + ref + ')';
      var asset = assetsBySymbol[sym] || currentAssets[name];
      if (asset && asset.px && asset.px.length) {
        paintAsset(el, asset);
      } else {
        /* 没导入真实像素：保留原来的占位提示 */
        el.textContent = name || '（无资源）';
      }
    },

    'lv_imagebutton_set_src': function (el, a) {
      var sym = String(a[2].v || '').replace(/^&/, '');
      el.textContent = sym.replace(/^ui_img_/, '');
    },

    'lv_gif_set_src': function (el, a) {
      var sym = String(a[0].v || '').replace(/^&/, '');
      el.textContent = sym.replace(/^ui_img_/, '') + ' · GIF';
      el.classList.add('media-tag');
    },

    'lv_animimg_set_src': function (el, a) {
      el._frames = a[0].v;
      el.textContent = (el._frames.length || 1) + ' 帧';
      el.classList.add('media-tag');
    },
    'lv_animimg_set_duration': function () { },
    'lv_animimg_set_repeat_count': function () { },
    'lv_animimg_start': function () { },

    'lv_canvas_set_buffer': function (el, a) {
      el._cw = a[1].v; el._ch = a[2].v;
      el.dataset.hint = a[1].v + '×' + a[2].v + ' RGB565';
    },
    'lv_canvas_fill_bg': function (el, a) {
      el.style.background = rgba(a[0].v, opaOf(a[1].v));
    },

    /* ---------------- 图表 / 表格 / 日历 ---------------- */

    'lv_chart_set_type': function (el, a) { el._ctype = a[0].v; drawChart(el); },
    'lv_chart_set_point_count': function () { },
    'lv_chart_set_div_line_count': function (el, a) {
      el.style.setProperty('--gh', a[0].v + 'px');
      el.classList.add('has-grid');
      el.dataset.div = a[0].v + 'x' + a[1].v;
    },
    'lv_chart_set_axis_range': function (el, a) {
      el._min = a[1].v; el._max = a[2].v; drawChart(el);
    },
    'lv_chart_set_series_values': function (el, a) {
      el._series = el._series || [];
      el._series.push(a[1].v || []);
      drawChart(el);
    },
    'lv_chart_refresh': function (el) { drawChart(el); },

    'lv_table_set_column_count': function (el, a) {
      el._cols = a[0].v; buildTable(el);
    },
    'lv_table_set_row_count': function (el, a) {
      el._rows = a[0].v; buildTable(el);
    },
    'lv_table_set_cell_value': function (el, a) {
      el._cells = el._cells || {};
      el._cells[a[0].v + '_' + a[1].v] = a[2].v;
      buildTable(el);
    },

    'lv_calendar_set_today_date': function (el, a) {
      el._today = [a[0].v, a[1].v, a[2].v];
      buildCalendar(el);
    },
    'lv_calendar_set_month_shown': function (el, a) {
      el._ym = [a[0].v, a[1].v];
      buildCalendar(el);
    },
    /* 星期名在 C 里是一个静态数组，画布沿用 LVGL 默认的 Su..Sa，和生成代码一致 */
    'lv_calendar_set_day_names': function () { },

    'lv_buttonmatrix_set_map': function (el, a) {
      el._map = a[0].v;
      el._perRow = 3;
      buildButtonMatrix(el);
    },
    'lv_buttonmatrix_set_selected_button': function () { },

    /* ---------------- 富文本 ---------------- */

    'lv_span_set_text': function (el, a) {
      var host = el && el._vparent ? el._vparent : el;
      if (host) host.textContent = a[0].v;
    },
    'lv_spangroup_set_mode': function () { },
    'lv_spangroup_set_overflow': function (el, a) {
      if (String(a[0].v).indexOf('ELLIPSIS') >= 0) {
        el.style.whiteSpace = 'nowrap';
        el.style.overflow = 'hidden';
        el.style.textOverflow = 'ellipsis';
      }
    },
    'lv_spangroup_refresh': function () { },

    /* ---------------- 容器 ---------------- */

    'lv_menu_set_page': function () { },

    'lv_tabview_set_tab_bar_position': function (el, a) {
      el.dataset.pos = String(a[0].v).replace('LV_DIR_', '').toLowerCase();
    },
    'lv_tabview_set_active': function (el, a) {
      var pages = el.querySelectorAll('.tab-page');
      var btns = el.querySelectorAll('.tab-bar .tab-btn-inner');
      for (var i = 0; i < pages.length; i++) {
        pages[i].classList.toggle('active', i === a[0].v);
      }
      for (var j = 0; j < btns.length; j++) {
        btns[j].parentNode.classList.toggle('active', j === a[0].v);
      }
    },

    'lv_tileview_add_tile': function (el, a, map) {
      /* tile 的位置由 col/row 决定，铺成网格 */
      if (a && map) {
        var tile = map[el.__tileName];
      }
    },
    'lv_tileview_set_tile_by_index': function () { },

    'lv_msgbox_close': function () { },
    'lv_msgbox_close_async': function () { },

    'lv_obj_add_event_cb': function () { }
  };

  // ---------------------------------------------------------------- 通用样式

  function tfOf(el) {
    if (!el._tf) el._tf = {};
    return el._tf;
  }

  function flushTf(el) {
    var t = tfOf(el);
    var parts = [];
    var sx = t.sx == null ? 1 : t.sx;
    var sy = t.sy == null ? 1 : t.sy;
    if (sx !== 1 || sy !== 1) parts.push('scale(' + sx + ',' + sy + ')');
    if (t.rot) parts.push('rotate(' + t.rot + 'deg)');
    if (t.skx) parts.push('skewX(' + t.skx + 'deg)');
    if (t.sky) parts.push('skewY(' + t.sky + 'deg)');
    el.style.transform = parts.join(' ') || 'none';
    if (t.pivot) el.style.transformOrigin = t.pivot;
  }

  /**
   * 通用样式兜底：任何 lv_obj_set_style_<name> 都会走到这里。
   *
   * 画布不是真机 —— 这里刻意只做「看得见的那部分」近似，能映射到 CSS 的就映射，
   * 映射不了的就静默跳过，不假装实现。真正逐像素一致的唯一办法是把 LVGL 编进 WASM。
   */
  function applyGenericStyle(el, name, a) {
    var v = a[0] ? a[0].v : null;

    switch (name) {
      // ---- 尺寸与留白
      case 'pad_top': el.style.paddingTop = v + 'px'; return;
      case 'pad_bottom': el.style.paddingBottom = v + 'px'; return;
      case 'pad_left': el.style.paddingLeft = v + 'px'; return;
      case 'pad_right': el.style.paddingRight = v + 'px'; return;
      case 'pad_hor': el.style.paddingLeft = el.style.paddingRight = v + 'px'; return;
      case 'pad_ver': el.style.paddingTop = el.style.paddingBottom = v + 'px'; return;
      case 'pad_row': el.style.rowGap = v + 'px'; return;
      case 'pad_column': el.style.columnGap = v + 'px'; return;

      case 'margin_top': el.style.marginTop = v + 'px'; return;
      case 'margin_bottom': el.style.marginBottom = v + 'px'; return;
      case 'margin_left': el.style.marginLeft = v + 'px'; return;
      case 'margin_right': el.style.marginRight = v + 'px'; return;
      case 'margin_all': el.style.margin = v + 'px'; return;

      // ---- 边框 / 轮廓
      case 'border_opa':
        if (el._bw) el.style.borderColor = rgba(el._bcol || '#000000', opaOf(v));
        return;
      case 'outline_width':
        el.style.outlineWidth = v + 'px';
        el.style.outlineStyle = v ? 'solid' : 'none';
        return;
      case 'outline_color': el.style.outlineColor = v; return;
      case 'outline_pad': el.style.outlineOffset = v + 'px'; return;

      // ---- 阴影
      case 'shadow_spread': el._shspread = v; applyShadow(el); return;
      case 'shadow_offset_x': el._shdx = v; applyShadow(el); return;
      case 'drop_shadow_radius': el._dshw = v; applyDropShadow(el); return;
      case 'drop_shadow_offset_x': el._dshx = v; applyDropShadow(el); return;
      case 'drop_shadow_offset_y': el._dshy = v; applyDropShadow(el); return;
      case 'drop_shadow_color': el._dshcol = v; applyDropShadow(el); return;
      case 'drop_shadow_opa':
        el._dshop = opaOf(v); applyDropShadow(el); return;

      // ---- 变换
      case 'transform_scale_x': tfOf(el).sx = v / 256; flushTf(el); return;
      case 'transform_scale_y': tfOf(el).sy = v / 256; flushTf(el); return;
      case 'transform_rotation': tfOf(el).rot = v / 10; flushTf(el); return;
      case 'transform_skew_x': tfOf(el).skx = v / 10; flushTf(el); return;
      case 'transform_skew_y': tfOf(el).sky = v / 10; flushTf(el); return;
      case 'transform_pivot_x':
      case 'transform_pivot_y': {
        var t = tfOf(el);
        if (name === 'transform_pivot_x') t.px = v; else t.py = v;
        if (t.px != null && t.py != null) t.pivot = t.px + 'px ' + t.py + 'px';
        flushTf(el);
        return;
      }

      // ---- 模糊
      case 'blur_radius': el._blur = v; applyBlur(el); return;

      // ---- 文字
      case 'text_opa':
        el.style.color = rgba(el._tcol || '#000000', opaOf(v));
        return;
      case 'text_letter_space': el.style.letterSpacing = v + 'px'; return;
      case 'text_line_space': el.style.lineHeight = v ? 'calc(1 + ' + (v / 16) + ')' : 'normal'; return;
      case 'text_decor':
        el.style.textDecoration = v === 'LV_TEXT_DECOR_UNDERLINE' ? 'underline'
          : v === 'LV_TEXT_DECOR_STRIKETHROUGH' ? 'line-through' : 'none';
        return;
      case 'text_align':
        el.style.textAlign = String(v).replace('LV_TEXT_ALIGN_', '').toLowerCase();
        return;

      // ---- 整体
      case 'opa':
        el._opa = opaOf(v);
        el.style.opacity = el._opa;
        return;
      case 'clip_corner': el.style.overflow = v ? 'hidden' : ''; return;
      case 'radius': el.style.borderRadius = v + 'px'; return;

      // ---- 渐变（含两端各自的透明度）
      case 'bg_grad_dir':
      case 'bg_grad_color':
      case 'bg_grad_stop':
      case 'bg_main_opa':
      case 'bg_grad_opa': {
        if (name === 'bg_grad_dir') el._gdir = v;
        else if (name === 'bg_grad_color') el._gcol = v;
        else if (name === 'bg_grad_stop') el._gstop = v;
        else if (name === 'bg_main_opa') el._mainOpa = opaOf(v);
        else el._gradOpa = opaOf(v);
        applyBg(el);
        return;
      }

      default:
        return; // 画布不假装实现，代码仍然正确
    }
  }

  function applyDropShadow(el) {
    var w = el._dshw || 0;
    if (!w) { el.style.filter = 'none'; return; }
    var part = (el._dshx || 0) + 'px ' + (el._dshy || 0) + 'px ' + w + 'px ' +
      rgba(el._dshcol || '#000000', el._dshop == null ? 0.4 : el._dshop);
    el.style.filter = 'drop-shadow(' + part + ')';
  }

  /**
   * 模糊。
   *
   * LVGL 的 blur_radius 模糊的是**对象自身的背景**：子对象是在它之后绘制的，
   * 一点也不会跟着糊。所以这里绝对不能用 `filter: blur()`——
   * CSS 的 filter 会作用到整个子树，给 card 加模糊，卡里的文字和滑块就一起糊了。
   *
   * 改成在对象里放一个铺满的图层，用 backdrop-filter 只糊"它背后已经画好的东西"。
   * 子控件绘制在图层之上，保持清晰。
   *
   * 这是近似，边界说清楚：
   * - 母体不透明：被糊的就是它自己的背景，纯色糊完还是纯色，本来就看不出变化 —— 对。
   * - 母体是渐变/图片：糊的正是自身填充 —— 对。
   * - 母体半透明且 blur_backdrop=0：LVGL 只糊自己那层半透明填充，背后的东西仍是清楚的；
   *   这里会连背后一起糊。CSS 没有"只糊自身填充、把背后的东西原样透出来"的原语，
   *   要做到需要把背景复制一份单独 filter，代价和失真都比收益大，所以接受这个偏差。
   */
  function applyBlur(el) {
    var b = el._blur || 0;
    var first = el.firstChild;
    var layer = first && first.classList && first.classList.contains('el-blur') ? first : null;

    if (!b) {
      if (layer) layer.remove();
      el.style.isolation = '';
      return;
    }

    if (!layer) {
      layer = document.createElement('div');
      layer.className = 'el-blur';
      el.insertBefore(layer, el.firstChild || null);
    }
    /*
     * 负 z-index 的子层只有父级自成一个层叠上下文时，才会待在
     * "父级背景之上、子内容之下"的正确位置；不加 isolation 它会跑到父级背景后面，模糊就白做了。
     */
    el.style.isolation = 'isolate';
    layer.style.backdropFilter = 'blur(' + b + 'px)';
    layer.style.webkitBackdropFilter = 'blur(' + b + 'px)';
  }

  // ---------------------------------------------------------------- 执行

  function render(ops, screenEl, doc, screen) {
    currentAssets = (doc && doc.assets) || {};
    refreshAssetMap(currentAssets);
    screenEl.innerHTML = '';
    screenEl.removeAttribute('style');
    screenEl.style.width = screen.w + 'px';
    screenEl.style.height = screen.h + 'px';

    var map = {};
    var elByNodeId = {};

    /* tabview 的 add_tab 需要同时补一个标签按钮，先记下每页对应的名字 */
    function tabName(ops, index) {
      var n = 0;
      for (var i = 0; i < ops.length; i++) {
        if (ops[i].kind === 'create' && ops[i].ctor === 'lv_tabview_add_tab') {
          if (n === index) return ops[i].args[0].v;
          n += 1;
        }
      }
      return '';
    }

    ops.forEach(function (op) {
      if (op.kind === 'create') {
        /* 纯数据对象：不产生 DOM 元素 */
        if (VIRTUAL[op.ctor]) {
          var host = map[op.parent] || screenEl;
          if (op.ctor === 'lv_chart_add_series') {
            host._serColors = host._serColors || [];
            host._serColors.push(op.args && op.args[0] ? op.args[0].v : '#2196F3');
          }
          map[op.name] = { _vparent: host };
          return;
        }

        /* 返回已存在容器的：直接复用父元素里的那个内部容器 */
        if (ALIAS[op.ctor]) {
          var aliasHost = map[op.parent] || screenEl;
          map[op.name] = aliasHost.querySelector(ALIAS[op.ctor]) || aliasHost;
          return;
        }

        var el;
        if (!op.parent) {
          el = screenEl;                       // 屏幕根就是渲染根，不额外套一层
        } else {
          el = make(op.ctor);
          var p = map[op.parent] || screenEl;

          /* msgbox 的标题 / 正文 / 按钮各有自己的坑位 */
          if (SUBHOST[op.ctor]) {
            var subHost = p.querySelector(SUBHOST[op.ctor]);
            if (subHost) p = subHost;
          }

          /* tabview：页容器挂到 body，同时补一个标签按钮 */
          if (op.ctor === 'lv_tabview_add_tab') {
            var body = p.querySelector('.tab-body') || p;
            var bar = p.querySelector('.tab-bar');
            if (bar) {
              var btn = document.createElement('div');
              btn.className = 'tab-btn';
              btn.innerHTML = '<span class="tab-btn-inner">' + (op.args[0].v || '') + '</span>';
              bar.appendChild(btn);
            }
            body.appendChild(el);
          } else if (op.ctor === 'lv_tileview_add_tile') {
            el.style.left = (op.args[0].v * 100) + '%';
            el.style.top = (op.args[1].v * 100) + '%';
            p.appendChild(el);
          } else if (op.ctor === 'lv_win_add_title' ||
            op.ctor === 'lv_calendar_header_arrow_create') {
            var head = p.querySelector('.win-head, .cal-header');
            if (head) {
              if (op.args) head.textContent = op.args[0].v;
              map[op.name] = head;
              return;
            }
            p.appendChild(el);
          } else {
            p.appendChild(el);
          }
        }
        el.setAttribute('data-node-id', op.nodeId);
        var ti = TEXTARG[op.ctor];
        if (ti != null && op.args && op.args[ti] && op.args[ti].v != null) {
          el.textContent = op.args[ti].v;
        }
        map[op.name] = el;
        elByNodeId[op.nodeId] = el;
        return;
      }

      if (op.kind !== 'call' && op.kind !== 'addstyle') return;

      if (op.kind === 'addstyle') {
        var st = map[op.target];
        var style = doc.styles && doc.styles[op.styleRef];
        if (!st || !style) return;
        // 共享样式在 C 里是 lv_obj_add_style；画布上要展开成逐条属性。
        // 展开表来自 commands.js，和样式定义用的是同一张 STYLE_PROPS。
        global.LV.Commands.styleObjCalls(style).forEach(function (c) {
          var f = H[c.fn];
          if (f) f(st, c.args, map);
          else if (c.fn.indexOf('lv_obj_set_style_') === 0) {
            applyGenericStyle(st, c.fn.slice(17), c.args);
          }
        });
        return;
      }

      var t = map[op.target];
      if (!t) return;
      var h = H[op.fn];
      if (h) h(t, op.args, map);
      else if (op.fn.indexOf('lv_obj_set_style_') === 0) {
        applyGenericStyle(t, op.fn.slice(17), op.args);
      }
    });

    return { map: map, elByNodeId: elByNodeId };
  }

  global.LV.Preview = { render: render, assetToDataUrl: assetToDataUrl };
})(window);

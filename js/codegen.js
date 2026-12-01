/**
 * codegen.js — 调用序列的"构建期"消费者
 *
 * 它做的事只有一件：把 ops 逐条格式化成一模一样的 C 调用。
 * 因为它不重新理解设计，只做"打印"，所以生成结果和画布不会偏离。
 *
 * 产物分六类：
 *   ui_<screen>.c  每个页面一个，纯生成、可覆盖
 *   ui_theme.c     共享样式表，纯生成、可覆盖
 *   ui_assets.c    图片资源，纯生成、可覆盖
 *   ui_events.c    事件回调空实现，只生成一次，之后归用户
 *   ui.h           汇总声明
 */
(function (global) {
  'use strict';

  var INDENT = '    ';

  function cString(s) {
    return '"' + String(s)
      .replace(/\\/g, '\\\\')
      .replace(/"/g, '\\"')
      .replace(/\n/g, '\\n')
      .replace(/\t/g, '\\t') + '"';
  }

  function fmtArg(a) {
    switch (a.t) {
      case 'int': return String(a.v);
      case 'color': return 'lv_color_hex(0x' + String(a.v).replace('#', '').toUpperCase() + ')';
      case 'enum': return String(a.v);
      case 'str': return cString(a.v);
      case 'font': return global.LV.Commands.fontRef(a.v);
      case 'var': return String(a.v);
      case 'bool': return a.v ? 'true' : 'false';
      // 数组 / 点集：C 侧只认符号名，真实值在画布那一侧用
      case 'arr':
      case 'pts': return a.c;
      default: return String(a.v);
    }
  }

  function fmtCreate(op) {
    var args = [op.parent || 'NULL'];
    (op.args || []).forEach(function (a) { args.push(fmtArg(a)); });
    var line = op.name + ' = ' + op.ctor + '(' + args.join(', ') + ');';
    if (!op.guard) return line;

    /*
     * 这个控件依赖一个默认关闭的 LVGL 配置（LV_USE_LOTTIE / LV_USE_3DTEXTURE）。
     * 无条件调用它，在默认配置下就是链接错误——而这恰恰是"导出就能编过"
     * 最容易被打破的地方，只有真的编一次才会暴露。
     *
     * 退成空容器：位置、尺寸、样式照常生效，看到的是占位框而不是编译失败。
     * 打开对应配置后，生成的第一分支立刻变成真控件。
     */
    var p = op.parent || 'NULL';
    return '#if ' + op.guard + '\n' +
      INDENT + line + '\n' +
      INDENT + '#else\n' +
      INDENT + '/* 需要 ' + op.guard + '，当前配置下用空容器占位 */\n' +
      INDENT + op.name + ' = lv_obj_create(' + p + ');\n' +
      INDENT + '#endif';
  }

  function fmtOp(op) {
    if (op.kind === 'create') return fmtCreate(op);
    if (op.kind === 'addstyle') {
      return 'lv_obj_add_style(' + op.target + ', &' + global.LV.Commands.styleVar(op.styleRef) + ', 0);';
    }
    if (op.kind === 'static' || op.kind === 'comment') return '';
    return op.fn + '(' + [op.target].concat(op.args.map(fmtArg)).join(', ') + ');';
  }

  /** 对外可见的对象句柄（local 的临时子对象不进头文件） */
  function globalsOf(ops) {
    return ops.filter(function (o) {
      return o.kind === 'create' && !o.local;
    });
  }

  /** 函数内可见的临时子对象（按钮里的 label、列表条目、tab 容器、series…） */
  function localsOf(ops) {
    return ops.filter(function (o) { return o.kind === 'create' && o.local; });
  }

  // ---------------------------------------------------------------- 单个页面

  function genScreen(doc, screen, ops) {
    var sv = global.LV.Commands.varName(screen.root);
    var globals = globalsOf(ops);
    var locals = localsOf(ops);
    var statics = ops.filter(function (o) { return o.kind === 'static'; });
    var types = {};
    ops.forEach(function (o) {
      if (o.kind === 'create') types[o.name] = o.ret || 'lv_obj_t *';
    });

    var L = [];
    L.push('/**');
    L.push(' * ' + sv + '.c');
    L.push(' * 由 LVGL Web Designer 生成，重新导出会覆盖，请勿手改。');
    L.push(' * 目标：LVGL 9.5   页面：' + screen.w + ' x ' + screen.h);
    L.push(' */');
    L.push('');
    L.push('#include "ui.h"');
    L.push('');

    if (statics.length) {
      L.push('/* ---- 静态数据（数组 / 缓冲区，lv_xxx_set_* 只保存地址） ---- */');
      statics.forEach(function (s) { L.push(s.text); });
      L.push('');
    }

    if (globals.length) {
      L.push('/* ---- 对象句柄 ---- */');
      globals.forEach(function (g) {
        L.push((types[g.name] || 'lv_obj_t *') + ' ' + g.name + ';');
      });
      L.push('');
    }

    L.push('/* ---- 创建 ---- */');
    L.push('void ' + sv + '_create(void)');
    L.push('{');

    if (locals.length) {
      L.push(INDENT + '/* 内部子对象：只在本函数内可见 */');
      locals.forEach(function (o) {
        L.push(INDENT + (types[o.name] || 'lv_obj_t *') + ' ' + o.name + ';');
      });
      L.push('');
    }

    var lastWasCreate = false;
    ops.forEach(function (op) {
      if (op.kind === 'static') return;
      if (op.kind === 'comment') {
        String(op.text).split('\n').forEach(function (ln) { L.push(INDENT + ln); });
        L.push('');
        lastWasCreate = false;
        return;
      }
      if (op.kind === 'create' && lastWasCreate) L.push('');
      L.push(INDENT + fmtOp(op));
      lastWasCreate = op.kind === 'create';
    });

    L.push('');
    L.push(INDENT + '/* 若本页为启动页，在此处加载 */');
    L.push(INDENT + '/* lv_screen_load(' + sv + '); */');
    L.push('}');
    L.push('');
    L.push('/* ---- 销毁 ---- */');
    L.push('void ' + sv + '_destroy(void)');
    L.push('{');
    L.push(INDENT + 'lv_obj_delete(' + sv + ');');
    L.push(INDENT + sv + ' = NULL;');
    L.push('}');
    L.push('');
    return L.join('\n');
  }

  // ---------------------------------------------------------------- 共享样式

  function genTheme(doc, names) {
    var Cmd = global.LV.Commands;
    var L = [];
    L.push('/**');
    L.push(' * ui_theme.c —— 共享样式表');
    L.push(' * 由 LVGL Web Designer 生成，重新导出会覆盖，请勿手改。');
    L.push(' * 多个对象共用同一份 lv_style_t，这是 LVGL 里省 RAM 的正确姿势。');
    L.push(' */');
    L.push('');
    L.push('#include "ui.h"');
    L.push('');

    names.forEach(function (n) {
      L.push('lv_style_t ' + Cmd.styleVar(n) + ';');
    });
    L.push('');
    L.push('void ui_theme_init(void)');
    L.push('{');

    names.forEach(function (n, idx) {
      if (idx > 0) L.push('');
      var v = Cmd.styleVar(n);
      L.push(INDENT + '/* ' + n + ' */');
      L.push(INDENT + 'lv_style_init(&' + v + ');');
      Cmd.styleDefCalls(doc.styles[n]).forEach(function (c) {
        L.push(INDENT + c.fn + '(&' + v + ', ' + c.args.map(fmtArg).join(', ') + ');');
      });
    });

    L.push('}');
    L.push('');
    return L.join('\n');
  }

  // ---------------------------------------------------------------- 事件

  function genEvents(doc, events) {
    var L = [];
    L.push('/**');
    L.push(' * ui_events.c —— 事件回调');
    L.push(' * 本文件只在第一次导出时创建，之后归你所有。');
    L.push(' * 重新生成界面不会覆盖它 —— 生成器只负责在 ui.h 里声明、在页面里绑定。');
    L.push(' */');
    L.push('');
    L.push('#include "ui.h"');
    L.push('');

    events.forEach(function (ev, i) {
      if (i > 0) L.push('');
      L.push('/* ' + ev.screen + ' / ' + ev.node + ' / ' + ev.trigger + ' */');
      L.push('void ' + ev.cb + '(lv_event_t * e)');
      L.push('{');
      L.push(INDENT + 'lv_obj_t * obj = lv_event_get_target_obj(e);');
      L.push(INDENT + '(void)obj;');
      L.push('');
      L.push(INDENT + '/* TODO: 在这里写你的逻辑 */');
      L.push('}');
    });

    if (!events.length) L.push('/* 当前工程还没有配置任何事件 */');
    L.push('');
    return L.join('\n');
  }

  // ---------------------------------------------------------------- 图片资源

  function hexColorToRgb565(hex) {
    var s = String(hex || '#808080').replace('#', '');
    if (s.length === 3) s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
    var r = parseInt(s.slice(0, 2), 16) || 0;
    var g = parseInt(s.slice(2, 4), 16) || 0;
    var b = parseInt(s.slice(4, 6), 16) || 0;
    return ((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3);
  }

  /**
   * 资源字节：有真实像素就用，否则按 w/h 铺一张纯色（明确标注为占位）。
   *
   * cf 决定像素布局：
   *   RGB565    —— 2 字节/像素，小端；不透明，适合照片/底图。
   *   ARGB8888  —— 4 字节/像素，内存序 B,G,R,A（见 lv_color32_t）；带透明，
   *                适合图标。图标必须有 alpha，否则透明区在真机上是一块黑方块。
   */
  function assetBytes(asset) {
    if (!asset) return { w: 1, h: 1, bytes: [0x00, 0x00], placeholder: true, cf: 'RGB565', bpp: 2 };
    var w = Math.max(1, Math.round(asset.w || 1));
    var h = Math.max(1, Math.round(asset.h || 1));
    var cf = asset.cf === 'ARGB8888' ? 'ARGB8888' : 'RGB565';
    var bpp = cf === 'ARGB8888' ? 4 : 2;
    if (asset.px && asset.px.length) {
      return { w: w, h: h, bytes: Array.prototype.slice.call(asset.px),
        placeholder: false, cf: cf, bpp: bpp };
    }
    var v = hexColorToRgb565(asset.color || '#808080');
    var lo = v & 0xFF;
    var hi = (v >> 8) & 0xFF;
    var bytes = [];
    for (var i = 0; i < w * h; i++) bytes.push(lo, hi);
    return { w: w, h: h, bytes: bytes, placeholder: true, cf: 'RGB565', bpp: 2 };
  }

  /*
   * 每个资源的 C 文本按内容缓存：背景图这类大资源有几十万个字节，
   * 每次渲染都重新格式化一遍会拖垮编辑器。键里带抽样校验和，
   * 同名同尺寸但像素换了的情况也会失效重算。
   */
  var assetTextCache = new Map();

  function assetCacheKey(name, a) {
    var px = (a && a.px) || [];
    var step = Math.max(1, Math.floor(px.length / 17));
    var s = px.length | 0;
    for (var i = 0; i < px.length; i += step) s = (s * 31 + (px[i] | 0)) & 0x7FFFFFFF;
    return [name, a && a.w, a && a.h, a && a.cf, s].join('|');
  }

  function assetBlock(name, a) {
    var key = assetCacheKey(name, a);
    if (assetTextCache.has(key)) return assetTextCache.get(key);

    var Cmd = global.LV.Commands;
    var L = [];
    var info = assetBytes(a);
    var sym = Cmd.assetVar(name);
    var stride = info.w * info.bpp;

    L.push('/* ' + name + '  ' + info.w + ' x ' + info.h + '  ' + info.bytes.length + ' 字节' +
      '  ' + info.cf +
      (info.placeholder ? '  [占位图：导入真实图片后替换]' : '') + ' */');
    L.push('static const uint8_t ' + sym + '_map[] = {');

    var row = [];
    for (var i = 0; i < info.bytes.length; i += 12) {
      var chunk = info.bytes.slice(i, i + 12).map(function (b) {
        return '0x' + (b & 0xFF).toString(16).toUpperCase().padStart(2, '0');
      });
      row.push(INDENT + chunk.join(', '));
    }
    L.push(row.join(',\n'));
    L.push('};');
    L.push('');
    L.push('const lv_image_dsc_t ' + sym + ' = {');
    L.push(INDENT + '.header.magic  = LV_IMAGE_HEADER_MAGIC,');
    L.push(INDENT + '.header.cf     = LV_COLOR_FORMAT_' + info.cf + ',');
    L.push(INDENT + '.header.w      = ' + info.w + ',');
    L.push(INDENT + '.header.h      = ' + info.h + ',');
    L.push(INDENT + '.header.stride = ' + stride + ',');
    L.push(INDENT + '.data_size     = sizeof(' + sym + '_map),');
    L.push(INDENT + '.data          = ' + sym + '_map,');
    L.push('};');
    L.push('');

    var text = L.join('\n');
    if (assetTextCache.size > 64) assetTextCache.clear();
    assetTextCache.set(key, text);
    return text;
  }

  function genAssets(doc, names) {
    var L = [];
    L.push('/**');
    L.push(' * ui_assets.c —— 图片资源');
    L.push(' * 由 LVGL Web Designer 生成，重新导出会覆盖，请勿手改。');
    L.push(' * 像素格式：RGB565（2 字节/像素，小端）或 ARGB8888（4 字节/像素，B,G,R,A）。');
    L.push(' * 图标用 ARGB8888 保留透明通道；LVGL 9.x 用 lv_image_dsc_t 描述。');
    L.push(' */');
    L.push('');
    L.push('#include "ui.h"');
    L.push('');

    names.forEach(function (name) {
      L.push(assetBlock(name, (doc.assets || {})[name]));
    });

    return L.join('\n');
  }

  // ---------------------------------------------------------------- 头文件

  function genH(doc, screens, styleNames, events, assetNames) {
    var Cmd = global.LV.Commands;
    assetNames = assetNames || [];
    var L = [];
    L.push('/**');
    L.push(' * ui.h —— 由 LVGL Web Designer 生成');
    L.push(' */');
    L.push('#ifndef UI_H');
    L.push('#define UI_H');
    L.push('');
    L.push('#ifdef __cplusplus');
    L.push('extern "C" {');
    L.push('#endif');
    L.push('');
    L.push('#include "lvgl.h"');
    L.push('');

    if (styleNames.length) {
      L.push('/* 共享样式 */');
      styleNames.forEach(function (n) { L.push('extern lv_style_t ' + Cmd.styleVar(n) + ';'); });
      L.push('');
    }

    if (assetNames.length) {
      L.push('/* 图片资源（定义在 ui_assets.c） */');
      assetNames.forEach(function (n) { L.push('extern const lv_image_dsc_t ' + Cmd.assetVar(n) + ';'); });
      L.push('');
    }

    /*
     * 中文字体。
     *
     * 文案里有汉字时，commands.js 会自动挂 &ui_font_cjkNN，但这个符号
     * 不来自 LVGL 本体，也不在 ui_theme.c 里 —— 不声明的话，导出的工程
     * 第一次编译就报 "ui_font_cjk16 undeclared"。之前只有模拟器编过，
     * 靠的是把 .c 和字体文件一起丢给 gcc，恰好掩盖了这一点。
     *
     * 字体点阵由 lv_font_conv 按实际用到的字符生成（见 sim/font.js），
     * 这里只负责让 C 编译器认得这个符号。
     */
    var fonts = {};
    screens.forEach(function (s) {
      s.ops.forEach(function (op) {
        (op.args || []).forEach(function (a) {
          if (a.t === 'font') fonts[String(a.v)] = true;
        });
      });
    });
    var cjk = Object.keys(fonts).filter(function (f) { return /^cjk\d+$/.test(f); }).sort();
    if (cjk.length) {
      L.push('/* 中文字体（点阵由 lv_font_conv 生成，需把对应 .c 加进工程） */');
      cjk.forEach(function (f) { L.push('LV_FONT_DECLARE(ui_font_' + f + ');'); });
      L.push('');
    }

    L.push('/* 对象句柄 */');
    screens.forEach(function (s) {
      globalsOf(s.ops).forEach(function (g) {
        L.push('extern ' + (g.ret || 'lv_obj_t *') + ' ' + g.name + ';');
      });
    });
    L.push('');

    L.push('/* 初始化 / 页面 */');
    if (styleNames.length) L.push('void ui_theme_init(void);');
    screens.forEach(function (s) {
      var sv = Cmd.varName(s.screen.root);
      L.push('void ' + sv + '_create(void);');
      L.push('void ' + sv + '_destroy(void);');
    });
    L.push('');

    if (events.length) {
      L.push('/* 事件回调（实现在 ui_events.c） */');
      events.forEach(function (ev) { L.push('void ' + ev.cb + '(lv_event_t * e);'); });
      L.push('');
    }

    L.push('#ifdef __cplusplus');
    L.push('}');
    L.push('#endif');
    L.push('');
    L.push('#endif /* UI_H */');
    L.push('');
    return L.join('\n');
  }

  global.LV.Codegen = {
    genScreen: genScreen,
    genTheme: genTheme,
    genAssets: genAssets,
    genEvents: genEvents,
    genH: genH
  };
})(window);

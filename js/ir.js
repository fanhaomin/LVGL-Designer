/**
 * ir.js — 文档模型（IR）
 *
 * 整个编辑器只有这一个真相。画布、属性面板、代码生成器全部读写它。
 * 任何 UI 操作都只能改这里的节点，不能直接改 DOM。
 *
 * doc = {
 *   format, version,
 *   activeScreenId,
 *   screens: [ { id, name, w, h, root } ],
 *   styles:  { 样式名: { bg_color, radius, ... } },
 *   assets:  { 资源名: { w, h, px } }        // px: RGB565 小端字节数组，null 表示占位
 * }
 *
 * node = {
 *   id, type, name,
 *   x, y, w, h,
 *   style?,               // 引用 styles 里的共享样式
 *   events?: [ { trigger, cb } ],
 *   ...fields,            // 其余字段取决于 type，见 manifest.fields
 *   children: node[]
 * }
 */
(function (global) {
  'use strict';

  var seq = 0;

  function uid() {
    seq += 1;
    return 'n' + seq.toString(36) + Math.random().toString(36).slice(2, 6);
  }

  function clone(v) {
    return JSON.parse(JSON.stringify(v));
  }

  function usedNames(root) {
    var set = {};
    (function walk(n) {
      if (n.name) set[n.name] = true;
      (n.children || []).forEach(walk);
    })(root);
    return set;
  }

  function uniqueName(root, type) {
    var base = type.replace(/^lv_/, '');
    var used = usedNames(root);
    var i = 1;
    while (used[base + '_' + i]) i += 1;
    return base + '_' + i;
  }

  function createNode(root, type) {
    var W = global.LV.WIDGETS[type];
    if (!W) throw new Error('unknown widget type: ' + type);
    var node = {
      id: uid(),
      type: type,
      name: uniqueName(root, type),
      x: 24,
      y: 24,
      children: []
    };
    Object.keys(W.init || {}).forEach(function (k) {
      node[k] = W.init[k];
    });
    return node;
  }

  function findNode(root, id) {
    var hit = null;
    (function walk(n, parent) {
      if (hit) return;
      if (n.id === id) { hit = { node: n, parent: parent }; return; }
      (n.children || []).forEach(function (c) { walk(c, n); });
    })(root, null);
    return hit;
  }

  function removeNode(root, id) {
    var found = findNode(root, id);
    if (!found || !found.parent) return false;
    var arr = found.parent.children;
    var i = arr.indexOf(found.node);
    if (i >= 0) arr.splice(i, 1);
    return true;
  }

  function acceptsChildren(node) {
    if (node.isScreen) return true;
    var W = global.LV.WIDGETS[node.type];
    return !!(W && W.acceptChildren);
  }

  // ---------------------------------------------------------------- 屏幕

  function makeScreen(name, w, h) {
    return {
      id: uid(),
      name: name,
      w: w,
      h: h,
      root: {
        id: uid(),
        type: 'lv_obj',
        name: name,
        isScreen: true,
        bg_color: '#12141A',
        bg_opa: 'LV_OPA_COVER',
        radius: 0,
        border_w: 0,
        pad: 0,
        children: []
      }
    };
  }

  function getScreen(doc, id) {
    for (var i = 0; i < doc.screens.length; i++) {
      if (doc.screens[i].id === (id || doc.activeScreenId)) return doc.screens[i];
    }
    return doc.screens[0];
  }

  function uniqueScreenName(doc, base) {
    var used = {};
    doc.screens.forEach(function (s) { used[s.name] = true; });
    if (!used[base]) return base;
    var i = 2;
    while (used[base + '_' + i]) i += 1;
    return base + '_' + i;
  }

  function addScreen(doc, w, h) {
    var name = uniqueScreenName(doc, 'scr_page' + (doc.screens.length + 1));
    var s = makeScreen(name, w || 480, h || 320);
    doc.screens.push(s);
    return s;
  }

  function addStyle(doc, base) {
    base = base || 'style';
    var i = 1;
    while (doc.styles[base + '_' + i]) i += 1;
    var name = base + '_' + i;
    doc.styles[name] = { bg_color: '#2A3140', radius: 8 };
    return name;
  }

  function styleUsers(doc, name) {
    var n = 0;
    doc.screens.forEach(function (s) {
      (function walk(node) {
        if (node.style === name) n += 1;
        (node.children || []).forEach(walk);
      })(s.root);
    });
    return n;
  }

  /** 资源被哪些控件引用（图片 src 指向资源名） */
  function assetUsers(doc, name) {
    var n = 0;
    doc.screens.forEach(function (s) {
      (function walk(node) {
        if (node.type === 'lv_image' && node.src === name) n += 1;
        /* 背景图引用：任意对象的 bg_image_src 都算 */
        if (node.bg_image_src === name) n += 1;
        (node.children || []).forEach(walk);
      })(s.root);
    });
    if (doc.styles) {
      Object.keys(doc.styles).forEach(function (k) {
        if (doc.styles[k] && doc.styles[k].bg_image_src === name) n += 1;
      });
    }
    return n;
  }

  function addAssets(doc) {
    doc.assets = doc.assets || {};
    return doc.assets;
  }

  // ---------------------------------------------------------------- 种子文档

  function seedScreen() {
    var s = makeScreen('scr_main', 480, 320);
    var root = s.root;

    var card = {
      id: uid(), type: 'lv_obj', name: 'card_1',
      x: 24, y: 24, w: 208, h: 128,
      style: 'card',
      children: []
    };
    card.children.push(
      {
        id: uid(), type: 'lv_label', name: 'label_1',
        x: 16, y: 14, text: '设备状态', style: 'title', children: []
      },
      {
        id: uid(), type: 'lv_label', name: 'label_2',
        x: 16, y: 46, text: '温度 26.4 °C', text_color: '#8FA3BF', text_font: '16',
        children: []
      },
      {
        id: uid(), type: 'lv_slider', name: 'slider_1',
        x: 16, y: 86, w: 168, h: 10,
        track_color: '#333A46', ind_color: '#2D7FF9', radius: 5,
        min: 0, max: 100, value: 62, children: []
      }
    );

    var btn = {
      id: uid(), type: 'lv_button', name: 'button_1',
      x: 24, y: 172, w: 132, h: 44,
      bg_color: '#2D7FF9', bg_opa: 'LV_OPA_COVER', radius: 8,
      text: '开始采集', text_color: '#FFFFFF', text_font: '20',
      events: [{ trigger: 'LV_EVENT_CLICKED', cb: 'on_button_1_clicked' }],
      children: []
    };

    var sw = {
      id: uid(), type: 'lv_switch', name: 'switch_1',
      x: 180, y: 180, w: 52, h: 28,
      track_color: '#333A46', ind_color: '#2D7FF9', checked: true, children: []
    };

    var bar = {
      id: uid(), type: 'lv_bar', name: 'bar_1',
      x: 24, y: 240, w: 300, h: 12,
      track_color: '#333A46', ind_color: '#34C759', radius: 6,
      min: 0, max: 100, value: 68, children: []
    };

    var chk = {
      id: uid(), type: 'lv_checkbox', name: 'checkbox_1',
      x: 24, y: 272, text: '自动上报', text_color: '#C9D1DC', text_font: '16',
      checked: false, children: []
    };

    root.children.push(card, btn, sw, bar, chk);
    return s;
  }

  function newDoc(w, h) {
    var s = seedScreen();
    if (w && h) { s.w = w; s.h = h; }
    return {
      format: 'lvgl-webdesigner',
      version: 2,
      activeScreenId: s.id,
      screens: [s],
      styles: {
        card: {
          bg_color: '#1E2430', bg_opa: 'LV_OPA_COVER', radius: 12,
          border_width: 1, border_color: '#2A3140', pad_all: 12
        },
        title: { text_color: '#FFFFFF', text_font: '20' }
      },
      /*
       * 图片资源。px 为 RGB565 小端字节数组；null 表示占位图。
       * 正式工程里 px 由导入器产出（浏览器解码 PNG → RGB565），
       * 这里先给一个 8x8 占位，保证生成的 C 代码在真机上有东西可显示、
       * 而不是一个不存在的裸标识符。
       */
      assets: {
        img_logo: { w: 8, h: 8, px: null, color: '#3A4252' }
      },

      /*
       * 工程级设置：中文字体源与字号档位。
       * 服务端按这里生成 ui_font_cjk<字号>.c，控件 text_font 的可选值也跟着它走。
       */
      settings: {
        fontFamily: 'simhei',
        fontSizes: [14, 16, 20]
      }
    };
  }

  /**
   * 旧字段名 → LVGL 真实属性名。
   * 这些是早期手写 manifest 留下的别名，属性表接上真实头文件后就该消失。
   */
  var RENAME = {
    border_w: 'border_width',
    shadow_w: 'shadow_width',
    pad: 'pad_all',
    font_size: 'text_font'
  };

  function renameKeys(obj) {
    if (!obj || typeof obj !== 'object') return;
    Object.keys(RENAME).forEach(function (from) {
      if (obj[from] !== undefined) {
        if (obj[RENAME[from]] === undefined) obj[RENAME[from]] = obj[from];
        delete obj[from];
      }
    });
  }

  /** 兼容 v1 文档（单屏幕） */
  function migrate(doc) {
    /* settings 是后来加的：老工程 JSON 没有这字段，补默认值（不覆盖已有值） */
    doc.settings = doc.settings || { fontFamily: 'simhei', fontSizes: [14, 16, 20] };
    if (doc.screens) return doc;
    if (doc.root && doc.screen) {
      doc.screens = [{
        id: uid(), name: doc.root.name || 'scr_main',
        w: doc.screen.w, h: doc.screen.h, root: doc.root
      }];
      doc.activeScreenId = doc.screens[0].id;
      doc.styles = doc.styles || {};
      doc.assets = doc.assets || {};
      doc.version = 2;
      delete doc.root;
      delete doc.screen;
    }
    if (!doc.assets) doc.assets = {};

    // 字段名统一到 LVGL 真实属性名（幂等）
    if (!doc.version || doc.version < 3) {
      doc.screens.forEach(function (s) {
        (function walk(n) {
          renameKeys(n);
          (n.children || []).forEach(walk);
        })(s.root);
      });
      Object.keys(doc.styles || {}).forEach(function (k) { renameKeys(doc.styles[k]); });
      doc.version = 3;
    }
    return doc;
  }

  // ---------------------------------------------------------------- 撤销

  /*
   * 大资源（整屏背景图这类）的点阵是几十万个数字的数组，直接 stringify 的话
   * 每次点选/拖动/改属性都要序列化好几 MB、再存 80 份快照——这是编辑器卡顿的
   * 主因。快照时把 px 数组换成占位符，真数组留在注册表里按引用共享；
   * undo/redo 时再从注册表还原。数组内容本身从不复制。
   */
  var PX_TOKEN_PREFIX = '__lv_px_ref:';
  var pxSeq = 0;
  var pxTokenOf = new WeakMap();   // Array -> 占位符（同一数组永远同一个 token）
  var pxRegistry = new Map();      // 占位符 -> Array

  function stringifyDoc(doc) {
    return JSON.stringify(doc, function (key, value) {
      if (key === 'px' && Array.isArray(value)) {
        var t = pxTokenOf.get(value);
        if (!t) {
          t = PX_TOKEN_PREFIX + (++pxSeq) + ':' + value.length;
          pxTokenOf.set(value, t);
          pxRegistry.set(t, value);
        }
        return t;
      }
      return value;
    });
  }

  function hydrateDoc(parsed) {
    (function walk(n) {
      if (Array.isArray(n)) { n.forEach(walk); return; }
      if (n && typeof n === 'object') {
        Object.keys(n).forEach(function (k) {
          var v = n[k];
          if (typeof v === 'string' && v.indexOf(PX_TOKEN_PREFIX) === 0) {
            var arr = pxRegistry.get(v);
            if (arr) { n[k] = arr; return; }
          }
          walk(v);
        });
      }
    })(parsed);
    return parsed;
  }

  function History(limit) {
    this.limit = limit || 80;
    this.stack = [];
    this.index = -1;
  }
  History.prototype.reset = function (doc) {
    this.stack = [stringifyDoc(doc)];
    this.index = 0;
  };
  History.prototype.push = function (doc) {
    var snap = stringifyDoc(doc);
    if (this.stack[this.index] === snap) return false;
    this.stack = this.stack.slice(0, this.index + 1);
    this.stack.push(snap);
    if (this.stack.length > this.limit) this.stack.shift();
    this.index = this.stack.length - 1;
    return true;
  };
  History.prototype.canUndo = function () { return this.index > 0; };
  History.prototype.canRedo = function () { return this.index < this.stack.length - 1; };
  History.prototype.undo = function () {
    if (!this.canUndo()) return null;
    this.index -= 1;
    return hydrateDoc(JSON.parse(this.stack[this.index]));
  };
  History.prototype.redo = function () {
    if (!this.canRedo()) return null;
    this.index += 1;
    return hydrateDoc(JSON.parse(this.stack[this.index]));
  };

  global.LV.IR = {
    uid: uid,
    clone: clone,
    createNode: createNode,
    findNode: findNode,
    removeNode: removeNode,
    acceptsChildren: acceptsChildren,
    makeScreen: makeScreen,
    getScreen: getScreen,
    addScreen: addScreen,
    addStyle: addStyle,
    styleUsers: styleUsers,
    assetUsers: assetUsers,
    addAssets: addAssets,
    newDoc: newDoc,
    migrate: migrate,
    History: History
  };
})(window);

/**
 * app.js — 编辑器外壳
 *
 * 只做三件事：把 UI 事件翻译成对 IR 的修改、把 IR 交给 commands.js 编译、
 * 把编译结果同时喂给画布与代码面板。它自己不做任何"渲染"或"生成"。
 */
(function (global) {
  'use strict';

  var LV = global.LV;
  var IR = LV.IR;

  /*
   * 画布是"所有页面平铺"，所以没有唯一的 #screen —— 每个 board 里各有一个。
   * screenEl 一直指向**当前活动那一页**的 .screen，坐标换算、命中判断都用它；
   * boardEls 记住每一页的 DOM，重建时按 screenId 取。
   */
  var screenEl = null;
  var boardsEl = document.getElementById('boards');
  var boardEls = {};
  var deviceEl = boardsEl;      /* 缩放作用在整排画板上，不再有单个设备外壳 */
  var deviceMeta = document.getElementById('device-meta');
  var paletteEl = document.getElementById('palette');
  var treeEl = document.getElementById('tree');
  var stylesEl = document.getElementById('styles');
  var pagesEl = document.getElementById('pages');
  var inspectorEl = document.getElementById('inspector');
  var inspectorName = document.getElementById('inspector-name');
  var codeEl = document.getElementById('code');
  var tabsEl = document.getElementById('code-tabs');
  var opsCount = document.getElementById('ops-count');
  var appEl = document.getElementById('app');

  var TRIGGERS = [
    'LV_EVENT_CLICKED',
    'LV_EVENT_VALUE_CHANGED',
    'LV_EVENT_PRESSED',
    'LV_EVENT_RELEASED',
    'LV_EVENT_LONG_PRESSED',
    'LV_EVENT_READY',
    'LV_EVENT_CANCEL'
  ];

  var state = {
    doc: IR.newDoc(480, 320),
    history: new IR.History(80),
    selectedId: null,
    styleEdit: null,
    screenOps: {},
    activeScreenId: null,
    tabKey: null,
    raw: {},
    fontRaw: {},
    propSearch: '',
    propOpen: {},
    /* 属性面板两级 tab：一级切「常用/样式/事件」，二级是样式分类的锚点导航 */
    propMainTab: 'basic',
    palQuery: '',
    zoom: 100,
    demoKey: null
  };
  state.activeScreenId = state.doc.activeScreenId;

  // ---------------------------------------------------------------- 基础

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  /**
   * 造一个 <svg><use href="#id"></svg>。
   * 图标全在 index.html 的精灵里，这里只负责引用 —— 不引外链，
   * 所以 file:// 直接打开也不会掉图。
   */
  var SVGNS = 'http://www.w3.org/2000/svg';
  function icon(id, cls) {
    var svg = document.createElementNS(SVGNS, 'svg');
    svg.setAttribute('class', 'ico' + (cls ? ' ' + cls : ''));
    var use = document.createElementNS(SVGNS, 'use');
    use.setAttribute('href', '#' + id);
    svg.appendChild(use);
    return svg;
  }

  /** 控件对应的图标 id，查不到就退成"容器" */
  function widgetIcon(type) {
    return (LV.WICON && LV.WICON[type]) || 'w-obj';
  }

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function hlC(src) {
    return esc(src)
      .replace(/(\/\*[\s\S]*?\*\/|\/\/[^\n]*)/g, '<span class="c">$1</span>')
      .replace(/(&quot;[^&]*?&quot;)/g, '<span class="s">$1</span>')
      .replace(/\b(lv_obj_t|lv_style_t|lv_event_t|void|int|static|const|NULL)\b/g, '<span class="k">$1</span>')
      .replace(/\b(0x[0-9A-Fa-f]+)\b/g, '<span class="n">$1</span>')
      .replace(/\b(lv_[a-z0-9_]+)\b/g, '<span class="f">$1</span>');
  }

  function currentScreen() {
    return IR.getScreen(state.doc, state.activeScreenId);
  }

  var fontTimer = 0;
  /*
   * 脏标记：文档没动过就不必再问字体服务。loadFontTabs 每次都要把
   * 整个 doc stringify 一遍（几十万个 px 元素逐个走过 replacer），
   * 挂在「打开代码面板」这种高频动作上纯属浪费。
   */
  var fontStale = true;
  function scheduleFontTabs() {
    /* 文案改了字体点阵也要跟着变，但别在拖拽的每一帧都去请求 */
    fontStale = true;
    clearTimeout(fontTimer);
    fontTimer = setTimeout(loadFontTabs, 600);
  }

  function pushHistory() {
    state.history.push(state.doc);
    syncToolbar();
    scheduleFontTabs();
    markDirty();
  }

  function syncToolbar() {
    document.getElementById('btn-undo').disabled = !state.history.canUndo();
    document.getElementById('btn-redo').disabled = !state.history.canRedo();
  }

  // ---------------------------------------------------------------- 编译 + 渲染

  function compileAll() {
    var map = {};
    state.doc.screens.forEach(function (s) {
      map[s.id] = LV.Commands.build(state.doc, s.id);
    });
    state.screenOps = map;
    return map;
  }

  /**
   * 把所有页面铺到画布上。
   *
   * 全量重建，不做增量 diff：页面通常就两三个，每页几十个元素，
   * 重建的代价远小于"增量同步出错、某一页停在旧状态"的排查成本。
   * 选中态在重建后按 selectedId 重新标一遍，所以重建对用户是无感的。
   */
  function renderCanvas(only) {
    /*
     * 拖拽时每帧都全量重建所有画板会明显掉帧（每页几十个元素 × 页数）。
     * 只重画正在动的那一块就够 —— 其它页的文档内容这一刻没变。
     */
    if (only && boardEls[only]) {
      var one = IR.getScreen(state.doc, only);
      var o = LV.Preview.render(state.screenOps[only] || [], boardEls[only].screen, state.doc, one);
      Object.keys(o.elByNodeId).forEach(function (id) {
        o.elByNodeId[id].classList.toggle('selected', id === state.selectedId);
      });
      boardEls[only].elByNodeId = o.elByNodeId;
      return;
    }

    var ops = state.screenOps;
    boardsEl.innerHTML = '';
    boardEls = {};

    state.doc.screens.forEach(function (s) {
      var active = s.id === state.activeScreenId;

      var board = el('div', 'board' + (active ? ' is-active' : ''));
      board.dataset.screenId = s.id;

      var head = el('div', 'board-head');
      /*
       * 页面名字就长在画板头上，不再在顶部另列一排。
       * 名字跟着画板走，画板 8 个一行换行，名字自然也 8 个一行 ——
       * 既不会往右顶出屏幕，也不用维护两套"当前页"状态。
       * 它同时是可点的页签：.page-tab 还在，切页/测试脚本都不用改。
       */
      var tab = el('button', 'page-tab' + (active ? ' active' : ''), s.name);
      tab.dataset.screenId = s.id;
      tab.title = '切到 ' + s.name;
      tab.addEventListener('click', function () { switchScreen(s.id); });
      head.appendChild(tab);
      head.appendChild(el('span', 'board-size', s.w + ' × ' + s.h));
      board.appendChild(head);

      var device = el('div', 'device');
      var screen = el('div', 'screen');
      device.appendChild(screen);
      board.appendChild(device);
      boardsEl.appendChild(board);

      var out = LV.Preview.render(ops[s.id] || [], screen, state.doc, s);
      Object.keys(out.elByNodeId).forEach(function (id) {
        out.elByNodeId[id].classList.toggle('selected', active && id === state.selectedId);
      });

      boardEls[s.id] = { board: board, device: device, screen: screen, elByNodeId: out.elByNodeId };
    });

    applyZoom(state.zoom);
    layoutBoards();
    markActiveScreen();
  }

  /**
   * 缩放只作用在画板内容上，不作用在画板标题上。
   *
   * 之前把 zoom 挂在整排画板上，25% 的时候画板名只有 3px —— 等于没有标题，
   * 一屏十几个板根本分不清哪个是哪个。标题是"坐标"，不该跟着内容一起缩。
   */
  function applyZoom(pct) {
    var k = pct / 100;
    Object.keys(boardEls).forEach(function (id) {
      boardEls[id].device.style.zoom = k;
    });
  }

  /**
   * 一行最多 8 块画板，超过就换行。
   *
   * 上限不是拍出来的：一排铺到十几块的时候，"适应窗口"会把 960 宽压到 8%，
   * 字全糊；不压就得横向滚几千像素，滚过去就忘了自己在看哪一页。
   * 8 个刚好是"全屏能一眼扫完"的量级，再多就该换行了。
   *
   * 用前 8 个页面的**实际宽度**算容器上限，而不是取最大值乘 8 ——
   * 页面尺寸可以不一样（480 和 960 混着），取最大值会让窄页那边留一大片空白，
   * 明明放得下第 9 个却硬换行了。
   */
  var PER_ROW = 8;
  function layoutBoards() {
    var sc = state.doc.screens;
    var n = Math.min(PER_ROW, sc.length);
    var k = state.zoom / 100;
    var w = 0;
    /* 用缩放后的宽度：zoom 会真的改变布局尺寸，按原尺寸算会留出一大片空 */
    for (var i = 0; i < n; i++) w += Math.round(sc[i].w * k);
    w += 56 * Math.max(0, n - 1) + 16;      /* 56 = 列间距，16 = .boards 左右内边距 */
    boardsEl.style.maxWidth = w + 'px';
  }

  /**
   * 给当前这一页的 .screen 挂上 id="screen"。
   *
   * 画布上现在同时有好几块 .screen，但"当前页"只有一个 —— id 必须唯一，
   * 而工具脚本（drive/zoom-test/props-test）、书签、控制台里那句
   * document.querySelector('#screen ...') 都还指望它存在。
   * 与其改一圈调用方，不如让 id 跟着活动画板走。
   */
  function markActiveScreen() {
    Object.keys(boardEls).forEach(function (k) { boardEls[k].screen.removeAttribute('id'); });
    var cur = boardEls[state.activeScreenId];
    if (cur) cur.screen.id = 'screen';
    screenEl = cur ? cur.screen : null;
  }

  /**
   * 换一页：只改"哪块是当前"，不重建画布。
   * 重建会把刚点下去的那个元素换掉，pointerdown 后续的拖拽就断了。
   */
  function setActiveScreen(id) {
    if (state.activeScreenId === id) return false;
    state.activeScreenId = id;
    state.doc.activeScreenId = id;
    state.selectedId = null;
    state.styleEdit = null;
    state.tabKey = 'screen:' + id;

    Object.keys(boardEls).forEach(function (k) {
      boardEls[k].board.classList.toggle('is-active', k === id);
    });
    markActiveScreen();

    var s = currentScreen();
    syncResField(s);
    deviceMeta.textContent = s.w + ' × ' + s.h;
    renderPages();
    renderTree();
    renderStyles();
    renderInspector();
    renderCodeBody();
    renderTabs();
    syncToolbar();
    return true;
  }

  function renderAll() {
    compileAll();
    renderCanvas();
    renderPages();
    renderTree();
    renderStyles();
    renderInspector();
    renderCodeBody();   // 先渲染正文（顺带重建文本清单），页签才能拿到最新 labels
    renderTabs();
    renderAssetsPanel();   /* 资源面板常驻：换工程/导入/撤销后列表必须跟着变 */
    renderFontPanel();
    syncToolbar();
    deviceMeta.textContent = currentScreen().w + ' × ' + currentScreen().h;
  }

  // ---------------------------------------------------------------- 缩放
  /*
   * 用 CSS 的 zoom 而不是 transform:scale。
   * 区别在布局：zoom 会让元素在文档流里真的占那么大，舞台的居中与滚动都还成立；
   * transform 不参与布局，放大后会溢出到舞台外面且滚不到。
   * 代价是坐标换算要说清楚：指针位移是"屏幕像素"，除以缩放比才是画布像素。
   */

  var ZOOM_STEPS = [25, 50, 75, 100, 125, 150, 200, 300];
  var zoomValEl = document.getElementById('btn-zoom-reset');
  var stageEl = document.getElementById('stage');
  var stageInnerEl = document.querySelector('.stage-inner');

  function syncZoomLabel() {
    zoomValEl.textContent = state.zoom + '%';
    zoomValEl.classList.toggle('off', state.zoom !== 100);
  }

  /**
   * 把舞台的留白撑到"一个视口"那么大。
   *
   * 焦点缩放的前提是内容能在视口里被挪到任何位置。内容比视口小的时候，
   * 靠布局居中会让 scroll 恒为 0，滚轮一缩就从中心长大，鼠标在右下角也没用。
   * 所以居中的活儿交给滚动位置（centerStage），布局只负责给出足够的余量。
   */
  function layoutStage() {
    var w = stageEl.clientWidth || 800;
    var h = stageEl.clientHeight || 600;
    stageInnerEl.style.setProperty('--stage-pad', (Math.max(w, h) + 48) + 'px');
  }

  /**
   * 摆正视野：装得下就居中，装不下就回到内容左上角。
   *
   * 原来一律取"可滚动范围中点"。可 layoutStage 给的 --stage-pad 是每边约一个
   * 视口，多画板平铺时内容比视口宽得多，中点就落在画板区的正中间 ——
   * 19 页时首尾都看不见，看起来像被一直"往后顶"。
   *
   * 现在按内容尺寸分两种：
   *   内容 < 视口：中点（留白对称，中点即居中，焦点缩放也需要这个滚动余量）
   *   内容 > 视口：滚到画板区左上角，第一页和顶部导航条都在视野里
   */
  function centerStage() {
    var st = stageEl.getBoundingClientRect();
    var nav = pagesEl.getBoundingClientRect();
    var boards = boardsEl.getBoundingClientRect();
    var wrap = boardsEl.parentNode.getBoundingClientRect();

    var wide = boards.width + 48 > stageEl.clientWidth;
    var tall = (wrap.bottom - nav.top + 48) > stageEl.clientHeight;

    stageEl.scrollLeft = wide
      ? Math.max(0, stageEl.scrollLeft + (boards.left - st.left) - 24)
      : Math.round((stageEl.scrollWidth - stageEl.clientWidth) / 2);
    stageEl.scrollTop = tall
      ? Math.max(0, stageEl.scrollTop + (nav.top - st.top) - 24)
      : Math.round((stageEl.scrollHeight - stageEl.clientHeight) / 2);
  }

  /**
   * 设置缩放。
   *
   * anchor 是视口坐标 {x, y}：滚轮缩放时以指针为锚点，缩放前后
   * 指针底下的那块画布内容保持不动——鼠标在哪就从哪长。不传就以设备中心为锚点。
   *
   * 补偿滚动位置不能靠"内容原点 + padding"去推——设备上方还有分页条，
   * 左上方偏移量在水平和垂直方向并不相同，硬算必然差几十像素。
   * 这里改成直接量设备的实际矩形：先记下锚点对应的画布坐标，
   * 缩放后看看设备跑到了哪，再把滚动量差值补回去。
   */
  function setZoom(pct, anchor) {
    pct = Math.max(ZOOM_STEPS[0], Math.min(ZOOM_STEPS[ZOOM_STEPS.length - 1], Math.round(pct)));
    if (pct === state.zoom) { syncZoomLabel(); return; }

    var prev = state.zoom;
    var box = deviceEl.getBoundingClientRect();
    var ax = anchor ? anchor.x : box.left + box.width / 2;
    var ay = anchor ? anchor.y : box.top + box.height / 2;
    /* 锚点落在画布坐标系里的哪个点（旧比例下换算） */
    var u = (ax - box.left) / (prev / 100);
    var v = (ay - box.top) / (prev / 100);

    state.zoom = pct;
    applyZoom(pct);
    layoutBoards();
    syncZoomLabel();

    /*
     * 先强制重排再量新矩形：不重排的话拿到的是缩放前的布局，
     * 滚动补偿会按旧尺寸算，放大后左上角滚不到。
     */
    void deviceEl.offsetHeight;
    var after = deviceEl.getBoundingClientRect();
    var k = pct / 100;
    /* 要让画布点 (u,v) 仍压在锚点上，设备左上角该在哪 */
    stageEl.scrollLeft += Math.round(after.left - (ax - u * k));
    stageEl.scrollTop += Math.round(after.top - (ay - v * k));
  }

  function zoomStep(dir, anchor) {
    var cur = state.zoom;
    var next = cur;
    var i;
    if (dir > 0) {
      for (i = 0; i < ZOOM_STEPS.length; i++) {
        if (ZOOM_STEPS[i] > cur) { next = ZOOM_STEPS[i]; break; }
      }
    } else {
      for (i = ZOOM_STEPS.length - 1; i >= 0; i--) {
        if (ZOOM_STEPS[i] < cur) { next = ZOOM_STEPS[i]; break; }
      }
    }
    setZoom(next, anchor);
  }

  function fitZoom() {
    /*
     * "适应窗口"要装下**所有**画板，而且得按换行之后的形状算：
     * 一排是 N 个、一共几行、最宽的那一行有多宽 —— 只把总宽加起来算，
     * 换行之后会得出一个离谱的小比例。
     */
    var sc = state.doc.screens;
    if (!sc.length) return;
    var per = Math.min(PER_ROW, sc.length);
    var rows = Math.ceil(sc.length / per);

    var rowW = 0, maxRowW = 0, maxH = 0;
    sc.forEach(function (s, i) {
      rowW += s.w;
      if ((i + 1) % per === 0 || i === sc.length - 1) {
        maxRowW = Math.max(maxRowW, rowW);
        rowW = 0;
      }
      maxH = Math.max(maxH, s.h);
    });
    maxRowW += 56 * (per - 1);                       /* 列间距 */
    var totalH = rows * maxH + (rows - 1) * 74;      /* 74 = 行间距 44 + 画板标题约 30 */

    /* 减掉分页条和下面那行标注，否则"适应"等于贴边 */
    var availW = stageEl.clientWidth - 96;
    var availH = stageEl.clientHeight - 132;
    var k = Math.min(availW / maxRowW, availH / totalH, 3);
    setZoom(Math.max(ZOOM_STEPS[0], Math.floor(k * 100)));
    centerStage();
  }

  /** 回到默认视图：100% 且居中（点百分比数字 / Ctrl+0 都走这里） */
  function resetView() {
    setZoom(100);
    centerStage();
  }

  /** 只同步画布与代码，不动属性面板（避免输入框失焦） */
  function sync() {
    compileAll();
    /*
     * 输入框每敲一个字都走这里。全量重建所有画板的话，一个颜色条拖下来
     * 每帧都在重建几十个控件的 DOM —— 卡顿就是从这来的。
     * 节点编辑只会影响当前页；改共享样式才可能波及其它页（state.styleEdit 有值）。
     */
    renderCanvas(state.styleEdit ? null : state.activeScreenId);
    renderCodeBody();
    renderStyles();
  }

  // ---------------------------------------------------------------- 控件库

  /**
   * 控件库：36 个控件平铺没法用，按 LVGL 官方的分类分组，并支持搜索。
   * 搜索同时匹配中文名、C 类型名和构造函数名 —— 想找 lv_scale 时不用先想起"刻度"。
   */
  function buildPalette() {
    paletteEl.innerHTML = '';

    var box = el('input', 'pal-search');
    box.type = 'search';
    box.placeholder = '搜索 ' + Object.keys(LV.WIDGETS).length + ' 个控件…';
    box.value = state.palQuery || '';
    box.addEventListener('input', function () {
      state.palQuery = box.value;
      renderPaletteList();
      // 重渲染后焦点会丢，敲第二个字就断
      var again = paletteEl.querySelector('.pal-search');
      if (again) {
        again.focus();
        again.setSelectionRange(again.value.length, again.value.length);
      }
    });
    paletteEl.appendChild(box);

    var list = el('div', 'pal-list');
    paletteEl.appendChild(list);
    renderPaletteList();
  }

  function renderPaletteList() {
    var list = paletteEl.querySelector('.pal-list');
    if (!list) return;
    list.innerHTML = '';

    var q = String(state.palQuery || '').trim().toLowerCase();
    var hit = 0;

    LV.CATEGORIES.forEach(function (cat) {
      var types = Object.keys(LV.WIDGETS).filter(function (t) {
        var W = LV.WIDGETS[t];
        if (W.cat !== cat.id) return false;
        if (!q) return true;
        return t.indexOf(q) >= 0 ||
          W.label.toLowerCase().indexOf(q) >= 0 ||
          W.ctor.indexOf(q) >= 0;
      });
      if (!types.length) return;

      list.appendChild(el('div', 'pal-cat', cat.label));

      var grid = el('div', 'pal-grid');
      types.forEach(function (type) {
        var W = LV.WIDGETS[type];
        var b = el('div', 'pal-btn');
        var glyph = el('div', 'glyph');
        glyph.appendChild(icon(widgetIcon(type)));
        b.appendChild(glyph);
        b.appendChild(el('div', 'pal-name', W.label));
        b.title = type + '  →  ' + W.ctor + '()' +
          (W.needs ? '\n需要 ' + W.needs : '');
        b.addEventListener('click', function () { addWidget(type); });
        grid.appendChild(b);
        hit += 1;
      });
      list.appendChild(grid);
    });

    if (!hit) {
      list.appendChild(el('div', 'pal-empty', '没有匹配「' + state.palQuery + '」的控件'));
    }
  }

  function addWidget(type) {
    var W = LV.WIDGETS[type];
    var parent = currentScreen().root;

    var sel = IR.findNode(currentScreen().root, state.selectedId);
    if (sel) {
      if (IR.acceptsChildren(sel.node)) parent = sel.node;
      else if (sel.parent) parent = sel.parent;
    }

    var node = IR.createNode(currentScreen().root, type);
    var pw = parent.w || currentScreen().w;
    var ph = parent.h || currentScreen().h;
    var nw = node.w || W.size[0];
    var nh = node.h || W.size[1];
    node.x = Math.max(4, Math.round((pw - nw) / 2));
    node.y = Math.max(4, Math.round((ph - nh) / 2));

    /*
     * 连加多个控件时不能全部叠在同一个中心点 —— 那样用户点了三次
     * 只能看到最上面那个，还以为没加进去。这里做一个级联：位置被占就往右下挪。
     */
    var occupied = {};
    parent.children.forEach(function (c) {
      occupied[Math.round(c.x) + ',' + Math.round(c.y)] = true;
    });
    var guard = 0;
    while (occupied[node.x + ',' + node.y] && guard < 60) {
      node.x += 12;
      node.y += 12;
      if (node.x + nw > pw) { node.x = 4; node.y += 24; }
      if (node.y + nh > ph) node.y = 4;
      guard += 1;
    }

    parent.children.push(node);
    state.selectedId = node.id;
    state.styleEdit = null;
    pushHistory();
    renderAll();
  }

  // ---------------------------------------------------------------- 页面

  /**
   * 顶部导航条：只放"总量 + 跳页 + 新建"，不再罗列每一页的名字。
   *
   * 原来这里把所有页签平铺成一行，页面一多就把 .stage-inner（width:max-content）
   * 撑到两三千像素：名字跑出屏幕，下面的画板也被推得找不到。而每块画板头上
   * 本来就有名字，顶上再列一遍纯属重复 —— 重复的那份还不会跟着画板换行。
   *
   * 现在名字归画板，全部页名收进下拉里，想跳到第 15 页不用在画布里找。
   */
  function renderPages() {
    pagesEl.innerHTML = '';
    var sc = state.doc.screens;

    pagesEl.appendChild(el('span', 'pages-count', '共 ' + sc.length + ' 页'));

    var jump = el('select', 'page-jump');
    jump.title = '跳到某一页';
    sc.forEach(function (s, i) {
      var o = document.createElement('option');
      o.value = s.id;
      o.textContent = (i + 1) + ' · ' + s.name;
      if (s.id === state.activeScreenId) o.selected = true;
      jump.appendChild(o);
    });
    jump.addEventListener('change', function () { switchScreen(jump.value); });
    pagesEl.appendChild(jump);

    var add = el('button', 'page-add');
    add.appendChild(icon('i-plus'));
    add.title = '新建页面';
    add.addEventListener('click', function () {
      var cur = currentScreen();
      var s = IR.addScreen(state.doc, cur.w, cur.h);
      /* 新页继承当前页尺寸：多画板并排时，尺寸不一样的板会一眼看出高低不齐 */
      state.activeScreenId = s.id;
      state.doc.activeScreenId = s.id;
      state.selectedId = null;
      state.styleEdit = null;
      state.tabKey = 'screen:' + s.id;
      pushHistory();
      renderAll();
      syncResField(s);
      /*
       * 滚到新板。renderAll 之后才滚 —— boardEls 是重建后的，
       * 之前那批 DOM 已经被丢掉了。
       */
      scrollToBoard(s.id);
    });
    pagesEl.appendChild(add);

    syncPageTabs();
  }

  /** 画板头上的页签由 renderCanvas 生成，激活态在这里统一对齐 */
  function syncPageTabs() {
    var tabs = document.querySelectorAll('.page-tab');
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].classList.toggle('active', tabs[i].dataset.screenId === state.activeScreenId);
    }
  }

  function switchScreen(id) {
    var changed = setActiveScreen(id);
    if (changed) renderCanvas();
    /* 只滚到"能看见"，不完全居中：每次切页都把画面甩到中央，眼睛要重新找位置 */
    scrollToBoard(id);
  }

  /** 把某块画板滚进视口；已经完全可见就不动 */
  function scrollToBoard(id) {
    var b = boardEls[id] && boardEls[id].board;
    if (!b) return;
    var r = b.getBoundingClientRect();
    var st = stageEl.getBoundingClientRect();
    if (r.left >= st.left && r.right <= st.right && r.top >= st.top && r.bottom <= st.bottom) return;
    stageEl.scrollLeft += (r.left - st.left) - (st.width - r.width) / 2;
    stageEl.scrollTop += (r.top - st.top) - (st.height - r.height) / 2;
  }

  function deletePage() {
    if (state.doc.screens.length <= 1) {
      alert('至少要保留一个页面');
      return;
    }
    var s = currentScreen();
    var i = state.doc.screens.indexOf(s);
    state.doc.screens.splice(i, 1);
    switchScreen(state.doc.screens[Math.max(0, i - 1)].id);
    pushHistory();
  }

  // ---------------------------------------------------------------- 图层

  /** node 是否包含 id（含自身） */
  function contains(node, id) {
    if (node.id === id) return true;
    var kids = node.children || [];
    for (var i = 0; i < kids.length; i++) {
      if (contains(kids[i], id)) return true;
    }
    return false;
  }

  /** 节点在画布上的占用尺寸：优先实例值，否则退回控件默认值 */
  function nodeBox(n) {
    var W = LV.WIDGETS[n.type] || {};
    var d = W.size || [100, 40];
    return { w: n.w || d[0], h: n.h || d[1] };
  }

  function renderTree() {
    treeEl.innerHTML = '';
    (function walk(node, depth) {
      var row = el('div', 'tree-row' + (node.id === state.selectedId ? ' active' : ''));
      row.dataset.nodeId = node.id;
      row.style.paddingLeft = (6 + depth * 12) + 'px';
      var tg = el('span', 't-glyph');
      tg.appendChild(icon(widgetIcon(node.type)));
      row.appendChild(tg);
      row.appendChild(el('span', 't-name', node.name));
      if (node.style) row.appendChild(el('span', 't-style', node.style));
      row.appendChild(el('span', 't-type', node.type.replace('lv_', '')));
      row.addEventListener('click', function (e) {
        e.stopPropagation();
        select(node.id);
      });
      /* 屏幕根是整棵树的宿主，拖它没有意义 */
      if (!node.isScreen) {
        row.draggable = true;
        row.addEventListener('dragstart', function (e) {
          treeDrag.id = node.id;
          if (e.dataTransfer) {
            e.dataTransfer.effectAllowed = 'move';
            /* Firefox 不 setData 就不会真正开始拖 */
            e.dataTransfer.setData('text/plain', node.id);
          }
          row.classList.add('dragging');
        });
        row.addEventListener('dragend', function () {
          row.classList.remove('dragging');
          clearDropMark();
          treeDrag.id = null;
        });
      }
      treeEl.appendChild(row);
      (node.children || []).forEach(function (c) { walk(c, depth + 1); });
    })(currentScreen().root, 0);
  }

  /*
   * 选中态只切 class，不重建画布。点一下控件就重建所有画板的 DOM，
   * 在带大背景图的工程里每次点击都是几百毫秒的卡 —— 而 DOM 结构根本没变。
   */
  function syncSelection() {
    Object.keys(boardEls).forEach(function (sid) {
      var els = boardEls[sid].elByNodeId;
      var active = sid === state.activeScreenId;
      Object.keys(els).forEach(function (nid) {
        els[nid].classList.toggle('selected', active && nid === state.selectedId);
      });
    });
  }

  function select(id) {
    state.styleEdit = null;
    if (state.selectedId === id) { renderTree(); renderStyles(); renderInspector(); return; }
    state.selectedId = id;
    syncSelection();
    renderTree();
    renderStyles();
    renderInspector();
  }

  /* ---------------------------------------------------------------- 图层拖拽
   *
   * 图层的行序 == 父节点的 children 顺序 == 绘制顺序（后创建的画在上面）。
   * 所以拖拽不需要额外的 z 字段：改数组顺序就是改真实层级，
   * 画布、生成的 C 代码、导出 JSON 三处同时跟着变。
   */

  var treeDrag = { id: null, row: null, pos: null };

  function clearDropMark() {
    if (treeDrag.row) {
      treeDrag.row.classList.remove('drop-before', 'drop-after', 'drop-into');
    }
    treeDrag.row = null;
    treeDrag.pos = null;
  }

  /**
   * 把 nodeId 移到 targetId 的前面 / 后面 / 里面。
   * 返回 true 表示 IR 真的变了（历史栈与重绘交给调用方）。
   */
  function moveNodeTo(nodeId, targetId, pos) {
    var screen = currentScreen();
    var root = screen.root;
    var src = IR.findNode(root, nodeId);
    var tgt = IR.findNode(root, targetId);
    if (!src || !src.parent || !tgt) return false;
    if (src.node === tgt.node) return false;
    /* 拖进自己的子树会让这个节点从树上消失（自己成了自己的祖先） */
    if (contains(src.node, tgt.node.id)) return false;

    var destArr;
    var destIdx;
    if (pos === 'into') {
      if (!(tgt.node.isScreen || IR.acceptsChildren(tgt.node))) return false;
      if (!tgt.node.children) tgt.node.children = [];
      destArr = tgt.node.children;
      destIdx = destArr.length;
    } else {
      if (!tgt.parent) return false;      /* 屏幕根没有兄弟，不能前后插 */
      destArr = tgt.parent.children;
      destIdx = destArr.indexOf(tgt.node) + (pos === 'after' ? 1 : 0);
    }

    var fromArr = src.parent.children;
    var fromIdx = fromArr.indexOf(src.node);
    var newParent = pos === 'into' ? tgt.node : tgt.parent;

    fromArr.splice(fromIdx, 1);
    /* 同一个父级里往后移，取出元素后目标下标会前移一位 */
    if (destArr === fromArr && destIdx > fromIdx) destIdx -= 1;
    destArr.splice(destIdx, 0, src.node);

    /* 换了父级，原来的绝对坐标可能落在新容器外面。夹回来，
       否则用户看到的是"控件被拖没了"（其实只是跑到裁剪区外）。 */
    if (newParent !== src.parent) {
      var b = nodeBox(src.node);
      var pb = newParent.isScreen
        ? { w: screen.w, h: screen.h }
        : nodeBox(newParent);
      src.node.x = Math.max(0, Math.min(src.node.x, Math.max(0, pb.w - b.w)));
      src.node.y = Math.max(0, Math.min(src.node.y, Math.max(0, pb.h - b.h)));
    }
    return true;
  }

  /** 当前指针落在哪一行、要插到该行的哪个位置 */
  function dropTargetAt(e) {
    if (!treeDrag.id) return null;
    var row = e.target.closest ? e.target.closest('.tree-row') : null;
    if (!row || !row.dataset.nodeId) return null;

    var root = currentScreen().root;
    var dragged = IR.findNode(root, treeDrag.id);
    var tgt = IR.findNode(root, row.dataset.nodeId);
    if (!dragged || !tgt) return null;
    /* 落在自己或自己的子孙上：合法位置不存在，连提示都不给 */
    if (contains(dragged.node, tgt.node.id)) return null;

    var r = row.getBoundingClientRect();
    var p = (e.clientY - r.top) / (r.height || 1);
    var canInto = tgt.node.isScreen || IR.acceptsChildren(tgt.node);
    var pos;
    if (canInto && p > 0.3 && p < 0.7) pos = 'into';
    else if (p < 0.5) pos = tgt.parent ? 'before' : 'into';
    else pos = tgt.parent ? 'after' : 'into';
    return { row: row, id: tgt.node.id, pos: pos };
  }

  treeEl.addEventListener('dragover', function (e) {
    if (!treeDrag.id) return;
    var t = dropTargetAt(e);
    if (!t) { clearDropMark(); return; }
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    if (treeDrag.row !== t.row || treeDrag.pos !== t.pos) {
      clearDropMark();
      treeDrag.row = t.row;
      treeDrag.pos = t.pos;
      t.row.classList.add('drop-' + t.pos);
    }
    /* 树本身可滚动：拖到上下边缘自动滚，否则拖不远 */
    var box = treeEl.getBoundingClientRect();
    if (e.clientY < box.top + 26) treeEl.scrollTop -= 9;
    else if (e.clientY > box.bottom - 26) treeEl.scrollTop += 9;
  });

  treeEl.addEventListener('dragleave', function (e) {
    if (e.target === treeEl) clearDropMark();
  });

  treeEl.addEventListener('drop', function (e) {
    if (!treeDrag.id) return;
    var t = dropTargetAt(e);
    e.preventDefault();
    var id = treeDrag.id;
    clearDropMark();
    treeDrag.id = null;
    if (!t) return;
    if (!moveNodeTo(id, t.id, t.pos)) return;
    pushHistory();
    renderAll();
  });

  function moveLayer(dir) {
    var found = IR.findNode(currentScreen().root, state.selectedId);
    if (!found || !found.parent) return;
    var sib = found.parent.children[found.parent.children.indexOf(found.node) + dir];
    if (!sib) return;
    /* dir>0 = 排到兄弟之后（更靠前），dir<0 = 排到兄弟之前 */
    if (!moveNodeTo(found.node.id, sib.id, dir > 0 ? 'after' : 'before')) return;
    pushHistory();
    renderAll();
  }

  // ---------------------------------------------------------------- 样式库

  function renderStyles() {
    stylesEl.innerHTML = '';
    var names = Object.keys(state.doc.styles || {});
    if (!names.length) {
      stylesEl.appendChild(el('div', 'style-empty', '还没有共享样式'));
      return;
    }
    names.sort().forEach(function (name) {
      var row = el('div', 'style-row' + (state.styleEdit === name ? ' active' : ''));
      var dot = el('span', 's-dot');
      dot.style.background = (state.doc.styles[name].bg_color || '#888888');
      row.appendChild(dot);
      row.appendChild(el('span', 's-name', name));
      row.appendChild(el('span', 's-count', String(IR.styleUsers(state.doc, name))));
      var del = el('button', 's-del');
      del.appendChild(icon('i-x'));
      del.title = '删除样式';
      del.addEventListener('click', function (e) {
        e.stopPropagation();
        deleteStyle(name);
      });
      row.appendChild(del);
      row.addEventListener('click', function () { editStyle(name); });
      stylesEl.appendChild(row);
    });
  }

  function editStyle(name) {
    state.styleEdit = name;
    state.selectedId = null;
    renderCanvas();
    renderTree();
    renderStyles();
    renderInspector();
  }

  function deleteStyle(name) {
    if (!confirm('删除样式 ' + name + '？使用它的对象会失去这层外观。')) return;
    delete state.doc.styles[name];
    state.doc.screens.forEach(function (s) {
      (function walk(n) {
        if (n.style === name) delete n.style;
        (n.children || []).forEach(walk);
      })(s.root);
    });
    if (state.styleEdit === name) state.styleEdit = null;
    pushHistory();
    renderAll();
  }

  function newStyle() {
    var name = IR.addStyle(state.doc, 'style');
    state.styleEdit = name;
    state.selectedId = null;
    pushHistory();
    renderAll();
  }

  // ---------------------------------------------------------------- 属性面板

  /**
   * 属性面板：一级 tab 切大块（常用 / 样式 / 事件），样式页再按 12 个分类分组。
   *
   * 样式页一次性列出全部属性（不再有"显示全部"开关，也不再只显示一组），
   * 二级 tab 退化成锚点导航：点一下就滚到对应分组，滚轮滚动时自动高亮当前组。
   * 这样"想找某个属性"靠搜索和跳转，"想浏览全部"直接往下滚 —— 两者不打架。
   *
   * 重渲染会重建整块 DOM（属性行很多），所以这里保存/恢复滚动位置，
   * 否则改一个颜色就会跳回面板顶部。
   */
  function renderInspector() {
    var keepScroll = inspectorEl.scrollTop;
    renderInspectorBody();
    if (inspectorEl.scrollTop !== keepScroll) inspectorEl.scrollTop = keepScroll;
  }

  function renderInspectorBody() {
    inspectorEl.innerHTML = '';
    inspectorEl.onscroll = null;   /* 样式页的滚动高亮不能残留到其它页 */

    if (state.styleEdit) {
      renderStyleInspector(state.styleEdit);
      return;
    }

    var found = IR.findNode(currentScreen().root, state.selectedId);
    if (!found) {
      inspectorName.textContent = '';
      inspectorEl.appendChild(el('div', 'empty-hint', '在画布或图层中选择一个对象'));
      return;
    }

    var node = found.node;
    var W = LV.WIDGETS[node.type];
    inspectorName.textContent = node.type;

    /* 一级 tab：消息数标一下"已设属性数"，样式页有改动时一眼看得见 */
    var setTotal = 0;
    LV.PROPS.forEach(function (p) { if (propIsSet(node, p.name)) setTotal++; });
    var tabs = [
      { id: 'basic', label: '常用', badge: '' },
      { id: 'style', label: '样式', badge: setTotal ? String(setTotal) : '' },
      { id: 'events', label: '事件', badge: (node.events || []).length ? String((node.events || []).length) : '' }
    ];
    var bar = el('div', 'main-tabs');
    tabs.forEach(function (t) {
      var b = el('button', 'main-tab' + (state.propMainTab === t.id ? ' active' : ''), t.label);
      if (t.badge) b.appendChild(el('span', 'tab-badge', t.badge));
      b.addEventListener('click', function () {
        state.propMainTab = t.id;
        inspectorEl.scrollTop = 0;   /* 切页从顶部看起 */
        renderInspector();
      });
      bar.appendChild(b);
    });
    inspectorEl.appendChild(bar);

    /* 搜索框全局常驻：在「常用」页也能搜样式属性，输入后自动切到样式页 */
    inspectorEl.appendChild(buildPropToolbar());

    if (state.propMainTab === 'basic') renderBasicTab(node, W);
    else if (state.propMainTab === 'style') {
      renderPropGroups(node, W);
    } else {
      inspectorEl.appendChild(el('div', 'grp-title', '事件'));
      inspectorEl.appendChild(buildEventsSection(node));
    }
  }

  /** 常用 tab：标识 / 共享样式 / 布局 / 控件专属 —— 编辑时改得最多的部分 */
  function renderBasicTab(node, W) {
    inspectorEl.appendChild(el('div', 'grp-title', '标识'));
    inspectorEl.appendChild(buildNameField(node));

    inspectorEl.appendChild(el('div', 'grp-title', '共享样式'));
    inspectorEl.appendChild(buildStyleRefField(node));

    if (!node.isScreen) {
      inspectorEl.appendChild(el('div', 'grp-title', '布局'));
      ['x', 'y', 'w', 'h'].forEach(function (k) {
        if (k === 'w' || k === 'h') { if (!W.fixed) return; }
        inspectorEl.appendChild(buildField(node, k));
      });
    }

    var ownFields = (W.fields || []).filter(function (f) {
      return !LV.PROP[f] && f !== 'x' && f !== 'y' && f !== 'w' && f !== 'h';
    });
    if (ownFields.length) {
      inspectorEl.appendChild(el('div', 'grp-title', '控件属性'));
      ownFields.forEach(function (f) { inspectorEl.appendChild(buildField(node, f)); });
    }

    if (W.needs || W.note) {
      var nt = el('div', 'prop-note widget-note');
      if (W.needs) nt.appendChild(el('span', 'need-badge', '需要 ' + W.needs));
      if (W.note) nt.appendChild(el('span', null, W.note));
      inspectorEl.appendChild(nt);
    }

    if (node.isScreen) {
      inspectorEl.appendChild(el('div', 'grp-title', '页面'));
      var del = el('button', 'wide-btn danger', '删除此页面');
      del.addEventListener('click', deletePage);
      inspectorEl.appendChild(del);
    }
  }

  // ---------------------------------------------------------------- 完整属性

  /** 搜索框（属性默认全部显示，不再需要"显示全部"开关） */
  function buildPropToolbar() {
    var box = el('div', 'prop-toolbar');

    var search = el('input', 'prop-search');
    search.type = 'search';
    search.placeholder = '搜索属性（中/英文，如 模糊 / blur）';
    search.value = state.propSearch;
    search.addEventListener('input', function () {
      state.propSearch = search.value;
      /* 搜索结果跨所有分类，必须确保在「样式」页 —— 否则搜了也看不见 */
      if (state.propSearch) state.propMainTab = 'style';
      inspectorEl.scrollTop = 0;   /* 搜索结果从顶部看起 */
      renderInspector();
      // 重渲染后把焦点还给搜索框，否则每敲一个字就掉焦点
      var again = inspectorEl.querySelector('.prop-search');
      if (again) {
        again.focus();
        again.setSelectionRange(again.value.length, again.value.length);
      }
    });
    box.appendChild(search);

    return box;
  }

  function propIsSet(target, name) {
    var v = target[name];
    return v !== undefined && v !== null && v !== '';
  }

  function propMatches(p, q) {
    return (p.name.toLowerCase().indexOf(q) >= 0) ||
      (p.label.indexOf(q) >= 0) ||
      (p.group.indexOf(q) >= 0);
  }

  /**
   * 样式属性：12 个分类全部展开，属性全量列出（不再有"显示全部"开关）。
   *
   * 二级 tab 不再"切走"其他组，而是当锚点用：点一下滚到该组，滚动时自动高亮
   * 当前所在组。搜索时跨组过滤，只留下有命中的组，此时不画 tab（结果跨组，
   * 画 tab 反而误导）。
   */
  function renderPropGroups(node, W) {
    var q = state.propSearch.trim().toLowerCase();

    /* 共享样式是真实存在的第二层：node 自己没设、但引用的样式里设了，
       LVGL 里就是 lv_obj_add_style 提供的值。面板必须如实标注。 */
    var inherited = (node.style && state.doc.styles) ? state.doc.styles[node.style] : null;

    var groups = LV.PROP_GROUPS.map(function (grp) {
      var all = LV.PROPS.filter(function (p) {
        if (p.name === 'x' || p.name === 'y' || p.name === 'width' || p.name === 'height') return false;
        return p.group === grp.id;
      });
      var items = q ? all.filter(function (p) { return propMatches(p, q); }) : all;
      return {
        grp: grp, all: all, items: items,
        setCount: all.filter(function (p) { return propIsSet(node, p.name); }).length
      };
    }).filter(function (g) { return g.all.length && g.items.length; });

    if (!groups.length) {
      inspectorEl.appendChild(el('div', 'prop-empty',
        q ? '没有匹配「' + state.propSearch + '」的属性' : '没有可显示的属性'));
      return;
    }

    var strip = null;
    if (!q) {
      strip = el('div', 'sub-tabs');
      groups.forEach(function (g) {
        var b = el('button', 'sub-tab', g.grp.label);
        if (g.setCount) b.appendChild(el('span', 'tab-badge', String(g.setCount)));
        b.dataset.group = g.grp.id;
        b.addEventListener('click', function () {
          var head = inspectorEl.querySelector('[data-group-head="' + g.grp.id + '"]');
          if (!head) return;
          var rel = head.getBoundingClientRect().top -
            inspectorEl.getBoundingClientRect().top + inspectorEl.scrollTop;
          inspectorEl.scrollTo({ top: Math.max(0, rel - subTabPad(strip)), behavior: 'smooth' });
        });
        strip.appendChild(b);
      });
      inspectorEl.appendChild(strip);
    }

    groups.forEach(function (g) {
      var head = el('div', 'grp-title prop-group-head');
      head.dataset.groupHead = g.grp.id;
      head.appendChild(el('span', 'pg-name', g.grp.label));
      head.appendChild(el('span', 'pg-meta', g.setCount + ' / ' + g.all.length));
      inspectorEl.appendChild(head);

      var body = el('div', 'prop-body');
      g.items.forEach(function (p) { body.appendChild(buildPropRow(node, p, inherited)); });
      inspectorEl.appendChild(body);
    });

    if (strip) bindGroupScrollSpy(strip, groups);
  }

  /** 二级 tab 是吸顶的，锚点滚动要留出「一级 tab + 二级 tab」的高度 */
  function subTabPad(strip) {
    var bar = inspectorEl.querySelector('.main-tabs');
    return (bar ? bar.offsetHeight : 0) + strip.offsetHeight + 6;
  }

  /** 滚动时把当前所在分组对应的二级 tab 高亮 */
  function bindGroupScrollSpy(strip, groups) {
    var heads = groups.map(function (g) {
      return inspectorEl.querySelector('[data-group-head="' + g.grp.id + '"]');
    }).filter(Boolean);
    if (!heads.length) return;

    function spy() {
      var top0 = inspectorEl.getBoundingClientRect().top;
      var pad = subTabPad(strip) + 2;
      var current = heads[0];
      heads.forEach(function (h) {
        if (h.getBoundingClientRect().top - top0 <= pad) current = h;
      });
      var id = current.dataset.groupHead;
      Array.prototype.forEach.call(strip.querySelectorAll('.sub-tab'), function (b) {
        b.classList.toggle('active', b.dataset.group === id);
      });
    }

    var raf = 0;
    inspectorEl.onscroll = function () {
      if (raf) return;
      raf = requestAnimationFrame(function () { raf = 0; spy(); });
    };
    spy();
  }

  /** 单个样式属性行 */
  function buildPropRow(target, p, inherited) {
    var isSet = propIsSet(target, p.name);
    var isInherited = !isSet && inherited && inherited[p.name] !== undefined && inherited[p.name] !== '';
    var wrap = el('div', 'prop-row' + (isSet ? ' is-set' : ' unset'));
    wrap.dataset.prop = p.name;

    var left = el('div', 'pr-left');
    left.appendChild(el('span', 'pr-label', p.label));
    var code = el('span', 'pr-code', p.name +
      (isInherited ? '  · 来自样式 ' + target.style : ''));
    if (isInherited) code.classList.add('inh');
    left.appendChild(code);
    wrap.appendChild(left);

    var ctrl = el('div', 'pr-ctrl');
    var input;

    // 指针类：需要资源或结构，不给假输入框。
    // 例外：bg_image_src 的值就是资源库里的图片名，任意对象（页面根、容器、
    // 控件）都能用它铺背景图，C 侧生成 lv_obj_set_style_bg_image_src(&ui_img_xxx)。
    if (p.kind === 'ptr') {
      if (p.name === 'bg_image_src') {
        var bgSel = el('select');
        bgSel.dataset.field = p.name;
        var bgNone = el('option', null, '（无）');
        bgNone.value = '';
        bgSel.appendChild(bgNone);
        Object.keys(state.doc.assets || {}).sort().forEach(function (n) {
          var o = el('option', null, n);
          o.value = n;
          bgSel.appendChild(o);
        });
        bgSel.value = target[p.name] || '';
        bgSel.addEventListener('change', function () {
          if (bgSel.value) target[p.name] = bgSel.value;
          else delete target[p.name];
          wrap.classList.toggle('unset', !bgSel.value);
          wrap.classList.toggle('is-set', !!bgSel.value);
          pushHistory();
          sync();
        });
        ctrl.appendChild(bgSel);
        wrap.appendChild(ctrl);
        return wrap;
      }
      wrap.classList.add('disabled');
      var hint = el('span', 'pr-ptr', '需资源');
      hint.title = p.needsResource || '需要指针/结构体，不能直接填值';
      wrap.appendChild(hint);
      return wrap;
    }

    if (p.kind === 'color') {
      input = el('input');
      input.type = 'color';
      input.value = isSet ? target[p.name] : '#000000';
      input.dataset.field = p.name;
      input.addEventListener('input', function () {
        target[p.name] = input.value;
        wrap.classList.remove('unset');
        wrap.classList.add('is-set');
        sync();
      });
      input.addEventListener('change', function () {
        pushHistory();
        renderInspector();
        renderTabs();
      });
      ctrl.appendChild(input);
      var hex = el('span', 'pr-hex', isSet ? String(target[p.name]).toUpperCase() : '—');
      input.addEventListener('input', function () {
        hex.textContent = input.value.toUpperCase();
      });
      ctrl.appendChild(hex);

    } else if (p.kind === 'opa') {
      input = el('select');
      input.dataset.field = p.name;
      [['LV_OPA_COVER', '100%'], ['LV_OPA_80', '80%'], ['LV_OPA_50', '50%'],
      ['LV_OPA_40', '40%'], ['LV_OPA_20', '20%'], ['LV_OPA_TRANSP', '透明']]
        .forEach(function (o) {
          var opt = el('option', null, o[1]);
          opt.value = o[0];
          input.appendChild(opt);
        });
      input.value = isSet ? target[p.name] : 'LV_OPA_COVER';
      input.addEventListener('change', function () {
        target[p.name] = input.value;
        pushHistory();
        sync();
        renderInspector();
      });
      ctrl.appendChild(input);

    } else if (p.kind === 'bool') {
      input = el('input');
      input.type = 'checkbox';
      input.dataset.field = p.name;
      input.checked = isSet ? !!target[p.name] : false;
      input.addEventListener('change', function () {
        target[p.name] = input.checked;
        pushHistory();
        sync();
        renderInspector();
      });
      ctrl.appendChild(input);

    } else if (p.kind === 'font') {
      input = el('input');
      input.type = 'text';
      input.dataset.field = p.name;
      input.setAttribute('list', 'font-sizes');
      input.value = isSet ? target[p.name] : '';
      input.placeholder = '未设置';
      input.addEventListener('input', function () {
        target[p.name] = input.value;
        wrap.classList.toggle('unset', input.value === '');
        wrap.classList.toggle('is-set', input.value !== '');
        sync();
      });
      input.addEventListener('change', function () {
        pushHistory();
        renderInspector();
        renderTabs();
      });
      ctrl.appendChild(input);
      /* text_font 的可选档位：前几个是 montserrat（纯西文，LVGL 内置），
         cjk 开头的是按工程设置生成的中文字体点阵 —— 「字体」弹窗改了字号要跟着重建 */
      var st = state.doc.settings || {};
      var cjkSizes = Array.isArray(st.fontSizes) ? st.fontSizes : [14, 16, 20];
      var sizesKey = cjkSizes.join(',');
      var dl = document.getElementById('font-sizes');
      if (!dl || dl.dataset.sizes !== sizesKey) {
        if (dl) dl.remove();
        dl = el('datalist');
        dl.id = 'font-sizes';
        dl.dataset.sizes = sizesKey;
        /* 不列出来用户根本不知道有 cjkNN 这回事，只能靠猜 */
        ['14', '16', '20', '24', '28'].concat(cjkSizes.map(function (s) { return 'cjk' + s; }))
          .forEach(function (v) {
            var o = el('option');
            o.value = v;
            dl.appendChild(o);
          });
        inspectorEl.appendChild(dl);
      }

    } else if (p.kind === 'enum' && p.enums) {
      input = el('select');
      input.dataset.field = p.name;
      var blank = el('option', null, '未设置');
      blank.value = '';
      input.appendChild(blank);
      p.enums.forEach(function (v) {
        var o = el('option', null, v.replace(/^LV_[A-Z_]*?_/, '').toLowerCase());
        o.value = v;
        o.title = v;
        input.appendChild(o);
      });
      input.value = isSet ? target[p.name] : '';
      input.addEventListener('change', function () {
        if (input.value) target[p.name] = input.value;
        else delete target[p.name];
        pushHistory();
        sync();
        renderInspector();
      });
      ctrl.appendChild(input);

    } else if (p.kind === 'enum') {
      // 没有可靠枚举列表的（如 layout），给文本输入，允许填 LVGL 常量名
      input = el('input');
      input.type = 'text';
      input.dataset.field = p.name;
      input.value = isSet ? target[p.name] : '';
      input.placeholder = 'LVGL 常量名';
      input.addEventListener('input', function () {
        target[p.name] = input.value;
        wrap.classList.toggle('unset', input.value === '');
        wrap.classList.toggle('is-set', input.value !== '');
        sync();
      });
      input.addEventListener('change', function () {
        pushHistory();
        renderInspector();
        renderTabs();
      });
      ctrl.appendChild(input);

    } else {
      input = el('input');
      input.type = 'number';
      input.step = '1';
      input.dataset.field = p.name;
      input.value = isSet ? target[p.name] : '';
      input.placeholder = '未设置';
      input.addEventListener('input', function () {
        if (input.value === '') { delete target[p.name]; }
        else { target[p.name] = Number(input.value); }
        // 即时标记，但不重渲染 —— 否则输入框会在打字过程中丢失焦点
        wrap.classList.toggle('unset', input.value === '');
        wrap.classList.toggle('is-set', input.value !== '');
        sync();
      });
      input.addEventListener('change', function () {
        pushHistory();
        renderInspector();
        renderTabs();
      });
      ctrl.appendChild(input);
    }

    wrap.appendChild(ctrl);

    if (isSet) {
      var clr = el('button', 'pr-clear');
      clr.appendChild(icon('i-x'));
      clr.title = '清除（回到 LVGL 默认值）';
      clr.addEventListener('click', function () {
        delete target[p.name];
        pushHistory();
        sync();
        renderInspector();
        renderTabs();
      });
      wrap.appendChild(clr);
    }

    return wrap;
  }

  function renderStyleInspector(name) {
    var style = state.doc.styles[name];
    inspectorName.textContent = '共享样式 · ' + IR.styleUsers(state.doc, name) + ' 处使用';

    inspectorEl.appendChild(el('div', 'grp-title', '标识'));
    var wrap = el('div', 'field');
    wrap.appendChild(el('label', null, '名称'));
    var input = el('input');
    input.type = 'text';
    input.value = name;
    input.addEventListener('change', function () {
      var v = input.value.replace(/[^A-Za-z0-9_]/g, '_');
      if (!v || state.doc.styles[v]) { input.value = name; return; }
      renameStyle(name, v);
      name = v;
    });
    wrap.appendChild(input);
    inspectorEl.appendChild(wrap);

    inspectorEl.appendChild(buildPropToolbar());

    /*
     * 共享样式的属性编辑和对象是同一套 UI —— 因为 lv_style_set_x 和
     * lv_obj_set_style_x 的属性名、类型完全一致。这里只多一条提示：
     * 改这里会影响所有引用它的对象。
     */
    inspectorEl.appendChild(el('div', 'prop-note',
      '修改会同时影响 ' + IR.styleUsers(state.doc, name) + ' 个引用对象；只生成一份 lv_style_t。'));

    renderPropGroups(style, { fields: [] });
  }

  function renameStyle(from, to) {
    var s = state.doc.styles[from];
    delete state.doc.styles[from];
    state.doc.styles[to] = s;
    state.doc.screens.forEach(function (sc) {
      (function walk(n) {
        if (n.style === from) n.style = to;
        (n.children || []).forEach(walk);
      })(sc.root);
    });
    state.styleEdit = to;
    pushHistory();
    renderAll();
  }

  function buildStyleRefField(node) {
    var wrap = el('div', 'field');
    wrap.appendChild(el('label', null, '样式'));
    var sel = el('select');
    var none = el('option', null, '（无）');
    none.value = '';
    sel.appendChild(none);
    Object.keys(state.doc.styles || {}).sort().forEach(function (n) {
      var o = el('option', null, n);
      o.value = n;
      sel.appendChild(o);
    });
    sel.value = node.style || '';
    sel.addEventListener('change', function () {
      if (sel.value) node.style = sel.value;
      else delete node.style;
      pushHistory();
      sync();
      renderTree();
    });
    wrap.appendChild(sel);
    return wrap;
  }

  function buildNameField(node) {
    var wrap = el('div', 'field');
    wrap.appendChild(el('label', null, '名称'));
    var input = el('input');
    input.type = 'text';
    input.value = node.name;
    input.addEventListener('change', function () {
      var v = input.value.replace(/[^A-Za-z0-9_]/g, '_');
      if (/^[0-9]/.test(v)) v = '_' + v;
      if (!v) v = 'obj';
      node.name = v;
      input.value = v;
      if (node.isScreen) {
        var s = currentScreen();
        s.name = v;
        renderPages();
      }
      pushHistory();
      renderTree();
      sync();
    });
    wrap.appendChild(input);
    return wrap;
  }

  function buildEventsSection(node) {
    var box = el('div', 'events');
    if (!node.events) node.events = [];

    node.events.forEach(function (ev, i) {
      var row = el('div', 'event-row');

      var sel = el('select');
      TRIGGERS.forEach(function (t) {
        var o = el('option', null, t.replace('LV_EVENT_', ''));
        o.value = t;
        sel.appendChild(o);
      });
      sel.value = ev.trigger;
      sel.addEventListener('change', function () {
        ev.trigger = sel.value;
        pushHistory();
        sync();
      });

      var cb = el('input');
      cb.type = 'text';
      cb.value = ev.cb;
      cb.title = '回调函数名（在 ui_events.c 里实现）';
      cb.addEventListener('change', function () {
        var v = cb.value.replace(/[^A-Za-z0-9_]/g, '_') || 'on_event';
        ev.cb = v;
        cb.value = v;
        pushHistory();
        sync();
        renderTabs();
      });

      var rm = el('button', 'mini', '×');
      rm.title = '移除事件';
      rm.addEventListener('click', function () {
        node.events.splice(i, 1);
        pushHistory();
        renderInspector();
        sync();
        renderTabs();
      });

      row.appendChild(sel);
      row.appendChild(cb);
      row.appendChild(rm);
      box.appendChild(row);
    });

    var add = el('button', 'wide-btn', '+ 绑定事件');
    add.addEventListener('click', function () {
      node.events.push({
        trigger: 'LV_EVENT_CLICKED',
        cb: 'on_' + node.name + '_clicked'
      });
      pushHistory();
      renderInspector();
      sync();
      renderTabs();
    });
    box.appendChild(add);
    return box;
  }

  function buildField(target, key) {
    var F = LV.FIELDS[key];
    if (!F) return el('div', 'prop-empty', key + '（未定义编辑器）');
    var wrap = el('div', 'field');
    wrap.appendChild(el('label', null, F.label));

    var input;

    // 资源引用：从 doc.assets 里选，生成时变成 &ui_img_xxx
    if (F.type === 'asset') {
      input = el('select');
      input.dataset.field = key;
      Object.keys(state.doc.assets || {}).sort().forEach(function (n) {
        var o = el('option', null, n);
        o.value = n;
        input.appendChild(o);
      });
      input.value = target[key] || '';
      input.addEventListener('change', function () {
        target[key] = input.value;
        pushHistory();
        sync();
        renderTabs();
      });
      wrap.appendChild(input);
      return wrap;
    }

    if (F.type === 'color') {
      var has = target[key] != null && target[key] !== '';
      var row = el('div', 'color-row' + (has ? '' : ' unset'));
      input = el('input');
      input.type = 'color';
      input.value = has ? target[key] : '#000000';
      input.dataset.field = key;
      var hex = el('span', 'hex', has ? String(target[key]).toUpperCase() : '未设置');
      input.addEventListener('input', function () {
        target[key] = input.value;
        row.classList.remove('unset');
        hex.textContent = input.value.toUpperCase();
        sync();
      });
      input.addEventListener('change', function () { pushHistory(); });
      row.appendChild(input);
      row.appendChild(hex);
      wrap.appendChild(row);
      return wrap;
    }

    if (F.type === 'select') {
      input = el('select');
      input.dataset.field = key;
      F.options.forEach(function (o) {
        var opt = el('option', null, o[1]);
        opt.value = o[0];
        input.appendChild(opt);
      });
      input.value = target[key] != null ? String(target[key]) : F.options[0][0];
      input.addEventListener('change', function () {
        target[key] = input.value;
        pushHistory();
        sync();
      });
      wrap.appendChild(input);
      return wrap;
    }

    if (F.type === 'checkbox') {
      wrap.className = 'field checkbox-field';
      input = el('input');
      input.type = 'checkbox';
      input.dataset.field = key;
      input.checked = !!target[key];
      input.addEventListener('change', function () {
        target[key] = input.checked;
        pushHistory();
        sync();
      });
      wrap.appendChild(input);
      return wrap;
    }

    if (F.type === 'textarea') {
      input = el('textarea');
      input.dataset.field = key;
      input.rows = Math.min(6, Math.max(2, String(target[key] || '').split('\n').length + 1));
      input.value = target[key] != null ? target[key] : '';
      input.addEventListener('input', function () {
        target[key] = input.value;
        sync();
      });
      input.addEventListener('change', function () {
        pushHistory();
        renderInspector();
        renderTabs();
      });
      wrap.appendChild(input);
      return wrap;
    }

    // 对象引用：下拉选本页的其他对象，生成时变成 ui_xxx
    if (F.type === 'node') {
      input = el('select');
      input.dataset.field = key;
      var none = el('option', null, '（无）');
      none.value = '';
      input.appendChild(none);
      (function walk(n) {
        if (n !== target && !n.isScreen && n.name) {
          var o = el('option', null, n.name + '  (' + n.type + ')');
          o.value = n.name;
          input.appendChild(o);
        }
        (n.children || []).forEach(walk);
      })(currentScreen().root);
      input.value = target[key] || '';
      input.addEventListener('change', function () {
        if (input.value) target[key] = input.value;
        else delete target[key];
        pushHistory();
        sync();
        renderTabs();
      });
      wrap.appendChild(input);
      return wrap;
    }

    // 坐标点：保留原始字符串，编译期再解析成数组
    if (F.type === 'points') {
      input = el('input');
      input.type = 'text';
      input.dataset.field = key;
      input.placeholder = '0,50 30,20 60,35';
      input.value = target[key] != null ? target[key] : '';
      input.addEventListener('input', function () {
        target[key] = input.value;
        sync();
      });
      input.addEventListener('change', function () {
        pushHistory();
        renderTabs();
      });
      wrap.appendChild(input);
      return wrap;
    }

    input = el('input');
    input.type = F.type === 'number' ? 'number' : 'text';
    input.dataset.field = key;
    input.value = target[key] != null ? target[key] : '';
    if (F.type === 'number') {
      input.step = '1';
      if (F.min != null) input.min = F.min;
    }
    input.addEventListener('input', function () {
      target[key] = F.type === 'number' ? (input.value === '' ? 0 : Number(input.value)) : input.value;
      sync();
    });
    input.addEventListener('change', function () { pushHistory(); });
    wrap.appendChild(input);
    return wrap;
  }

  function refreshGeom(node) {
    ['x', 'y'].forEach(function (k) {
      var i = inspectorEl.querySelector('[data-field="' + k + '"]');
      if (i) i.value = node[k];
    });
  }

  // ---------------------------------------------------------------- 代码面板

  function buildTexts() {
    var Cmd = LV.Commands;
    var Cg = LV.Codegen;
    var raw = {};

    var screens = state.doc.screens.map(function (s) {
      return { screen: s, ops: state.screenOps[s.id] || [] };
    });

    screens.forEach(function (s) {
      var sv = Cmd.varName(s.screen.root);
      raw['screen:' + s.screen.id] = { label: sv + '.c', text: Cg.genScreen(state.doc, s.screen, s.ops), lang: 'c' };
    });

    var styleNames = Cmd.usedStyles(state.doc);
    var assetNames = Cmd.usedAssets(state.doc);
    var events = Cmd.collectEvents(state.doc);

    if (styleNames.length) {
      raw.theme = { label: 'ui_theme.c', text: Cg.genTheme(state.doc, styleNames), lang: 'c' };
    }
    if (assetNames.length) {
      /*
       * assets 文本懒生成：230K 像素的整屏背景图光 C 数组就 1.7MB，
       * 每次渲染都拼一遍是编辑器卡顿的最后一个大头。这里只挂一个 getter，
       * 真正打开 ui_assets.c 页签或导出时才算 —— genAssets 内部有按内容
       * 指纹的缓存，算过一次后重复取几乎是零成本。页签只读 label，不触发它。
       */
      Object.defineProperty(raw, 'assets', {
        enumerable: true,
        get: function () {
          return {
            label: 'ui_assets.c',
            lang: 'c',
            get text() { return Cg.genAssets(state.doc, assetNames); }
          };
        }
      });
    }
    if (events.length) {
      raw.events = { label: 'ui_events.c', text: Cg.genEvents(state.doc, events), lang: 'c' };
    }

    raw.h = { label: 'ui.h', text: Cg.genH(state.doc, screens, styleNames, events, assetNames), lang: 'c' };
    raw.ops = {
      label: '调用序列',
      text: Cmd.toText(state.screenOps[currentScreen().id] || []),
      lang: 'txt'
    };
    /* doc.json 只是给人看的：大点阵（整屏背景图几十万字节）截断成摘要。
       和 assets 一样懒生成 —— 遍历一遍文档也不便宜，别在页签渲染时白付 */
    Object.defineProperty(raw, 'json', {
      enumerable: true,
      get: function () {
        return {
          label: 'doc.json',
          lang: 'txt',
          get text() {
            return JSON.stringify(state.doc, function (key, value) {
              if (key === 'px' && Array.isArray(value) && value.length > 64) {
                return '…(' + value.length + ' 字节点阵，完整数据见 ui_assets.c 或「导出 C」)';
              }
              return value;
            }, 2);
          }
        };
      }
    });

    /* 字体由本机服务生成，异步拿到后挂进同一份清单，代码面板就有了字体页签 */
    Object.keys(state.fontRaw).forEach(function (k) { raw[k] = state.fontRaw[k]; });

    state.raw = raw;
    return raw;
  }

  var fontLoading = false;
  async function loadFontTabs() {
    if (fontLoading) return;
    fontLoading = true;
    try {
      var base = await simDiscover();
      if (base === null) return;
      var r = await fetch((base || '') + '/api/fonts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        /*
         * 字体服务只关心文案里的字符，图片点阵（几十万个数字）传过去毫无用处，
         * 反倒让每次编辑都序列化并上传一份 5.5MB 的 JSON —— 这是卡顿的一大来源。
         */
        body: JSON.stringify({ doc: state.doc }, function (key, value) {
          if (key === 'px' && Array.isArray(value) && value.length > 64) return '';
          return value;
        })
      });
      var j = await r.json();
      if (!j.ok || !j.files) return;
      var next = {};
      j.files.forEach(function (f) {
        next['font:' + f.name] = { label: f.name, text: f.text, lang: 'c' };
      });
      var changed = Object.keys(next).length !== Object.keys(state.fontRaw).length;
      if (!changed) {
        for (var k in next) {
          if (!state.fontRaw[k] || state.fontRaw[k].text !== next[k].text) { changed = true; break; }
        }
      }
      state.fontRaw = next;
      fontStale = false;
      /* j.font 有值 = 这次真的重新生成了（字符集/字体源/字号有变化） */
      if (j.font) {
        toast('字库已生成：' + String(j.font).split(/[\\\/]/).pop() +
          '（' + Object.keys(next).length + ' 个字号文件）', 'ok');
      }
      if (changed) { renderCodeBody(); renderTabs(); }
    } catch (e) {
      /* 没服务/生成失败：代码面板保持不含字体页签，导出按钮会另行告警 */
    } finally {
      fontLoading = false;
    }
  }

  /* zip-start */
  /* 不依赖第三方库的最小 ZIP 写入器（store 模式）：浏览器不支持选文件夹时的退路 */
  var crcTable = null;
  function crc32(bytes) {
    if (!crcTable) {
      crcTable = new Uint32Array(256);
      for (var i = 0; i < 256; i++) {
        var c = i;
        for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        crcTable[i] = c >>> 0;
      }
    }
    var crc = 0xFFFFFFFF;
    for (var j = 0; j < bytes.length; j++) crc = crcTable[(crc ^ bytes[j]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  function makeZip(files) {
    var enc = new TextEncoder();
    var parts = [], central = [], offset = 0;
    files.forEach(function (f) {
      var name = enc.encode(f.name);
      var data = enc.encode(f.text);
      var crc = crc32(data);

      var local = new Uint8Array(30 + name.length);
      var lv = new DataView(local.buffer);
      lv.setUint32(0, 0x04034B50, true);
      lv.setUint16(4, 20, true);          /* version needed */
      lv.setUint16(6, 0x0800, true);      /* UTF-8 文件名 */
      lv.setUint16(8, 0, true);           /* store：不压缩，C 源码本身已经很小 */
      lv.setUint16(10, 0, true);          /* time */
      lv.setUint16(12, 0, true);          /* date */
      lv.setUint32(14, crc, true);
      lv.setUint32(18, data.length, true);
      lv.setUint32(22, data.length, true);
      lv.setUint16(26, name.length, true);
      lv.setUint16(28, 0, true);
      local.set(name, 30);
      parts.push(local, data);

      var cd = new Uint8Array(46 + name.length);
      var cv = new DataView(cd.buffer);
      cv.setUint32(0, 0x02014B50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, 0, true);
      cv.setUint16(14, 0, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true);
      cv.setUint32(24, data.length, true);
      cv.setUint16(28, name.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      cd.set(name, 46);
      central.push(cd);

      offset += local.length + data.length;
    });

    var cdSize = 0;
    central.forEach(function (c) { cdSize += c.length; });
    var end = new Uint8Array(22);
    var ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054B50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    return new Blob(parts.concat(central, [end]), { type: 'application/zip' });
  }
  /* zip-end */

  function localExportFiles() {
    var raw = buildTexts();
    return Object.keys(raw)
      .filter(function (k) { return raw[k].lang === 'c'; })
      .map(function (k) { return { name: raw[k].label, text: raw[k].text }; });
  }

  // ------------------------------------------------------------- 图片资源管理

  var pendingAsset = null;   /* 已解码待命名的资源：{ asset, suggested, fileLabel } */
  /* 图片/字体是右侧常驻面板，不再用弹窗 —— 顶栏按钮只负责滚过去并闪一下 */

  /** 资源名规范化：小写、非法字符转下划线 */
  function sanitizeAssetName(s) {
    return String(s || '').toLowerCase().replace(/[^a-z0-9_]+/g, '_')
      .replace(/^_+|_+$/g, '').slice(0, 40) || 'image';
  }

  /** 名字去重：与现有资源撞了就自动加序号 */
  function uniqueAssetName(base) {
    var name = base, n = 2;
    while (state.doc.assets && state.doc.assets[name]) name = base + '_' + (n++);
    return name;
  }

  /**
   * 解码图片文件为点阵资源。
   * 浏览器原生解码 jpg/png/webp/bmp/gif(首帧)：画到 canvas 上拿像素，
   * 全不透明就转 RGB565 小端（2 字节/像素，适合照片底图）；
   * 有任何透明像素就转 ARGB8888（内存序 B,G,R,A，适合图标）。
   * 超过 1024px 的边自动等比缩小——4000px 的相机原图塞进来，
   * 点阵会是几十 MB，编辑器和板子都受不了。
   */
  function decodeImageFile(file, cb) {
    var url = URL.createObjectURL(file);
    var img = new Image();
    img.onload = function () {
      URL.revokeObjectURL(url);
      try {
        var w = img.naturalWidth, h = img.naturalHeight;
        var MAX = 1024;
        if (w > MAX || h > MAX) {
          var k = MAX / Math.max(w, h);
          w = Math.max(1, Math.round(w * k));
          h = Math.max(1, Math.round(h * k));
        }
        var c = document.createElement('canvas');
        c.width = w; c.height = h;
        var ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        var data = ctx.getImageData(0, 0, w, h).data;

        /* 扫一遍 alpha：只要有一个像素不是全不透明，就得走 ARGB8888 */
        var hasAlpha = false;
        for (var i = 3; i < data.length; i += 4) {
          if (data[i] !== 255) { hasAlpha = true; break; }
        }

        var px = new Array(w * h * (hasAlpha ? 4 : 2));
        if (hasAlpha) {
          for (var p = 0; p < w * h; p++) {
            var o = p * 4;
            px[p * 4]     = data[o + 2];  /* B */
            px[p * 4 + 1] = data[o + 1];  /* G */
            px[p * 4 + 2] = data[o];      /* R */
            px[p * 4 + 3] = data[o + 3];  /* A */
          }
        } else {
          for (var q = 0; q < w * h; q++) {
            var r = data[q * 4], g = data[q * 4 + 1], b = data[q * 4 + 2];
            var v = ((r & 0xF8) << 8) | ((g & 0xFC) << 3) | (b >> 3);
            px[q * 2]     = v & 0xFF;
            px[q * 2 + 1] = (v >> 8) & 0xFF;
          }
        }

        var asset = { w: w, h: h, px: px };
        if (hasAlpha) asset.cf = 'ARGB8888';
        var label = file.name || 'image';
        /* 建议名取文件名（去掉扩展名、规范化）；文件名全非法字符时兜底 image */
        var suggested = sanitizeAssetName(label.replace(/\.[^.]+$/, ''));
        cb(asset, suggested, label + (w !== img.naturalWidth
          ? '（已从 ' + img.naturalWidth + '×' + img.naturalHeight + ' 缩小）' : ''));
      } catch (err) {
        toast('图片处理失败：' + (err && err.message || err), 'err', 5000);
      }
    };
    img.onerror = function () {
      URL.revokeObjectURL(url);
      toast('无法解码该图片文件', 'err', 5000);
    };
    img.src = url;
  }

  /** 画布上插入一个使用指定资源的图片控件（居中、按屏幕裁剪） */
  function insertAssetNode(name) {
    var a = state.doc.assets[name];
    if (!a) return;
    var parent = currentScreen().root;
    var sel = IR.findNode(currentScreen().root, state.selectedId);
    if (sel) {
      if (IR.acceptsChildren(sel.node)) parent = sel.node;
      else if (sel.parent) parent = sel.parent;
    }
    var node = IR.createNode(parent, 'lv_image');
    var sw = currentScreen().w, sh = currentScreen().h;
    node.w = Math.min(a.w, sw);
    node.h = Math.min(a.h, sh);
    node.src = name;
    node.x = Math.max(0, Math.round((sw - node.w) / 2));
    node.y = Math.max(0, Math.round((sh - node.h) / 2));
    parent.children.push(node);
    state.selectedId = node.id;
    state.styleEdit = null;
    pushHistory();
    renderAll();
  }

  /** 改名：资源表键 + 所有引用它的控件 src 一起改 */
  function renameAsset(oldName, raw) {
    if (!state.doc.assets[oldName]) return;   /* 已被别处处理过（如 Enter+blur 连发） */
    var newName = sanitizeAssetName(raw);
    if (!newName || newName === oldName) {
      renderAssetsPanel();
      return;
    }
    if (state.doc.assets[newName]) {
      toast('已存在同名资源「' + newName + '」', 'warn');
      renderAssetsPanel();
      return;
    }
    state.doc.assets[newName] = state.doc.assets[oldName];
    delete state.doc.assets[oldName];
    state.doc.screens.forEach(function (s) {
      (function walk(n) {
        if (n.src === oldName) n.src = newName;
        if (n.bg_image_src === oldName) n.bg_image_src = newName;
        (n.children || []).forEach(walk);
      })(s.root);
    });
    if (state.doc.styles) {
      Object.keys(state.doc.styles).forEach(function (k) {
        var st = state.doc.styles[k];
        if (st && st.bg_image_src === oldName) st.bg_image_src = newName;
      });
    }
    pushHistory();
    renderAll();
    renderAssetsPanel();
    toast('已改名「' + oldName + '」→「' + newName + '」，' +
      IR.assetUsers(state.doc, newName) + ' 处引用已同步', 'ok');
  }

  /** 删除：被引用时拒绝，提示先处理引用 */
  function deleteAsset(name) {
    var users = IR.assetUsers(state.doc, name);
    if (users > 0) {
      toast('「' + name + '」被 ' + users + ' 个控件使用，删除会缺资源——先移除控件或改指向', 'warn', 5000);
      return;
    }
    if (!confirm('删除图片资源「' + name + '」？')) return;
    delete state.doc.assets[name];
    pushHistory();
    renderAll();
    renderAssetsPanel();
    toast('已删除「' + name + '」', 'ok');
  }

  /** 资源管理面板：缩略图 + 名字（可点改） + 规格 + 使用处数 + 插入/删除 */
  function renderAssetsPanel() {
    var body = document.getElementById('assets-body');
    if (!body) return;
    body.innerHTML = '';

    /* 待命名的导入行：缩略图 + 名字输入 + 确认/取消 */
    if (pendingAsset) {
      var form = document.createElement('div');
      form.className = 'asset-import';
      var thumb = document.createElement('img');
      thumb.className = 'asset-thumb';
      thumb.src = LV.Preview.assetToDataUrl(pendingAsset.asset);
      form.appendChild(thumb);
      var lab = document.createElement('div');
      lab.className = 'asset-import-info';
      lab.innerHTML = '<strong>' + pendingAsset.fileLabel + '</strong><br>' +
        pendingAsset.asset.w + ' × ' + pendingAsset.asset.h +
        (pendingAsset.asset.cf === 'ARGB8888' ? ' · ARGB8888 带透明' : ' · RGB565');
      form.appendChild(lab);
      var nameInput = document.createElement('input');
      nameInput.type = 'text';
      nameInput.className = 'asset-name-input';
      nameInput.value = uniqueAssetName(pendingAsset.suggested);
      nameInput.id = 'asset-new-name';
      nameInput.placeholder = '资源名（字母/数字/下划线）';
      form.appendChild(nameInput);
      var ok = document.createElement('button');
      ok.className = 'mini';
      ok.textContent = '确认添加';
      ok.addEventListener('click', function () {
        var name = sanitizeAssetName(nameInput.value);
        if (!nameInput.value.trim()) name = pendingAsset.suggested;
        if (state.doc.assets[name]) name = uniqueAssetName(name);
        state.doc.assets = state.doc.assets || {};
        state.doc.assets[name] = pendingAsset.asset;
        var from = pendingAsset.fileLabel;
        pendingAsset = null;
        pushHistory();
        renderAll();
        renderAssetsPanel();
        toast('已添加资源「' + name + '」（来自 ' + from + '），可在画布插入或从图片控件的资源下拉选用', 'ok', 5000);
      });
      form.appendChild(ok);
      var cancel = document.createElement('button');
      cancel.className = 'mini';
      cancel.textContent = '取消';
      cancel.addEventListener('click', function () {
        pendingAsset = null;
        renderAssetsPanel();
      });
      form.appendChild(cancel);
      body.appendChild(form);
      nameInput.focus();
      nameInput.select();
    }

    var names = Object.keys(state.doc.assets || {}).sort();
    document.getElementById('assets-meta').textContent = names.length + ' 个资源';

    if (!names.length && !pendingAsset) {
      var empty = document.createElement('div');
      empty.className = 'asset-empty';
      empty.textContent = '还没有图片资源。点上方「导入图片」，选一张图、起个名字，然后就能插入画布或在图片控件的资源下拉里选用。';
      body.appendChild(empty);
      return;
    }

    var list = document.createElement('div');
    list.className = 'asset-list';
    names.forEach(function (name) {
      var a = state.doc.assets[name];
      var users = IR.assetUsers(state.doc, name);
      var card = document.createElement('div');
      card.className = 'asset-card';

      var th = document.createElement('img');
      th.className = 'asset-thumb';
      th.src = LV.Preview.assetToDataUrl(a);
      card.appendChild(th);

      var mid = document.createElement('div');
      mid.className = 'asset-card-mid';
      var nameEl = document.createElement('span');
      nameEl.className = 'asset-name';
      nameEl.textContent = name;
      nameEl.title = '点击改名';
      nameEl.addEventListener('click', function () {
        var input = document.createElement('input');
        input.type = 'text';
        input.className = 'asset-name-input';
        input.value = name;
        input.addEventListener('keydown', function (e) {
          if (e.key === 'Enter') renameAsset(name, input.value);   /* 回车直接提交，不依赖失焦 */
          if (e.key === 'Escape') { input.value = name; renderAssetsPanel(); }
        });
        input.addEventListener('blur', function () { renameAsset(name, input.value); });
        mid.replaceChild(input, nameEl);
        input.focus();
        input.select();
      });
      mid.appendChild(nameEl);
      var meta = document.createElement('span');
      meta.className = 'asset-meta';
      meta.textContent = a.w + ' × ' + a.h + ' · ' +
        (a.cf === 'ARGB8888' ? 'ARGB8888 带透明' : 'RGB565') +
        ' · ' + (users ? '使用 ' + users + ' 处' : '未使用');
      mid.appendChild(meta);
      card.appendChild(mid);

      var ins = document.createElement('button');
      ins.className = 'mini';
      ins.textContent = '插入画布';
      ins.addEventListener('click', function () { insertAssetNode(name); });
      card.appendChild(ins);

      var del = document.createElement('button');
      del.className = 'mini';
      del.textContent = '删除';
      del.addEventListener('click', function () { deleteAsset(name); });
      card.appendChild(del);

      list.appendChild(card);
    });
    body.appendChild(list);
  }

  /** 顶栏按钮：滚到对应面板，短暂高亮，让用户知道资源在哪 */
  function focusPanel(id) {
    var panel = document.getElementById(id);
    if (!panel) return;
    /* 面板被收起来了就先展开，否则滚过去只看得到一条标题 */
    var fold = panel.querySelector('.panel-fold');
    if (fold && panel.classList.contains('collapsed')) fold.click();
    panel.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    panel.classList.remove('flash');
    void panel.offsetWidth;              /* 强制重排，连续点也能重新触发动画 */
    panel.classList.add('flash');
    setTimeout(function () { panel.classList.remove('flash'); }, 1200);
  }

  /* ---------------------------------------------------------------- 面板折叠 */

  var PANEL_FOLD_KEY = 'lvgl.panels.collapsed';

  /** 面板的稳定标识：优先用 id（panel-assets），否则从类名推（panel-layers），属性面板兜底 */
  function panelKey(panel) {
    if (panel.id) return panel.id.replace(/^panel-/, '');
    var m = /(?:^|\s)panel-([a-z]+)(?:\s|$)/.exec(panel.className);
    return m ? m[1] : 'inspector';
  }

  /**
   * 给每个面板标题栏挂一个折叠箭头：左侧控件库/图层/样式库、右侧图片/字体/属性，
   * 全部能收成 34px 的标题条。折叠状态写 localStorage，下次打开还是你摆的样子。
   *
   * 标题里已有 .title-actions（新建/导入/保存这类按钮）时，箭头接在它们后面；
   * 没有的话自己 margin-left:auto 贴右，避免孤零零挂在标题文字旁边。
   */
  function initPanelCollapse() {
    var saved = {};
    try { saved = JSON.parse(localStorage.getItem(PANEL_FOLD_KEY) || '{}') || {}; } catch (e) { saved = {}; }

    Array.prototype.forEach.call(document.querySelectorAll('.panel'), function (panel) {
      var title = panel.querySelector('.panel-title');
      if (!title || title.querySelector('.panel-fold')) return;

      var key = panelKey(panel);
      var nameEl = title.querySelector('span');

      var btn = el('button', 'mini panel-fold');
      btn.type = 'button';
      btn.innerHTML = '<svg class="ico"><use href="#i-chev-down"/></svg>';

      var actions = title.querySelector('.title-actions');
      if (actions) actions.appendChild(btn);
      else { btn.classList.add('end'); title.appendChild(btn); }

      function apply(collapsed) {
        panel.classList.toggle('collapsed', collapsed);
        btn.title = collapsed ? '展开' : '收起';
        btn.setAttribute('aria-label', btn.title + '「' + (nameEl ? nameEl.textContent : '') + '」');
        btn.setAttribute('aria-expanded', String(!collapsed));
      }

      apply(!!saved[key]);

      btn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        var collapsed = !panel.classList.contains('collapsed');
        apply(collapsed);
        saved[key] = collapsed;
        try { localStorage.setItem(PANEL_FOLD_KEY, JSON.stringify(saved)); } catch (e) { /* 隐私模式 */ }
        /* 属性面板展开后内容很长，把标题栏带回视野，免得停在半截 */
        if (!collapsed) panel.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      });
    });
  }

  /* ---------------------------------------------------------------- 字体设置 */

  /**
   * 字体面板：顶部表单来自 doc.settings，下面的列表把"已创建的字体资源"
   * （每个字号 = 一个 ui_font_cjkNN.c）连同使用处数列出来 —— 和图片资源一个待遇。
   */
  function renderFontPanel() {
    var st = state.doc.settings || {};
    var sel = document.getElementById('font-family');
    if (sel) {
      sel.value = st.fontFamily || 'simhei';
      if (sel.selectedIndex < 0) sel.value = 'simhei';   /* 值不在列表里就回默认 */
    }
    var inp = document.getElementById('font-sizes-input');
    if (inp) inp.value = Array.isArray(st.fontSizes) ? st.fontSizes.join(', ') : '14, 16, 20';

    var sizes = Array.isArray(st.fontSizes) ? st.fontSizes.slice() : [14, 16, 20];
    var meta = document.getElementById('font-meta');
    if (meta) meta.textContent = sizes.length + ' 个字号';
    var list = document.getElementById('font-list');
    if (!list) return;
    list.innerHTML = '';

    if (!sizes.length) {
      var empty = document.createElement('div');
      empty.className = 'asset-empty';
      empty.textContent = '还没有中文字号。在上方填字号（如 14, 16, 20）保存后，字库会按工程实际用到的字生成。';
      list.appendChild(empty);
      return;
    }

    /* 统计每个字号被多少控件引用：text_font = 'cjk14' 这种形式 */
    var uses = {};
    state.doc.screens.forEach(function (sc) {
      (function walk(n) {
        var f = n.text_font;
        if (typeof f === 'string' && /^cjk\d+$/.test(f)) {
          uses[f.slice(3)] = (uses[f.slice(3)] || 0) + 1;
        }
        (n.children || []).forEach(walk);
      })(sc.root);
    });

    sizes.slice().sort(function (a, b) { return a - b; }).forEach(function (sz) {
      var card = document.createElement('div');
      card.className = 'asset-card font-card';
      var badge = document.createElement('span');
      badge.className = 'font-badge';
      badge.textContent = sz;
      card.appendChild(badge);
      var mid = document.createElement('div');
      mid.className = 'asset-card-mid';
      var name = document.createElement('span');
      name.className = 'asset-name';
      name.textContent = 'cjk' + sz;
      mid.appendChild(name);
      var m = document.createElement('span');
      m.className = 'asset-meta';
      m.textContent = 'ui_font_cjk' + sz + '.c · ' +
        (uses[sz] ? '使用 ' + uses[sz] + ' 处' : '未使用');
      mid.appendChild(m);
      card.appendChild(mid);
      list.appendChild(card);
    });
  }

  /**
   * 保存字体源与字号到 doc.settings。服务端按它重新生成 ui_font_cjk<字号>.c，
   * 控件 text_font 的 cjk 可选值、ui.h 的 LV_FONT_DECLARE 都自动跟着变。
   */
  function saveFontSettings() {
    var fam = document.getElementById('font-family').value;
    var uniq = [];
    document.getElementById('font-sizes-input').value
      .split(/[,，\s]+/)                                /* 全角逗号、空格也认 */
      .forEach(function (v) {
        var n = Math.round(Number(v));
        if (n >= 8 && n <= 96 && uniq.indexOf(n) < 0) uniq.push(n);
      });
    uniq.sort(function (a, b) { return a - b; });
    if (!uniq.length) {
      toast('字号要填 8–96 的数字，例如：14, 16, 20', 'warn');
      return;
    }
    if (uniq.length > 8) uniq = uniq.slice(0, 8);

    state.doc.settings = state.doc.settings || {};
    state.doc.settings.fontFamily = fam;
    state.doc.settings.fontSizes = uniq;
    pushHistory();
    toast('字体设置已保存，字库重新生成中…（需本机服务 npm start）', 'ok');
    renderFontPanel();      /* 列表立即反映新字号 */
    renderInspector();      /* text_font 下拉的字号档位要跟着变 */
    loadFontTabs();
  }

  /**
   * 导出全部 C/H 源码到文件夹（或 ZIP）。
   *
   * 中文字体点阵是本机服务按工程字符集生成的，浏览器里造不出来；
   * 所以有服务就走 /api/export 拿完整清单，没服务就退化为纯界面代码并明确告警。
   */
  async function exportC() {
    /*
     * 选文件夹必须趁用户点击的激活态还在，放到任何 await 之前。
     * 工程文件夹已绑定时不用问：直接写进 <工程>/export/ 子文件夹。
     */
    var dir = null;
    var dirLabel = '';
    if (projectDir) {
      dir = await projectDir.getDirectoryHandle('export', { create: true });
      dirLabel = projectDir.name + '/export';
    } else if (window.showDirectoryPicker) {
      try {
        dir = await window.showDirectoryPicker();
        dirLabel = dir.name;
      } catch (err) {
        if (err && err.name === 'AbortError') return;   /* 用户取消，不打扰 */
        /* 权限被拒或环境不支持：继续走 ZIP 退路 */
      }
    }

    var files = localExportFiles();
    var chars = null;
    var withFonts = false;
    /* 资源文本是懒生成的：导出时会现拼 1.7MB 的 ui_assets.c，上个遮罩 */
    showLoading('正在导出 C 源码…');
    var base = await simDiscover();
    if (base !== null) {
      try {
        var r = await fetch((base || '') + '/api/export', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ doc: state.doc })
        });
        var j = await r.json();
        if (j.ok && j.files && j.files.length) {
          files = j.files;
          chars = j.chars;
          withFonts = true;
        }
      } catch (e) { /* 服务不可用：走下面的本地清单 */ }
    }

    if (!withFonts) {
      files = files.concat([{
        name: 'README_EXPORT.txt',
        text: '注意：本次导出未连接本机服务（npm start），因此不含 ui_font_cjk*.c。\n' +
              'ui.h 里声明的中文字体需要在板子上才能生效；请启动服务后重新导出，\n' +
              '或用 node tools/export-c.js <工程.json> <输出文件夹> 生成完整字体。\n'
      }]);
    }
    if (!files.length) { hideLoading(); toast('当前工程没有可导出的 C 文件', 'warn'); return; }

    if (dir) {
      for (var i = 0; i < files.length; i++) {
        /* ui_events.c 是用户的事件实现，已存在就别覆盖 */
        if (files[i].name === 'ui_events.c') {
          try { await dir.getFileHandle(files[i].name); continue; } catch (e) { /* 不存在，下面创建 */ }
        }
        var handle = await dir.getFileHandle(files[i].name, { create: true });
        var writable = await handle.createWritable();
        await writable.write(files[i].text);
        await writable.close();
      }
      toast(withFonts
        ? '已导出 ' + files.length + ' 个文件到「' + dirLabel + '」（含 ' + chars + ' 字字体）'
        : '已导出 ' + files.length + ' 个文件到「' + dirLabel + '」，但缺少字体 .c',
        withFonts ? 'ok' : 'warn', 5000);
      hideLoading();
      return;
    }

    var blob = makeZip(files);
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'lvgl_ui.zip';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    toast(withFonts
      ? '已下载 lvgl_ui.zip（' + files.length + ' 个文件，含中文字体）'
      : '已下载 lvgl_ui.zip，但缺少字体 .c：请启动 npm start 后重新导出',
      withFonts ? 'ok' : 'warn', 5000);
    hideLoading();
  }

  function renderTabs() {
    /* 文本清单由 renderCodeBody 统一重建，这里只拿现成的 labels —— 别再算一遍 */
    var raw = state.raw || buildTexts();
    var keys = Object.keys(raw);
    if (!state.tabKey || !raw[state.tabKey]) {
      state.tabKey = 'screen:' + currentScreen().id;
      if (!raw[state.tabKey]) state.tabKey = keys[0];
    }
    tabsEl.innerHTML = '';
    keys.forEach(function (k) {
      var b = el('button', null, raw[k].label);
      if (k === state.tabKey) b.className = 'active';
      b.dataset.tab = k;
      b.addEventListener('click', function () { setTab(k); });
      tabsEl.appendChild(b);
    });
  }

  /*
   * 高亮结果按页签缓存。带大背景图的工程里 ui_assets.c 有 1.7MB，
   * 上面 5 遍正则跑一遍就是上百毫秒，再塞进 DOM 就是好几秒 ——
   * 而文本没变的时候（点选控件、拖动结束）反复渲染纯属浪费。
   * 大文件退化为纯转义：转义是线性扫描，几十毫秒内；关键字上色不值这个代价。
   */
  var hlCache = {};
  var lastCodeHtml = null;   /* 上次真正写进 DOM 的高亮结果：没变就别重排 2.9MB */
  /*
   * DOM 里最多放 12 万字符。ui_assets.c 全文 1.7MB（转义后 2.9MB），
   * 整段塞进 <pre> 一次就是几百毫秒的解析 + 大布局，且之后每次面板
   * 重绘都在给浏览器添堵。截断只是显示层的限制：复制按钮拿的是
   * state.raw 里的全文，导出 C 也是全文。
   */
  var MAX_DOM_TEXT = 120000;
  function renderCodeBody() {
    var raw = buildTexts();
    var entry = raw[state.tabKey] || raw[Object.keys(raw)[0]];
    var ops = state.screenOps[currentScreen().id] || [];
    opsCount.textContent = ops.length + ' 条调用';
    if (!entry) { codeEl.textContent = ''; lastCodeHtml = null; return; }

    var text = entry.text;
    var truncated = text.length > MAX_DOM_TEXT;
    if (truncated) text = text.slice(0, MAX_DOM_TEXT);

    var html;
    var hit = hlCache[state.tabKey];
    if (hit && hit.text === text) {
      html = hit.html;
    } else if (entry.lang === 'c' && text.length <= 60000) {
      /* 高亮阈值 6 万字符：可读代码（screen/ui.h/ui_events.c）都在这个量级内；
       * assets.c 截断后仍有 12 万字符且几乎全是数字，5 遍正则上色纯属浪费 */
      html = hlC(text);
    } else {
      html = esc(text);
    }
    if (truncated) {
      var kb = Math.round(entry.text.length / 1024);
      html += '<div class="code-truncated">── 内容过大（共 ' + kb +
        ' KB），此处只显示前 ' + Math.round(MAX_DOM_TEXT / 1024) +
        ' KB。完整内容请用「复制」按钮或「导出 C」──</div>';
    }
    hlCache[state.tabKey] = { text: text, html: html };
    /*
     * innerHTML 是这条链路最后也是最大的一笔：2.9MB 的字符串重新解析
     * 要几百毫秒。文本没变时（切走再切回、点选控件、拖拽结束）跳过它。
     */
    if (html !== lastCodeHtml) {
      codeEl.innerHTML = html;
      lastCodeHtml = html;
    }
  }

  function setTab(k) {
    state.tabKey = k;
    Array.prototype.forEach.call(tabsEl.children, function (b) {
      b.classList.toggle('active', b.dataset.tab === k);
    });
    renderCodeBody();
  }

  // ---------------------------------------------------------------- 拖动

  var drag = null;

  /*
   * 对齐吸附 —— 跟 EEZ Studio 一个手感：
   * 拖控件时把它自己的「左/中/右、上/中/下」六条线，去够父容器的
   * 「左/中/右、上/中/下」和每个同级控件的同样三条线，差得最近且在阈值内就吸过去，
   * 同时画一条贯穿画板的参考线。按 Alt 临时不吸，留给需要 1px 微调的时候。
   *
   * 阈值按"屏幕像素"定义再除回缩放比：200% 下屏幕上 6px 只是画布 3px，
   * 若直接拿画布像素当阈值，放大后会觉得怎么都碰不到线。
   */
  var SNAP_SCREEN_PX = 6;

  /** 算吸附偏移 + 要画的参考线（at 是相对父容器的画布坐标） */
  function computeSnap(found, x, y) {
    var node = found.node;
    var parent = found.parent;
    var out = { dx: 0, dy: 0, guides: [] };
    if (!parent) return out;

    var k = state.zoom / 100 || 1;
    var th = SNAP_SCREEN_PX / k;
    var w = Number(node.w) || 0;
    var h = Number(node.h) || 0;
    var PW = Number(parent.w) || 0;
    var PH = Number(parent.h) || 0;

    /* 候选线：父容器三条 + 每个同级控件三条。0 那条永远有效（w/h 未知也能左/上贴边） */
    var xs = [{ at: 0 }];
    var ys = [{ at: 0 }];
    if (PW > 0) { xs.push({ at: PW / 2 }, { at: PW }); }
    if (PH > 0) { ys.push({ at: PH / 2 }, { at: PH }); }
    (parent.children || []).forEach(function (s) {
      if (s.id === node.id) return;
      var sx = Number(s.x) || 0, sy = Number(s.y) || 0;
      var sw = Number(s.w) || 0, sh = Number(s.h) || 0;
      xs.push({ at: sx }, { at: sx + sw / 2 }, { at: sx + sw });
      ys.push({ at: sy }, { at: sy + sh / 2 }, { at: sy + sh });
    });

    /** 自身三条线逐条去够候选线，取绝对差最小的一处 */
    function nearest(pos, size, lines) {
      var mine = size > 0 ? [0, size / 2, size] : [0];
      var pick = null;
      mine.forEach(function (off) {
        var cur = pos + off;
        lines.forEach(function (t) {
          var d = t.at - cur;
          if (Math.abs(d) <= th && (!pick || Math.abs(d) < Math.abs(pick.d))) {
            pick = { d: d, at: t.at };
          }
        });
      });
      return pick;
    }

    var bx = nearest(x, w, xs);
    var by = nearest(y, h, ys);
    if (bx) { out.dx = bx.d; out.guides.push({ axis: 'x', at: bx.at }); }
    if (by) { out.dy = by.d; out.guides.push({ axis: 'y', at: by.at }); }
    return out;
  }

  /**
   * 画参考线。线贯穿整块画板（不是只到父容器边界）—— 跨容器对齐时更好读。
   * 父容器在屏幕里的偏移从 DOM 读：缩放、padding、border 都由浏览器算好，
   * 比在 IR 里累加祖先 x/y 可靠。
   */
  function drawGuides(sid, guides, parentId) {
    var be = boardEls[sid];
    if (!be) return;
    var layer = be.screen.querySelector('.snap-guides');
    if (!guides || !guides.length) {
      if (layer) layer.remove();
      return;
    }
    var k = state.zoom / 100 || 1;
    var sr = be.screen.getBoundingClientRect();
    var pel = (parentId && be.elByNodeId[parentId]) || be.screen;
    var pr = pel.getBoundingClientRect();
    var baseX = (pr.left - sr.left) / k;
    var baseY = (pr.top - sr.top) / k;

    if (!layer) { layer = el('div', 'snap-guides'); be.screen.appendChild(layer); }
    layer.innerHTML = '';
    guides.forEach(function (g) {
      var d = el('div', 'snap-guide ' + (g.axis === 'x' ? 'snap-v' : 'snap-h'));
      if (g.axis === 'x') d.style.left = (baseX + g.at) + 'px';
      else d.style.top = (baseY + g.at) + 'px';
      layer.appendChild(d);
    });
  }

  /** 松手/切页时把参考线收掉（画布重建会带走它，但最后那一帧不会重建） */
  function clearGuides(sid) {
    var be = boardEls[sid];
    if (!be) return;
    var layer = be.screen.querySelector('.snap-guides');
    if (layer) layer.remove();
  }

  /*
   * 事件挂在整个画布区，而不是某个 .screen 上。
   * 页面是动态生成的、每次重绘都会换一批 DOM，逐个绑等于给自己留一个
   * "重建后忘了重绑"的坑；而且现在同时有好几块画板，本来就要先判断点在哪一块。
   */
  boardsEl.addEventListener('pointerdown', function (e) {
    var boardEl = e.target.closest('.board');
    if (!boardEl) return;
    var sid = boardEl.dataset.screenId;
    var target = e.target.closest('[data-node-id]');

    /* 点别的页面 = 切过去。不重建画布，否则刚按下的元素会被换掉，拖拽就断了 */
    setActiveScreen(sid);

    if (!target) {
      /*
       * 点空白处 = 选回屏幕根。
       * 没有这一步，选中一个容器后新增的控件会一直往里塞（容器还会裁掉超出的子控件），
       * 看起来就像「控件加不进去」。选回根节点后，下一个控件就回到顶层。
       */
      if (e.target.classList.contains('screen')) select(currentScreen().root.id);
      return;
    }

    var id = target.dataset.nodeId;
    select(id);

    var found = IR.findNode(currentScreen().root, id);
    if (!found || found.node.isScreen) return;

    drag = {
      id: id,
      sid: sid,
      sx: e.clientX,
      sy: e.clientY,
      ox: Number(found.node.x) || 0,
      oy: Number(found.node.y) || 0,
      moved: false
    };
    e.preventDefault();
  });

  /*
   * 拖拽的每一帧只做一件事：把最新位置记下来，交给 requestAnimationFrame 统一绘制。
   * pointermove 一秒能来一百多次，直接在里面编译 + 重画会掉帧。
   * 而且只有正在拖的这一页文档变了，编译也只做这一页 —— 其它页是纯浪费。
   */
  document.addEventListener('pointermove', function (e) {
    if (!drag) return;
    drag.ev = e;
    if (!drag.raf) drag.raf = requestAnimationFrame(dragFrame);
  });

  function dragFrame() {
    if (!drag || !drag.ev) return;
    drag.raf = 0;
    var e = drag.ev;
    /* 指针位移是屏幕像素，除回缩放比才是画布像素，否则放大后拖 1px 会跳 2px */
    var k = state.zoom / 100;
    var dx = Math.round((e.clientX - drag.sx) / k);
    var dy = Math.round((e.clientY - drag.sy) / k);
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 2) return;
    drag.moved = true;

    var found = IR.findNode(currentScreen().root, drag.id);
    if (!found) return;

    var nx = drag.ox + dx;
    var ny = drag.oy + dy;

    /* Alt = 临时关掉吸附，键盘上按住就能 1px 微调，不用去找开关 */
    var snap = e.altKey ? { dx: 0, dy: 0, guides: [] } : computeSnap(found, nx, ny);
    found.node.x = Math.round(nx + snap.dx);
    found.node.y = Math.round(ny + snap.dy);

    state.screenOps[drag.sid] = LV.Commands.build(state.doc, drag.sid);
    renderCanvas(drag.sid);
    refreshGeom(found.node);
    drawGuides(drag.sid, snap.guides, found.parent ? found.parent.id : null);
  }

  document.addEventListener('pointerup', function () {
    if (!drag) return;
    if (drag.raf) cancelAnimationFrame(drag.raf);
    clearGuides(drag.sid);
    var moved = drag.moved;
    drag = null;
    if (moved) {
      pushHistory();
      renderInspector();
      renderCodeBody();
    }
  });

  // ---------------------------------------------------------------- 操作

  function deleteSelected() {
    if (state.styleEdit) { deleteStyle(state.styleEdit); return; }
    if (!state.selectedId) return;
    var found = IR.findNode(currentScreen().root, state.selectedId);
    if (!found || found.node.isScreen) return;
    IR.removeNode(currentScreen().root, state.selectedId);
    state.selectedId = found.parent ? found.parent.id : null;
    pushHistory();
    renderAll();
  }

  function duplicateSelected() {
    if (!state.selectedId) return;
    var found = IR.findNode(currentScreen().root, state.selectedId);
    if (!found || found.node.isScreen) return;

    var copy = IR.clone(found.node);
    (function reid(n) {
      n.id = IR.uid();
      n.name = n.name + '_copy';
      (n.children || []).forEach(reid);
    })(copy);
    copy.x = (Number(copy.x) || 0) + 16;
    copy.y = (Number(copy.y) || 0) + 16;

    var arr = found.parent.children;
    arr.splice(arr.indexOf(found.node) + 1, 0, copy);
    state.selectedId = copy.id;
    pushHistory();
    renderAll();
  }

  /*
   * Ctrl+C / X / V 的控件剪贴板。用内存变量而不是系统剪贴板：
   * 系统剪贴板里塞 JSON 会污染用户复制文本的体验，也没法在 Ctrl+V
   * 时区分「贴控件」还是「贴文本」。内存剪贴板跨页面、跨工程都有效。
   */
  var nodeClipboard = null;

  function copySelected() {
    if (!state.selectedId) return false;
    var found = IR.findNode(currentScreen().root, state.selectedId);
    if (!found || found.node.isScreen) return false;
    nodeClipboard = JSON.parse(JSON.stringify(found.node));
    return true;
  }

  function pasteClipboard() {
    if (!nodeClipboard) return;
    /* 选中容器就贴进容器，否则贴到当前页根 —— 与 Figma/PS 的直觉一致 */
    var sel = state.selectedId && IR.findNode(currentScreen().root, state.selectedId);
    var parent = (sel && IR.acceptsChildren(sel.node) && !sel.node.isScreen) ? sel.node : currentScreen().root;

    var copy = JSON.parse(JSON.stringify(nodeClipboard));
    (function reid(n) {
      n.id = IR.uid();
      n.name = n.name + '_copy';
      (n.children || []).forEach(reid);
    })(copy);
    copy.x = (Number(copy.x) || 0) + 16;
    copy.y = (Number(copy.y) || 0) + 16;

    (parent.children = parent.children || []).push(copy);
    state.selectedId = copy.id;
    pushHistory();
    renderAll();
  }

  function undo() {
    var d = state.history.undo();
    if (!d) return;
    state.doc = d;
    if (!state.doc.screens.some(function (s) { return s.id === state.activeScreenId; })) {
      state.activeScreenId = state.doc.screens[0].id;
    }
    state.styleEdit = null;
    if (!IR.findNode(currentScreen().root, state.selectedId)) state.selectedId = null;
    syncResField(currentScreen());
    renderAll();
    scheduleFontTabs();
  }

  function redo() {
    var d = state.history.redo();
    if (!d) return;
    state.doc = d;
    if (!state.doc.screens.some(function (s) { return s.id === state.activeScreenId; })) {
      state.activeScreenId = state.doc.screens[0].id;
    }
    state.styleEdit = null;
    if (!IR.findNode(currentScreen().root, state.selectedId)) state.selectedId = null;
    syncResField(currentScreen());
    renderAll();
    scheduleFontTabs();
  }

  // ---------------------------------------------------------------- 文件

  /*
   * 工程机制：工程 = 一个文件夹。
   *
   *   MyUI/
   *     project.json   设计文档（与旧版单文件 JSON 100% 兼容）
   *     export/        「导出 C」的默认落点
   *
   * 绑定文件夹用的是 File System Access API（http://localhost 与 https 下可用；
   * file:// 直开时 showDirectoryPicker 不在，降级成原来的下载/选文件流程）。
   * 文件夹句柄存进 IndexedDB，重开浏览器后顶栏出现「恢复上次工程」按钮。
   */
  var projectDir = null;
  var projectName = '';
  var projDirty = false;
  var autoSaveTimer = 0;
  var FS_OK = typeof window.showDirectoryPicker === 'function';
  var projStatusEl = document.getElementById('proj-status');

  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function setProjStatus(txt) {
    if (projStatusEl) projStatusEl.textContent = txt;
    document.title = 'LVGL-Designer' + (txt ? ' — ' + txt.split(' · ')[0] : '');
  }
  function markDirty() {
    projDirty = true;
    clearTimeout(autoSaveTimer);
    setProjStatus((projectName || '未命名工程') + ' · 修改中…');
    if (projectDir) {
      autoSaveTimer = setTimeout(function () {
        if (!projectDir || !projDirty) return;
        writeProjectTo(projectDir, true).catch(function () { /* 下次再试 */ });
      }, 2500);
    }
  }

  /* ---- IndexedDB 最小封装：只为了把文件夹句柄活过浏览器重启 ---- */
  function idbRun(mode, fn) {
    return new Promise(function (resolve, reject) {
      var rq = indexedDB.open('lvgl-designer', 1);
      rq.onupgradeneeded = function () { rq.result.createObjectStore('kv'); };
      rq.onerror = function () { reject(rq.error); };
      rq.onsuccess = function () {
        var tx = rq.result.transaction('kv', mode);
        var out;
        /* put() 对不可克隆的值是同步抛异常的，不接住 promise 就永远不落定 */
        try { out = fn(tx.objectStore('kv')); }
        catch (err) { rq.result.close(); reject(err); return; }
        tx.oncomplete = function () { rq.result.close(); resolve(out && out.result !== undefined ? out.result : undefined); };
        tx.onerror = function () { rq.result.close(); reject(tx.error); };
      };
    });
  }
  function idbSet(k, v) { return idbRun('readwrite', function (s) { return s.put(v, k); }).catch(function () {}); }
  function idbDel(k) { return idbRun('readwrite', function (s) { return s.delete(k); }).catch(function () {}); }

  function projectJSON() { return JSON.stringify(state.doc, null, 2); }

  async function writeProjectTo(dir, silent) {
    var fh = await dir.getFileHandle('project.json', { create: true });
    var w = await fh.createWritable();
    await w.write(projectJSON());
    await w.close();
    projDirty = false;
    var t = new Date();
    var verb = silent ? '已自动保存' : '已保存';
    setProjStatus(projectName + ' · ' + verb + ' ' + pad2(t.getHours()) + ':' + pad2(t.getMinutes()));
  }

  async function saveProject() {
    if (!FS_OK) { saveJSON(); return; }   /* 浏览器不支持选文件夹：退回下载 JSON */
    try {
      if (!projectDir) {
        projectDir = await window.showDirectoryPicker({ mode: 'readwrite' });
        hideResume();
      }
      /* 工程名跟文件夹走，写回 doc 让 JSON 自我描述 */
      state.doc.settings = state.doc.settings || {};
      state.doc.settings.projectName = projectDir.name;
      projectName = projectDir.name;
      await writeProjectTo(projectDir, false);
      /* 句柄持久化放最后：就算 IndexedDB 失败，工程也已经落盘了 */
      idbSet('projectDir', projectDir);
      toast('工程已保存到「' + projectDir.name + '/project.json」（之后改动会自动保存）', 'ok');
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      toast('保存失败：' + e.message, 'warn');
    }
  }

  async function loadFromDir(dir) {
    showLoading('正在打开工程「' + dir.name + '」…');
    try {
      var fh = await dir.getFileHandle('project.json');
      var file = await fh.getFile();
      var text = await file.text();
      var doc = await parseDocAsync(text);
      projectDir = dir;
      projectName = dir.name;
      projDirty = false;
      hideResume();
      applyDoc(doc);
      setProjStatus(projectName + ' · 已打开');
      idbSet('projectDir', dir);   /* 失败不影响本次打开 */
      toast('已打开工程「' + dir.name + '」（改动将自动保存到该文件夹）', 'ok');
    } catch (e) {
      projectDir = null;
      if (e && e.name === 'NotFoundError') {
        toast('「' + dir.name + '」里没有 project.json —— 先点「保存」生成一个', 'warn');
      } else {
        toast('打开失败：' + (e && e.message || e), 'bad');
      }
    } finally {
      hideLoading();
    }
  }

  async function openProjectDir() {
    if (!FS_OK) return;
    try {
      var dir = await window.showDirectoryPicker({ mode: 'readwrite' });
      await loadFromDir(dir);
    } catch (e) {
      if (e && e.name !== 'AbortError') toast('打开失败：' + e.message, 'warn');
    }
  }

  function newProject() {
    if (projDirty && !window.confirm('当前工程有未保存的改动，新建后会丢失。确定继续？')) return;
    var s = currentScreen();
    state.doc = IR.newDoc(s.w, s.h);
    state.doc.settings = { projectName: '未命名工程' };
    projectName = '未命名工程';
    projectDir = null;
    projDirty = false;
    idbDel('projectDir');
    hideResume();
    applyDoc(state.doc);
    setProjStatus('未命名工程');
    toast('已新建工程（当前分辨率 ' + s.w + ' × ' + s.h + ' 保留）', 'ok');
  }

  /* ---- 恢复上次工程：浏览器重启后句柄权限回落为 prompt，需要一次用户手势 ---- */
  var resumeBtn = document.getElementById('btn-resume');
  function hideResume() { if (resumeBtn) resumeBtn.hidden = true; }
  async function tryRestoreProject() {
    if (!FS_OK || !resumeBtn) return;
    try {
      var h = await new Promise(function (resolve) {
        var rq = indexedDB.open('lvgl-designer', 1);
        rq.onupgradeneeded = function () { rq.result.createObjectStore('kv'); };
        rq.onsuccess = function () {
          var tx = rq.result.transaction('kv', 'readonly');
          var g = tx.objectStore('kv').get('projectDir');
          g.onsuccess = function () { resolve(g.result || null); };
          g.onerror = function () { resolve(null); };
        };
        rq.onerror = function () { resolve(null); };
      });
      if (!h) return;
      var perm = await h.queryPermission({ mode: 'readwrite' });
      if (perm === 'granted') {
        await loadFromDir(h);
      } else {
        resumeBtn.textContent = '恢复上次工程「' + h.name + '」';
        resumeBtn.hidden = false;
        resumeBtn.onclick = async function () {
          try {
            var p = await h.requestPermission({ mode: 'readwrite' });
            if (p === 'granted') await loadFromDir(h);
            else hideResume();
          } catch (err) { hideResume(); }
        };
      }
    } catch (e) { /* IndexedDB 不可用就算了 */ }
  }

  /* 旧版流程保留：不支持选文件夹的浏览器用下载 JSON / 选文件兜底 */
  function saveJSON() {
    var blob = new Blob([projectJSON()], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = (state.doc.screens[0].name || 'ui') + '.json';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }

  /* ---------------------------------------------------------------- 加载/保存 */

  var loadingEl = document.getElementById('loading-mask');
  function showLoading(msg) {
    if (!loadingEl) return;
    var t = document.getElementById('loading-text');
    if (t) t.textContent = msg || '正在加载…';
    loadingEl.hidden = false;
  }
  function hideLoading() {
    if (loadingEl) loadingEl.hidden = true;
  }

  /**
   * 后台解析工程 JSON：JSON.parse + migrate 都不在主线程做。
   * 5.5MB 的工程 parse 要几百毫秒，以前全冻在 UI 线程上。
   *
   * file:// 直开页面时浏览器禁止 Worker —— new Worker 抛异常或 onerror，
   * 这时退回主线程解析，行为与旧版一致（少了并行，不出错）。
   */
  function parseDocAsync(text) {
    return new Promise(function (resolve, reject) {
      var w = null;
      try { w = new Worker('js/worker.js'); } catch (e) { w = null; }
      if (!w) {
        setTimeout(function () {
          try { resolve(IR.migrate(JSON.parse(text))); }
          catch (err) { reject(err); }
        }, 30);
        return;
      }
      var tid = setTimeout(function () {
        w.terminate();
        reject(new Error('解析超时（30s）'));
      }, 30000);
      w.onmessage = function (e) {
        var m = e.data || {};
        if (m.type === 'parsed') {
          clearTimeout(tid); w.terminate();
          resolve(m.doc);
        } else if (m.type === 'failed') {
          clearTimeout(tid); w.terminate();
          reject(new Error(m.error || '解析失败'));
        }
      };
      w.onerror = function () {
        /* worker 起不来：退回主线程，不让加载流程死掉 */
        clearTimeout(tid); w.terminate();
        try { resolve(IR.migrate(JSON.parse(text))); }
        catch (err) { reject(err); }
      };
      w.postMessage({ type: 'parse', text: text });
    });
  }

  function loadJSON(file) {
    showLoading('正在解析 ' + file.name + ' …');
    var reader = new FileReader();
    reader.onload = function () {
      parseDocAsync(String(reader.result)).then(function (doc) {
        applyDoc(doc);
        hideLoading();
        toast('已载入 ' + file.name, 'ok');
      }).catch(function (err) {
        hideLoading();
        toast('读取失败：' + err.message, 'bad');
      });
    };
    reader.onerror = function () {
      hideLoading();
      toast('读取失败：文件读不出来', 'bad');
    };
    reader.readAsText(file);
  }

  /**
   * 换一份文档。
   *
   * 读取文件和载入示例走同一条路 —— 少一份状态重置逻辑，就少一处
   * "示例载入后选中框还停在旧对象上"这类鬼问题。
   */
  function applyDoc(d) {
    d = IR.migrate(d);
    if (!d || !d.screens || !d.screens.length) throw new Error('格式不正确');
    state.doc = d;
    state.selectedId = null;
    state.styleEdit = null;
    state.activeScreenId = d.activeScreenId || d.screens[0].id;
    state.history.reset(d);
    var s = currentScreen();
    syncResField(s);
    renderAll();
    scheduleFontTabs();
    /* 960×600 这类大屏在 100% 下放不进舞台，直接给一个能看全的缩放 */
    fitZoom();
  }

  var RES_MIN = 16, RES_MAX = 4096;

  /** 把当前页的实际尺寸同步到顶栏两个输入框（切页、读取工程后都要调） */
  function syncResField(s) {
    document.getElementById('res-w').value = s.w;
    document.getElementById('res-h').value = s.h;
  }

  /** 手动设置当前页分辨率：回车或失焦生效，非法值回滚到原尺寸 */
  function applyResolution() {
    var wEl = document.getElementById('res-w');
    var hEl = document.getElementById('res-h');
    var rawW = String(wEl.value).trim();
    var rawH = String(hEl.value).trim();
    if (!/^\d+$/.test(rawW) || !/^\d+$/.test(rawH)) {
      alert('宽高必须是 ' + RES_MIN + '–' + RES_MAX + ' 之间的整数像素');
      syncResField(currentScreen());
      return;
    }
    var w = Number(rawW), h = Number(rawH);
    if (w < RES_MIN || h < RES_MIN || w > RES_MAX || h > RES_MAX) {
      alert('分辨率超出范围：宽高需在 ' + RES_MIN + '–' + RES_MAX + ' 像素之间');
      syncResField(currentScreen());
      return;
    }
    var s = currentScreen();
    if (s.w === w && s.h === h) { syncResField(s); return; }
    s.w = w;
    s.h = h;
    pushHistory();
    renderAll();
    syncResField(s);
  }

  /**
   * 「示例」在四个内置工程之间轮换。启动时自动展示 glass-panel，
   * 点一下到 bending-machine（800×480 折弯机工控界面），
   * 再点是 glass-simple（简单毛玻璃 + 开源图标），最后 smart-home。
   * 不用弹菜单也能都看得到。
   */
  var DEMO_KEYS = ['glass-panel', 'bending-machine', 'glass-simple', 'smart-home'];

  function loadDemo() {
    var demos = global.LV_DEMOS || {};
    var keys = DEMO_KEYS.filter(function (k) { return demos[k]; });
    if (!keys.length) { alert('示例文件缺失（demos/*.js）'); return; }
    var next = keys[(keys.indexOf(state.demoKey) + 1) % keys.length];
    /* 当前就是没动过的内置示例时，直接切；用户改过或读进来的工程才要确认 */
    var pristine = !!state.demoKey && !state.history.canUndo();
    var ok = pristine ||
      confirm('切换示例会替换当前设计，且不能撤销。\n继续前请先"保存"导出你现在的工程。');
    if (!ok) return;
    applyDoc(JSON.parse(JSON.stringify(demos[next])));
    state.demoKey = next;
  }

  /*
   * 真机运行。
   *
   * 画布是 DOM 近似：改样式快、能选中，但它不是 LVGL。
   * 这里起一个真的 LVGL 进程，把它的帧流接到 canvas 上：
   *
   *   浏览器 --POST doc--> 服务端 --gcc--> sim.exe --live
   *          <-- 脏矩形帧流（RGBA）--|     <-- UDP 鼠标事件 --
   *
   * 因为进程一直活着，hover、按下、滚动、动画都是真的在发生 ——
   * 这是它和"点一下回一张图"的区别：单帧给的是某一刻的像素，
   * 而这些效果本身就是"随时间"的东西。
   */

  var SIM_PORTS = [5178, 5188, 5179, 5189, 5180];
  var simModal = document.getElementById('sim-modal');
  var simCanvas = document.getElementById('sim-canvas');
  var simWait = document.getElementById('sim-wait');
  var simErr = document.getElementById('sim-err');
  var simMeta = document.getElementById('sim-meta');
  var simHint = document.getElementById('sim-hint');
  var simRunBtn = document.getElementById('btn-run');
  var simBuildBtn = document.getElementById('btn-build');
  var simBuildTxt = document.getElementById('build-txt');
  var toastEl = document.getElementById('toast');
  var simZoomBtn = document.getElementById('btn-sim-zoom');

  var simBase;            /* undefined=没探测过，null=没有可用服务，字符串=地址 */
  var simSession = null;  /* 服务端给的会话 id，鼠标事件靠它找进程 */
  var simAbort = null;    /* 关浮层时掐断流：服务端据此杀掉进程 */
  var simRx = null;       /* 跨 chunk 的半帧残留 */
  var simFrames = 0;
  var simBusy = false;
  var simRun = 0;         /* 每次 startLive 加一：旧请求的收尾不能把新会话的忙标志清掉 */
  var simWant = 1;        /* 1=原始像素(960×600)，2=超采样渲染(1920×1200) 缩回同样大小 */

  /* ---- 编译 ---- */
  var simBuildBusy = false;
  var simBuiltSig = '';   /* 编译成功时那份文档的指纹：设计改了它就对不上 */

  /*
   * 画面永远按设计原始尺寸显示：960×600 设备像素，占 960×600 个物理像素。
   * 这是"烧到板子上是什么样，这里就是什么样"的唯一解释，视觉大小不加戏。
   *
   * 但"原始尺寸"和"能不能更平滑"是两件事。板子只有 960×600 个像素，
   * 抗锯齿只能靠 1 个像素的混合去表现边缘 —— 那是物理上限，再改渲染器
   * 也就这样。想在桌面屏上看得更平滑，只能用超采样：让 LVGL 按 1920×1200
   * 真画一遍（坐标、线宽、字号都 ×2），再由浏览器把它精确降到 960 物理像素。
   * 这样每 1 个显示像素由 4 个渲染像素平均出来，边缘就平了，而界面大小不变。
   *
   * 默认仍是原始像素 —— 那才是真机输出。高清是给"看细节"用的，不记忆。
   */
  simWant = 1;   /* 固定从原始尺寸开始 */

  /*
   * 服务地址是要"找"出来的，不能假定页面就是它托管的。
   * 以前这里写死相对路径 api/sim——只有从 http://localhost:5178 打开才成立。
   * 从 file:// 打开、或从 IDE 的预览面板打开（那个服务器只读，POST 一律 403），
   * 按钮就废了。现在按优先级探测，服务端开了 CORS，跨源也能连。
   */
  function simSaved() {
    try { return localStorage.getItem('lvgl.sim.base') || ''; } catch (e) { return ''; }
  }
  function simRemember(base) {
    try {
      if (base) localStorage.setItem('lvgl.sim.base', base);
      else localStorage.removeItem('lvgl.sim.base');
    } catch (e) { /* 隐私模式写不了，无所谓 */ }
  }

  function pingBase(base) {
    return new Promise(function (resolve) {
      var ctl = typeof AbortController === 'function' ? new AbortController() : null;
      var timer = setTimeout(function () { if (ctl) ctl.abort(); }, 600);
      fetch((base || '') + '/api/ping', { cache: 'no-store', signal: ctl ? ctl.signal : undefined })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (j) { clearTimeout(timer); resolve(j && j.ok ? base : null); })
        .catch(function () { clearTimeout(timer); resolve(null); });
    });
  }

  function simDiscover() {
    var cands = [];
    var saved = simSaved();
    if (saved) cands.push(saved);
    if (location.protocol === 'http:' || location.protocol === 'https:') cands.push('');
    SIM_PORTS.forEach(function (p) { cands.push('http://127.0.0.1:' + p); });
    cands = cands.filter(function (v, i) { return v === '' || cands.indexOf(v) === i; });

    /*
     * 串行、命中即停。并行看着快，但每个连不上的端口都在控制台留一条
     * ERR_CONNECTION_REFUSED，打开一页冒四条红字，用户会以为软件坏了。
     */
    var i = 0;
    function next() {
      if (i >= cands.length) { simBase = null; return Promise.resolve(null); }
      var c = cands[i++];
      return pingBase(c).then(function (hit) {
        if (hit === null) return next();
        simBase = hit;
        simRemember(hit);
        return hit;
      });
    }
    return next();
  }

  function simLabel(base) {
    return base ? base.replace(/^https?:\/\//, '') : '同源';
  }

  /* ---------------------------------------------------------------- 提示条 */

  var toastTimer = 0;
  function toast(msg, kind, ms) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.className = 'toast' + (kind ? ' is-' + kind : '');
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    /* 报错不自动消失：gcc 的定位信息要留得住，让人能复制 */
    if (kind === 'bad') return;
    toastTimer = setTimeout(function () { toastEl.hidden = true; }, ms || 2600);
  }

  /* ---------------------------------------------------------------- 编译 */

  /*
   * 这份指纹只要用来回答一个问题："现在屏幕上的设计，还是刚才编译过的那份吗？"
   * 点编译、点运行时各算一次（一次 stringify，几毫秒），不在渲染循环里算 ——
   * 拖拽时每帧 stringify 一百多 KB 的文档会掉帧。
   */
  function simDocSig() {
    try {
      return JSON.stringify({ d: state.doc, s: state.activeScreenId, k: simWant });
    } catch (e) { return ''; }
  }

  function simSetBuild(st, info) {
    if (!simBuildBtn) return;
    simBuildBtn.classList.remove('is-ok', 'is-bad');
    simBuildBtn.disabled = false;
    if (st === 'busy') {
      simBuildTxt.textContent = '编译中…';
      simBuildBtn.disabled = true;
      simBuildBtn.title = '正在生成 C 代码并调用 gcc…';
    } else if (st === 'ok') {
      simBuildTxt.textContent = '已编译';
      simBuildBtn.classList.add('is-ok');
      simBuildBtn.title = (info ? info.w + '×' + info.h + ' · ' + info.ms + ' ms · ' +
        Math.round((info.bytes || 0) / 1024) + ' KB' : '') +
        '\n点「运行」可直接启动，不会重新编译';
    } else if (st === 'bad') {
      simBuildTxt.textContent = '编译失败';
      simBuildBtn.classList.add('is-bad');
      simBuildBtn.title = String(info || '').slice(0, 1200);
    } else {
      simBuildTxt.textContent = '编译';
      simBuildBtn.title = '把当前页面编译成可执行文件（只编译，不运行）';
    }
  }

  /*
   * 编译 = POST /api/build。服务端只出 exe，不 spawn。
   * 它和「运行」用同一个缓存键（文档 + 页面 + 采样倍数），
   * 所以编译完再点运行是直接起进程，不会白等一次 gcc。
   */
  function simCompile(quiet) {
    if (simBuildBusy) return Promise.resolve(null);
    simBuildBusy = true;
    var sig = simDocSig();
    simSetBuild('busy');

    return simDiscover().then(function () {
      if (simBase === null) throw new Error('没找到编译服务，先运行 node sim/server.js');
      var screen = currentScreen();
      return fetch((simBase || '') + '/api/build', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ doc: state.doc, screenId: screen.id, scale: simWant })
      });
    }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (j) {
      simBuildBusy = false;
      if (!j.ok) throw new Error(j.error || '编译失败');
      simBuiltSig = sig;
      simSetBuild('ok', j);
      if (!quiet) {
        toast('编译完成 · ' + j.w + '×' + j.h + ' · ' + j.ms + ' ms' +
          (j.cached ? '（命中缓存，没有重编）' : ''), 'ok');
      }
      return j;
    }).catch(function (e) {
      simBuildBusy = false;
      simBuiltSig = '';
      simSetBuild('bad', e.message);
      if (!quiet) toast('编译失败\n' + e.message, 'bad');
      return null;
    });
  }

  function simSyncBtn() {
    if (!simRunBtn) return;
    var off = simBase === null;
    simRunBtn.classList.toggle('is-off', off);
    simRunBtn.title = off
      ? '运行需要本机的编译服务：node sim/server.js（当前没找到）'
      : '运行真机程序，可以交互' + (simBase ? '（' + simLabel(simBase) + '）' : '');
    if (simBuildBtn && off && !simBuildBusy) {
      simBuildBtn.classList.toggle('is-off', true);
      simBuildBtn.title = '编译需要本机的编译服务：node sim/server.js（当前没找到）';
    } else if (simBuildBtn && !off && !simBuildBtn.classList.contains('is-ok') &&
               !simBuildBtn.classList.contains('is-bad')) {
      simBuildBtn.classList.remove('is-off');
    }
  }

  /* ---------------------------------------------------------------- 帧解析 */

  /*
   * 帧格式：'F' + x,y,w,h（各 u16 LE）+ w*h*4 字节 RGBA。
   * 一个 chunk 里可能有半帧（TCP 不保证边界），也可能有好几帧（一次 flush
   * 常常吐出好几条带子）。所以必须有一个跨 chunk 的残留缓冲。
   */
  function simPush(chunk) {
    var buf;
    if (simRx && simRx.length) {
      buf = new Uint8Array(simRx.length + chunk.length);
      buf.set(simRx, 0);
      buf.set(chunk, simRx.length);
    } else {
      buf = chunk;
    }

    var off = 0;
    while (buf.length - off >= 9) {
      if (buf[off] !== 0x46) { off++; continue; }   /* 不是 'F'：丢一个字节重新对齐 */
      var w = buf[off + 5] | (buf[off + 6] << 8);
      var h = buf[off + 7] | (buf[off + 8] << 8);
      if (!w || !h) { off++; continue; }
      var need = 9 + w * h * 4;
      if (buf.length - off < need) break;

      var x = buf[off + 1] | (buf[off + 2] << 8);
      var y = buf[off + 3] | (buf[off + 4] << 8);
      var img = simCanvas.getContext('2d').createImageData(w, h);
      img.data.set(buf.subarray(off + 9, off + need));
      simCanvas.getContext('2d').putImageData(img, x, y);
      simFrames++;
      off += need;
    }
    simRx = buf.subarray(off);
  }

  /* -------------------------------------------------------------- 显示倍率 */

  /*
   * 缩放这件事只有一条规矩：**一个设备像素必须正好铺满 n×n 个物理像素**。
   * 差一点，浏览器就得插值 —— 那是"糊"；或者最近邻硬凑 —— 那是"锯齿"。
   * 两者是同一个错误的两面，光把 CSS 锁成设备像素数只解决了一半。
   *
   * 为什么：devicePixelRatio=1.25 的屏上（Windows 125% 很常见），
   * CSS 写 960px 实际落在 1200 个物理像素上 = 设备像素的 1.25 倍。
   * 非整数 → 有的像素被复制成 2 个、有的 1 个 → 竖笔画的宽度一列粗一列细，
   * 看上去就是锯齿。正确的 CSS 尺寸 = 设备像素 × n / dpr：
   *   960 × 1 / 1.25 = 768px  → 物理 960，像素精确，视觉大小和 dpr=1 时一模一样。
   *
   * n 只取 1 或 2（再大就是单纯放大），且永不小于 1（缩小同样破坏 1:1）。
   * 放不下就让 .sim-body 滚动，不压画面。
   */
  function simDpr() { return window.devicePixelRatio || 1; }

  /*
   * 显示这一侧只有一件事：**一个画布像素落在整数个物理像素上**。
   * 渲染分辨率不归它管 —— 1× 是服务端出 960×600，2× 是服务端按 1920×1200
   * 重新画一遍（见 sim/scale.js）。这里只把 w/dpr 铺开：
   * CSS 768 + dpr 1.25 正好落在 960 个物理像素上，既不插值也不硬凑。
   */
  function simFit() {
    var w = simCanvas.width, h = simCanvas.height;
    if (!w || !h) return;
    var dpr = simDpr();
    /*
     * 画布宽 / (dpr × 采样倍数) = 该占多少 CSS 像素。
     * 画布 1920、采样 2、dpr 1 → 960 CSS px = 960 物理像素，和原始尺寸一样大。
     * 两位小数够用：dpr 1.25 时结果仍是有限小数，误差 < 0.005 CSS px。
     */
    var cw = w / (dpr * simWant);
    var ch = h / (dpr * simWant);
    simCanvas.style.width = (Math.round(cw * 100) / 100) + 'px';
    simCanvas.style.height = (Math.round(ch * 100) / 100) + 'px';
    /*
     * 降采样的方式决定成败。
     * 1:1 时必须 pixelated —— 让浏览器别碰它，一个像素对一个像素。
     * 超采样时必须 auto —— 要的就是那圈双线性平均；pixelated 会退化成
     * 最近邻抽点，1920 里直接丢一半，比 1:1 还糟。
     */
    simCanvas.style.imageRendering = simWant > 1 ? 'auto' : 'pixelated';
    if (simZoomBtn) {
      simZoomBtn.hidden = false;
      simZoomBtn.textContent = simWant > 1 ? '高清' : '原始';
      simZoomBtn.title = simWant > 1
        ? '超采样：LVGL 按 ' + w + '×' + h + ' 重画了一遍（坐标/线宽/字号都乘过），' +
          '再降到 ' + Math.round(cw) + 'px 显示 —— 界面大小不变，边缘更平。点击回到原始像素'
        : '原始像素：LVGL 画 ' + w + '×' + h + '，一个设备像素对一个物理像素，' +
          '和烧到板子上一致。点击切到超采样（要重新编译，几秒）';
    }
  }

  /*
   * 切倍数 = 换一份可执行文件，不是改 CSS。
   * 早先是把 canvas 的 CSS 宽乘 2 —— 那等于把 960 的位图拉成 1920，
   * 颗粒一起放大，看着就是锯齿。真正的 2× 要重新渲染。
   */
  function simRestart(scale) {
    if (simAbort) { try { simAbort.abort(); } catch (e) {} }
    simAbort = null;
    simSession = null;
    simRx = null;
    simCanvas.hidden = true;
    /*
     * 先把忙标志放开再开新的：旧请求的 .catch/.then 是异步收尾，
     * 它会在后面把 simBusy 写回 false —— 那是上一轮的收尾，不该影响这一轮。
     * startLive 里的 simRun 单调递增，就是为了让那次收尾认出"我已经过气了"。
     */
    simBusy = false;
    simWant = scale;
    startLive(scale);
  }

  if (simZoomBtn) {
    simZoomBtn.addEventListener('click', function () {
      simRestart(simWant === 1 ? 2 : 1);
    });
  }

  /* 窗口/屏幕变了要重算：缩放比例先落到 css px，再乘 dpr 才是物理像素 */
  var simFitTimer = 0;
  window.addEventListener('resize', function () {
    if (simCanvas.hidden) return;
    clearTimeout(simFitTimer);
    simFitTimer = setTimeout(simFit, 120);
  });

  /* ---------------------------------------------------------------- 输入 */

  function simPoint(e) {
    var box = simCanvas.getBoundingClientRect();
    /* 画布按整数个物理像素显示过，屏幕坐标要换算回设备像素 */
    var k = simCanvas.width / box.width;
    return {
      x: Math.round((e.clientX - box.left) * k),
      y: Math.round((e.clientY - box.top) * k)
    };
  }

  var simLastMove = 0;
  var simInputs = 0;
  function simInput(t, p) {
    if (!simSession || !p) return;
    simInputs++;
    fetch((simBase || '') + '/api/input', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ session: simSession, t: t, x: p.x, y: p.y })
    }).catch(function () { /* 进程没了就没了，下一次点击会重开会话 */ });
  }

  /* ---------------------------------------------------------------- 生命周期 */

  function simClose() {
    simModal.hidden = true;
    if (simAbort) { try { simAbort.abort(); } catch (e) {} }
    simAbort = null;
    simSession = null;
    simRx = null;
    simCanvas.hidden = true;
    simHint.hidden = true;
    if (simZoomBtn) simZoomBtn.hidden = true;
    /* 关掉就回到原始尺寸：临时按过 2× 不该带到下一次打开 */
    simWant = 1;
  }

  function simFail(msg, link) {
    simWait.hidden = true;
    simCanvas.hidden = true;
    simHint.hidden = true;
    if (simZoomBtn) simZoomBtn.hidden = true;
    simErr.hidden = false;
    simErr.textContent = msg;
    if (link) {
      var a = document.createElement('a');
      a.className = 'sim-link';
      a.href = link.href;
      a.target = '_blank';
      a.rel = 'noopener';
      a.textContent = link.text;
      simErr.appendChild(a);
    }
  }

  function startLive(scale) {
    if (simBusy) return;
    simBusy = true;
    var myRun = ++simRun;
    /* 这个函数会被直接当 click 处理器绑上，第一个参数是事件对象 —— 只认数字 */
    if (typeof scale === 'number' && isFinite(scale) && scale > 0) simWant = Math.round(scale);
    /* 切倍数要重编，比直接开慢；说清楚在等什么，别让人以为卡住 */
    var slow = simWant > 1;
    simModal.hidden = false;
    simCanvas.hidden = true;
    simErr.hidden = true;
    simHint.hidden = true;
    if (simZoomBtn) simZoomBtn.hidden = true;
    simWait.hidden = false;
    simWait.textContent = slow ? ('正在按 ' + simWant + '× 重新渲染（首次要编译，几秒）…')
                               : '正在查找模拟器…';
    simMeta.textContent = '';
    simFrames = 0;

    var s = currentScreen();
    var body = { doc: state.doc, screenId: s.id, scale: simWant };

    var ready = (simBase === undefined) ? simDiscover() : Promise.resolve(simBase);

    ready.then(function (base) {
      simSyncBtn();
      if (!base && base !== '') throw new Error('offline');
      /*
       * 编译过就直接说"启动"。
       * 已经编好了还写"正在编译"，用户会以为按钮没生效。
       */
      var warmed = simBuiltSig && simBuiltSig === simDocSig();
      simWait.textContent = warmed
        ? '正在启动设备…'
        : (simWant > 1 ? '正在编译高清版本（1920×1200，首次要重新生成 2× 字体）…'
                       : '正在编译并启动设备…');

      simAbort = new AbortController();
      return fetch(base + '/api/live', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: simAbort.signal
      }).then(function (r) {
        if (!r.ok) {
          return r.text().then(function (t) {
            var err = new Error(String(t || '').slice(0, 400) || ('HTTP ' + r.status));
            err.status = r.status;
            throw err;
          });
        }

        var sid = r.headers.get('X-Sim-Session');
        var w = Number(r.headers.get('X-Sim-W'));
        var h = Number(r.headers.get('X-Sim-H'));
        simSession = sid;
        simCanvas.width = w;
        simCanvas.height = h;
        simFit();                 /* 只按整数倍显示，见 simFit 的注释 */
        simRx = null;

        simWait.hidden = true;
        simCanvas.hidden = false;
        simHint.hidden = false;
        simMeta.textContent = w + ' × ' + h + ' · LVGL 9.5 · 实时' +
          (simWant > 1 ? ' · ' + simWant + '× 渲染' : '') +
          (base ? ' · ' + simLabel(base) : '');

        /* 读流：一直读到进程结束或用户关掉浮层 */
        var reader = r.body.getReader();
        function pump() {
          reader.read().then(function (chunk) {
            if (chunk.done) return;
            simPush(chunk.value);
            pump();
          }).catch(function () { /* abort 会走到这里，正常 */ });
        }
        pump();
      });
    }).catch(function (e) {
      if (e.name === 'AbortError') return;
      var msg = e.message || '';
      if (msg === 'offline') {
        simFail('没找到模拟器服务。\n\n' +
          '真机运行要用本机的 gcc 把 LVGL 编译出来，得先起这个进程：\n' +
          '    node sim/server.js\n\n' +
          '起来后点这里的链接，或者再点一次「真机」——不用刷新页面。',
          { href: 'http://127.0.0.1:5178/', text: '打开 http://127.0.0.1:5178' });
      } else if (e.status === 403 || e.status === 404 || e.status === 405) {
        simFail('这个地址拒绝了请求（HTTP ' + e.status + '）。\n\n' +
          '当前页面是从 ' + (location.origin === 'null' ? 'file://' : location.origin) +
          ' 打开的，它的服务器不转发 POST。\n' +
          '真机请求应该直连模拟器服务：http://127.0.0.1:5178\n' +
          '（如果服务没起，先跑 node sim/server.js）');
      } else {
        simFail('启动失败：\n' + msg);
      }
    }).then(function () {
      if (myRun === simRun) simBusy = false;   /* 过气的那一轮不要动新会话 */
    });
  }

  /*
   * 给测试留的观察口。
   * 断言"真的在跑"不能只看 canvas 非空——首帧也是非空的。
   * 要看的是"有没有新帧进来"，那就得能读到计数。
   */
  /*
   * 调试出口：自动化脚本和浏览器控制台都要能看见"文档现在长什么样"。
   * 之前排多画板的 bug 时，就是因为看不到 doc 才只能靠猜。
   */
  window.__doc = function () { return state.doc; };
  window.__ui = function () { return { active: state.activeScreenId, selected: state.selectedId, zoom: state.zoom }; };

  window.__simStats = function () {
    return { frames: simFrames, inputs: simInputs, session: simSession,
             base: simBase, live: !simCanvas.hidden };
  };

  /* 启动时静默探一次：按钮上先给出"能不能用"，别等用户点了才发现 */
  setTimeout(function () {
    if (simBase !== undefined) return;
    simDiscover().then(simSyncBtn);
  }, 400);

  // ---------------------------------------------------------------- 绑定

  document.getElementById('btn-undo').addEventListener('click', undo);
  document.getElementById('btn-redo').addEventListener('click', redo);
  document.getElementById('btn-del').addEventListener('click', deleteSelected);
  document.getElementById('btn-dup').addEventListener('click', duplicateSelected);
  document.getElementById('btn-save').addEventListener('click', saveProject);
  document.getElementById('btn-new').addEventListener('click', newProject);
  var openDirBtn = document.getElementById('btn-open-dir');
  if (openDirBtn && FS_OK) {
    openDirBtn.hidden = false;
    openDirBtn.addEventListener('click', openProjectDir);
  }
  document.getElementById('btn-demo').addEventListener('click', loadDemo);
  /* 别直接把 startLive 挂上去：它的第一个参数是 scale，事件对象会把 simWant 污染成 NaN */
  if (simBuildBtn) {
    simBuildBtn.addEventListener('click', function () { simCompile(); });
  }

  if (simRunBtn) {
    simRunBtn.addEventListener('click', function () {
      /*
       * 设计改过而产物还是旧的 —— 服务端会自己发现并重编（key 变了），
       * 但那要多等几秒。先说一声，免得以为卡住了。
       */
      if (simBuiltSig && simBuiltSig !== simDocSig()) {
        simSetBuild('idle');
        toast('设计已改动，运行前会重新编译', '', 2200);
      }
      startLive(simWant);
    });
  }

  /*
   * 鼠标事件直接转给真 LVGL：D=按下 U=抬起 M=移动。
   * 移动节流到 30fps —— 往上抬只会让 UDP 群发，LVGL 一帧也只处理一次。
   */
  simCanvas.addEventListener('mousedown', function (e) {
    e.preventDefault();
    simInput('D', simPoint(e));
  });
  simCanvas.addEventListener('mouseup', function (e) { simInput('U', simPoint(e)); });
  simCanvas.addEventListener('mouseleave', function (e) { simInput('U', simPoint(e)); });
  simCanvas.addEventListener('mousemove', function (e) {
    var now = Date.now();
    if (now - simLastMove < 33) return;
    simLastMove = now;
    simInput('M', simPoint(e));
  });
  /* 触摸屏也走同一套：真机上手指就是指针 */
  simCanvas.addEventListener('touchstart', function (e) {
    if (!e.touches[0]) return;
    e.preventDefault();
    simInput('D', simPoint(e.touches[0]));
  }, { passive: false });
  simCanvas.addEventListener('touchmove', function (e) {
    if (!e.touches[0]) return;
    e.preventDefault();
    simInput('M', simPoint(e.touches[0]));
  }, { passive: false });
  simCanvas.addEventListener('touchend', function (e) {
    if (!e.changedTouches[0]) return;
    simInput('U', simPoint(e.changedTouches[0]));
  });
  document.getElementById('btn-sim-close').addEventListener('click', simClose);
  simModal.addEventListener('click', function (e) { if (e.target === simModal) simClose(); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && !simModal.hidden) simClose();
  });
  /* 自动保存 2.5s 一拍，手快关页面也可能撞上未落盘的改动 —— 拦一下 */
  window.addEventListener('beforeunload', function (e) {
    if (projDirty) { e.preventDefault(); e.returnValue = ''; }
  });

  document.getElementById('btn-load').addEventListener('click', function () {
    document.getElementById('file-load').click();
  });
  document.getElementById('file-load').addEventListener('change', function (e) {
    if (e.target.files[0]) loadJSON(e.target.files[0]);
    e.target.value = '';
  });

  /* 图片/字体是常驻面板：顶栏按钮滚过去，面板内按钮做导入和保存 */
  document.getElementById('btn-assets').addEventListener('click', function () { focusPanel('panel-assets'); });
  document.getElementById('btn-font').addEventListener('click', function () { focusPanel('panel-fonts'); });
  document.getElementById('btn-font-save').addEventListener('click', saveFontSettings);
  document.getElementById('btn-asset-import').addEventListener('click', function () {
    document.getElementById('file-image').click();
  });
  document.getElementById('file-image').addEventListener('change', function (e) {
    var f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    decodeImageFile(f, function (asset, suggested, label) {
      pendingAsset = { asset: asset, suggested: suggested, fileLabel: label };
      focusPanel('panel-assets');
      renderAssetsPanel();
    });
  });

  /* 方向按"行在列表里的位置"来：上 = 往上走一行，与拖拽一致 */
  document.getElementById('btn-layer-up').addEventListener('click', function () { moveLayer(-1); });
  document.getElementById('btn-layer-down').addEventListener('click', function () { moveLayer(1); });

  document.getElementById('btn-zoom-out').addEventListener('click', function () { zoomStep(-1); });
  document.getElementById('btn-zoom-in').addEventListener('click', function () { zoomStep(1); });
  document.getElementById('btn-zoom-reset').addEventListener('click', resetView);
  document.getElementById('btn-zoom-fit').addEventListener('click', fitZoom);

  /*
   * 滚轮缩放。
   *
   * 必须累积 delta 再判档：触控板一次轻扫会连发几十个 deltaY=1~3 的事件，
   * 每来一个就跳一档的话，手指轻轻一划就从 100% 冲到 300%。
   * 所以攒够 WHEEL_STEP 才走一档；停手 160ms 后清零余量，
   * 否则反向滚动时要先把余量抵消掉，手感发木。
   *
   * 拖拽控件过程中不缩放：节点坐标是按缩放比折算的，
   * 中途换比例会让这次拖动的基准失真。
   */
  var WHEEL_STEP = 48;
  var wheelAcc = 0;
  var wheelResetTimer = 0;

  stageEl.addEventListener('wheel', function (e) {
    if (drag) return;

    /* Shift + 滚轮 = 纵向平移：放大到溢出时得有办法挪视野 */
    if (e.shiftKey) {
      e.preventDefault();
      stageEl.scrollTop += e.deltaY || e.deltaX;
      return;
    }

    /*
     * 触控板左右滑（deltaX 为主）也当平移，别让它触发缩放——
     * 用户想横向看画布，结果画布一路缩小，非常难受。
     */
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      e.preventDefault();
      stageEl.scrollLeft += e.deltaX;
      return;
    }

    e.preventDefault();

    /* deltaMode: 0=像素 1=行 2=页。后两种折成像素，否则鼠标滚一格只走 1 */
    var unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? stageEl.clientHeight : 1;
    wheelAcc += e.deltaY * unit;

    var anchor = { x: e.clientX, y: e.clientY };
    /*
     * 一个事件最多走一档：鼠标滚一格 deltaY 就是 100~120，
     * 按 while 摊的话滚一格会连跳两档（100/48 = 2.08）。
     */
    if (Math.abs(wheelAcc) >= WHEEL_STEP) {
      var dir = wheelAcc > 0 ? -1 : 1;   /* 往下滚 = 缩小，和 PS / Figma 一致 */
      wheelAcc = 0;
      zoomStep(dir, anchor);
    }

    clearTimeout(wheelResetTimer);
    wheelResetTimer = setTimeout(function () { wheelAcc = 0; }, 160);
  }, { passive: false });

  document.getElementById('btn-style-new').addEventListener('click', newStyle);

  document.getElementById('btn-export-c').addEventListener('click', exportC);

  document.getElementById('btn-code').addEventListener('click', function () {
    appEl.classList.toggle('coder-open');
    if (appEl.classList.contains('coder-open')) {
      renderCodeBody();
      if (fontStale) loadFontTabs();
    } else {
      freeCodeDom();
    }
  });
  document.getElementById('btn-close-code').addEventListener('click', function () {
    appEl.classList.remove('coder-open');
    freeCodeDom();
  });

  /*
   * 关面板就把大文本从 DOM 里卸掉：带大背景图的工程里 ui_assets.c
   * 渲染出来是 2.9MB 的节点，一直挂在（隐藏的）DOM 里会让整页持续变钝，
   * 再打开也要付一次大布局。高亮结果在 hlCache 里，重开是纯 innerHTML。
   */
  function freeCodeDom() {
    codeEl.textContent = '';
    lastCodeHtml = null;
  }

  document.getElementById('btn-copy').addEventListener('click', function () {
    var entry = state.raw[state.tabKey];
    var text = entry ? entry.text : '';
    var b = document.getElementById('btn-copy');
    var done = function (ok) {
      b.textContent = ok ? '已复制' : '复制失败';
      setTimeout(function () { b.textContent = '复制'; }, 1000);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(false); });
    } else {
      done(false);
    }
  });

  ['res-w', 'res-h'].forEach(function (id) {
    var input = document.getElementById(id);
    input.addEventListener('change', applyResolution);
    input.addEventListener('keydown', function (e) {
      /* number 输入框按回车不一定触发 change，显式 blur 保证生效 */
      if (e.key === 'Enter') { e.preventDefault(); input.blur(); }
    });
  });

  document.addEventListener('keydown', function (e) {
    var t = e.target;
    if (t && /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) return;

    var meta = e.ctrlKey || e.metaKey;

    if (meta && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo(); else undo();
      return;
    }
    if (meta && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
    if (meta && e.key.toLowerCase() === 's') { e.preventDefault(); saveProject(); return; }
    if (meta && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicateSelected(); return; }
    if (meta && e.key.toLowerCase() === 'c') { e.preventDefault(); if (copySelected()) toast('已复制控件，Ctrl+V 粘贴', 'ok', 1500); return; }
    if (meta && e.key.toLowerCase() === 'x') { e.preventDefault(); if (copySelected()) deleteSelected(); return; }
    if (meta && e.key.toLowerCase() === 'v') { e.preventDefault(); pasteClipboard(); return; }
    /* 缩放：Ctrl + / Ctrl - / Ctrl 0。键盘上 "+" 要按 shift，所以键值可能是 = 或 + */
    if (meta && (e.key === '+' || e.key === '=')) { e.preventDefault(); zoomStep(1); return; }
    if (meta && (e.key === '-' || e.key === '_')) { e.preventDefault(); zoomStep(-1); return; }
    if (meta && e.key === '0') { e.preventDefault(); resetView(); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelected(); return; }

    if (e.key === 'Escape') { state.styleEdit = null; select(null); return; }

    var nudge = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (nudge) {
      var found = IR.findNode(currentScreen().root, state.selectedId);
      if (!found || found.node.isScreen) return;
      e.preventDefault();
      var step = e.shiftKey ? 10 : 1;
      found.node.x = (Number(found.node.x) || 0) + nudge[0] * step;
      found.node.y = (Number(found.node.y) || 0) + nudge[1] * step;
      sync();
      refreshGeom(found.node);
      pushHistory();
    }
  });

  // ---------------------------------------------------------------- 启动

  /*
   * 打开编辑器直接展示「毛玻璃智能家居面板」，不用先点「示例」。
   * 启动时 state.doc 永远是 IR.newDoc() 那份种子工程（没有持久化），
   * 所以这里无条件替换；用户之后「读取」自己的工程不受影响。
   */
  if (global.LV_DEMOS && global.LV_DEMOS['glass-panel']) {
    applyDoc(JSON.parse(JSON.stringify(global.LV_DEMOS['glass-panel'])));
    state.demoKey = 'glass-panel';
  }

  state.history.reset(state.doc);
  buildPalette();
  /* 不预选任何对象：示例载入后画布上不该平白多一个选中框 */
  state.selectedId = null;
  state.tabKey = 'screen:' + state.activeScreenId;
  renderAll();
  initPanelCollapse();     /* 六个面板的折叠箭头 + 上次的折叠状态 */
  loadFontTabs();          /* 服务在的话，把字体页签异步补进代码面板 */
  setProjStatus('未命名工程');
  tryRestoreProject();     /* 上次的工程文件夹：权限还在就直接续上，否则给「恢复」按钮 */
  layoutStage();
  setZoom(100);
  centerStage();

  /*
   * 舞台尺寸会变：窗口缩放、代码抽屉开合都会改高度。
   * 留白要跟着重算，否则抽屉一开，可滚范围就不够了。
   * 高度变了之后把视野带回中心（分页条和画布一起），
   * 不然用户会看到画布贴在某个角上。
   */
  var stageRaf = 0;
  function onStageResize() {
    cancelAnimationFrame(stageRaf);
    stageRaf = requestAnimationFrame(function () {
      layoutStage();
      centerStage();
    });
  }
  if (window.ResizeObserver) new ResizeObserver(onStageResize).observe(stageEl);
  else window.addEventListener('resize', onStageResize);

  if (location.hash === '#code') appEl.classList.add('coder-open');
})(window);

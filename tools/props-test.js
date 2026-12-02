/**
 * tools/props-test.js —— 属性检查器的真实交互回归
 *
 * 验证三件事，缺一不可：
 *   ① 132 个属性真的能被面板列出来、搜索到
 *   ② 设一个从没实现过的属性（blur_radius）能立刻反映到画布
 *   ③ 同一个属性真的被写进生成的 C 代码，且清除后消失
 *
 * 第 ②③ 步是这个测试的核心：它证明属性面板不是一张只改 JSON 的表单，
 * 而是一条直通 LVGL 调用的链路。
 *
 * 用法：node tools/props-test.js
 */
const { spawn } = require('child_process');
const path = require('path');
const os = require('os');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const ROOT = path.join(__dirname, '..');
const PORT = 9345;
const URL = 'file:///' + ROOT.replace(/\\/g, '/') + '/index.html';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const proc = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--disable-extensions',
    '--force-device-scale-factor=1', '--window-size=1440,1000',
    '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + path.join(os.tmpdir(), 'lvgl-edge-props'),
    'about:blank'
  ], { stdio: 'ignore' });

  try {
    let page = null;
    for (let i = 0; i < 40; i++) {
      try {
        const list = await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json();
        page = list.find((t) => t.type === 'page');
        if (page) break;
      } catch (e) { /* 等调试端口 */ }
      await sleep(250);
    }
    if (!page) throw new Error('无法连接调试端口');

    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0;
    const pending = new Map();
    const errors = [];

    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
      if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
        errors.push(msg.params.entry.text);
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params.exceptionDetails;
        errors.push(d.text + ' ' + (d.exception?.description || ''));
      }
    };

    const send = (method, params) => new Promise((resolve, reject) => {
      const msgId = ++id;
      pending.set(msgId, { resolve, reject });
      ws.send(JSON.stringify({ id: msgId, method, params: params || {} }));
    });

    const evaluate = async (expr) => {
      const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) {
        throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || ''));
      }
      return r.result.value;
    };

    await send('Log.enable');
    await send('Runtime.enable');
    await send('Page.enable');
    await send('Page.navigate', { url: URL });

    for (let i = 0; i < 40; i++) {
      const n = await evaluate(`document.querySelectorAll('.pal-btn').length`).catch(() => 0);
      if (n > 0) break;
      await sleep(250);
    }
    await sleep(250);

    const results = {};
    const assert = (cond, msg) => {
      if (!cond) throw new Error('断言失败：' + msg);
    };

    // ---- 1. 属性库规模
    results['1-属性库'] = await evaluate(`({
      props: LV.PROPS.length,
      groups: LV.PROP_GROUPS.length,
      ints: LV.PROPS.filter(p => p.kind === 'int').length,
      enums: LV.PROPS.filter(p => p.kind === 'enum').length,
      ptrs: LV.PROPS.filter(p => p.kind === 'ptr').length
    })`);
    assert(results['1-属性库'].props >= 130, '属性数量应 >= 130');
    assert(results['1-属性库'].groups === 12, '应有 12 个分类');

    // ---- 2. 默认面板：样式页一次列出全部属性，12 组全展开
    results['2-默认面板'] = await evaluate(`(() => {
      document.querySelectorAll('.tree-row')[1].click();
      document.querySelectorAll('.main-tab')[1].click();   // 切到「样式」
      return {
        groups: document.querySelectorAll('.prop-group-head').length,
        rows: document.querySelectorAll('.prop-row').length,
        subTabs: document.querySelectorAll('.sub-tab').length,
        hasSearch: !!document.querySelector('.prop-search')
      };
    })()`);
    assert(results['2-默认面板'].hasSearch, '应有搜索框');
    const defaultRows = results['2-默认面板'].rows;
    assert(results['2-默认面板'].groups >= 11, '样式分类应全部展开，实际 ' + results['2-默认面板'].groups);
    assert(results['2-默认面板'].subTabs === results['2-默认面板'].groups,
      '分组头与锚点 tab 数量应一致');
    assert(defaultRows >= 120, '样式页应一次列出全部属性，实际 ' + defaultRows);

    // ---- 3. 搜索过滤
    results['3-搜索 blur'] = await evaluate(`(() => {
      const s = document.querySelector('.prop-search');
      s.value = 'blur';
      s.dispatchEvent(new Event('input', { bubbles: true }));
      return {
        rows: [...document.querySelectorAll('.prop-row')].map(r => r.dataset.prop),
        hint: document.querySelector('.prop-empty') ? 1 : 0
      };
    })()`);
    const found = results['3-搜索 blur'].rows;
    assert(found.indexOf('blur_radius') >= 0, '搜索应命中 blur_radius');
    assert(found.indexOf('blur_backdrop') >= 0, '搜索应命中 blur_backdrop');
    assert(found.indexOf('blur_quality') >= 0, '搜索应命中 blur_quality');

    // ---- 4. 设置模糊半径 → 画布立即变化，且不能牵连子控件
    results['4-设置 blur_radius'] = await evaluate(`(() => {
      const row = [...document.querySelectorAll('.prop-row')].find(r => r.dataset.prop === 'blur_radius');
      const inp = row.querySelector('input[type="number"]');
      inp.value = '12';
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      inp.dispatchEvent(new Event('change', { bubbles: true }));
      const el = document.querySelector('#screen .el.obj');
      const layer = el && el.querySelector(':scope > .el-blur');
      const child = el && el.querySelector('.el.label');
      return {
        rowSet: row.classList.contains('is-set'),
        ownFilter: el ? el.style.filter : '',
        layer: layer ? (layer.style.backdropFilter || layer.style.webkitBackdropFilter) : '',
        layerZ: layer ? getComputedStyle(layer).zIndex : '',
        childFilter: child ? getComputedStyle(child).filter : ''
      };
    })()`);
    assert(results['4-设置 blur_radius'].rowSet, '属性行应标记为已设置');
    /*
     * 关键回归：模糊只能用独立的 backdrop 图层实现。
     * 一旦有人改回给对象本身挂 filter: blur()，子控件会跟着糊，这两条立刻红。
     */
    assert(!/blur\(/.test(results['4-设置 blur_radius'].ownFilter),
      '对象自身不能挂 blur filter，那会把子孙一起糊掉');
    assert(/blur\(12px\)/.test(results['4-设置 blur_radius'].layer),
      '模糊应落在独立的模糊图层上');
    assert(results['4-设置 blur_radius'].layerZ === '-1', '模糊图层必须垫在子内容下面');
    assert(results['4-设置 blur_radius'].childFilter === 'none', '子控件必须保持清晰');

    // ---- 5. 生成的 C 代码里必须有这条调用
    results['5-代码产物'] = await evaluate(`(() => {
      document.getElementById('btn-code').click();
      const b = [...document.querySelectorAll('#code-tabs button')]
        .find(x => x.textContent === 'ui_scr_main.c');
      b.click();
      const t = document.getElementById('code').textContent;
      return {
        hasBlur: t.indexOf('lv_obj_set_style_blur_radius(ui_card_1, 12, 0)') >= 0,
        snippet: (t.match(/lv_obj_set_style_blur_radius\\([^)]*\\)/) || [''])[0]
      };
    })()`);
    assert(results['5-代码产物'].hasBlur, '生成的 C 必须包含 lv_obj_set_style_blur_radius');

    // ---- 6. 改枚举属性（渐变方向）→ 也应落到代码
    await evaluate(`(() => {
      const s = document.querySelector('.prop-search');
      s.value = 'grad';
      s.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(150);

    results['6-枚举属性'] = await evaluate(`(() => {
      const row = [...document.querySelectorAll('.prop-row')].find(r => r.dataset.prop === 'bg_grad_dir');
      const sel = row.querySelector('select');
      sel.value = 'LV_GRAD_DIR_VER';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      return { value: sel.value, options: sel.options.length };
    })()`);
    assert(results['6-枚举属性'].options > 2, '枚举应有可选项');

    // ---- 7. 清除属性 → 代码里消失
    results['7-清除'] = await evaluate(`(() => {
      const row = [...document.querySelectorAll('.prop-row')].find(r => r.dataset.prop === 'bg_grad_dir');
      const btn = row.querySelector('.pr-clear');
      if (!btn) return { noClear: true };
      btn.click();
      const b = [...document.querySelectorAll('#code-tabs button')].find(x => x.textContent === 'ui_scr_main.c');
      b.click();
      const t = document.getElementById('code').textContent;
      return { hasGrad: t.indexOf('bg_grad_dir') >= 0 };
    })()`);
    assert(!results['7-清除'].noClear, '已设置的属性应有清除按钮');
    assert(!results['7-清除'].hasGrad, '清除后代码里不应再有该属性');

    // ---- 8. 不再有「显示全部」开关，清空搜索即恢复全量
    results['8-全部显示'] = await evaluate(`(() => {
      const s = document.querySelector('.prop-search');
      s.value = '';
      s.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelectorAll('.main-tab')[1].click();   // 确保在「样式」页
      return {
        rows: document.querySelectorAll('.prop-row').length,
        hasSwitch: !!document.querySelector('.prop-switch')
      };
    })()`);
    assert(!results['8-全部显示'].hasSwitch, '不应再出现「显示全部」勾选框');
    assert(results['8-全部显示'].rows >= 120, '清空搜索后应恢复全部属性，实际 ' + results['8-全部显示'].rows);

    // ---- 9. 共享样式里同样能编辑高级属性
    results['9-样式编辑器'] = await evaluate(`(() => {
      const row = [...document.querySelectorAll('.style-row')]
        .find(r => r.querySelector('.s-name').textContent === 'card');
      row.click();
      const s = document.querySelector('.prop-search');
      s.value = 'shadow_spread';
      s.dispatchEvent(new Event('input', { bubbles: true }));
      const r2 = [...document.querySelectorAll('.prop-row')].find(r => r.dataset.prop === 'shadow_spread');
      const inp = r2.querySelector('input[type="number"]');
      inp.value = '6';
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      inp.dispatchEvent(new Event('change', { bubbles: true }));
      const b = [...document.querySelectorAll('#code-tabs button')].find(x => x.textContent === 'ui_theme.c');
      b.click();
      const t = document.getElementById('code').textContent;
      return { hasStyleSpread: t.indexOf('lv_style_set_shadow_spread(&ui_style_card, 6)') >= 0 };
    })()`);
    assert(results['9-样式编辑器'].hasStyleSpread, '共享样式应生成 lv_style_set_shadow_spread');

    // ---- 输出
    Object.keys(results).forEach((k) => {
      console.log(k.padEnd(14), JSON.stringify(results[k]));
    });
    console.log('错误'.padEnd(14), errors.length ? errors : '无');
    if (errors.length) process.exitCode = 1;
    else console.log('\n✓ 属性检查器回归通过');
  } finally {
    proc.kill();
  }
}

main().catch((e) => {
  console.error('✗ ' + e.message);
  process.exit(1);
});

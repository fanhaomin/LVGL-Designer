/**
 * tools/drag-test.js —— 图层拖拽排序回归
 *
 * 拖拽是纯 DOM 交互，逻辑都挂在 dragstart/dragover/drop 上。
 * CDP 的 Input 域模拟不了原生拖放（要真的按住移动鼠标），
 * 所以这里直接构造 DragEvent 派发给行元素 —— 走的是同一条代码路径。
 *
 * 用法：node tools/drag-test.js
 */
const { spawn } = require('child_process');
const path = require('path');
const os = require('os');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const ROOT = path.join(__dirname, '..');
const PORT = 9335;
const URL = 'file:///' + ROOT.replace(/\\/g, '/') + '/index.html';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

async function main() {
  const proc = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--disable-extensions',
    '--force-device-scale-factor=1', '--window-size=1440,900',
    '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + path.join(os.tmpdir(), 'lvgl-edge-drag'),
    'about:blank'
  ], { stdio: 'ignore' });

  try {
    let page = null;
    for (let i = 0; i < 40; i++) {
      try {
        const list = await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json();
        page = list.find((t) => t.type === 'page');
        if (page) break;
      } catch (e) { /* 还没起来 */ }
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
    await send('Network.enable').catch(() => {});
    await send('Network.setCacheDisabled', { cacheDisabled: true }).catch(() => {});
    await send('Page.navigate', { url: URL });

    let ready = false;
    for (let i = 0; i < 40; i++) {
      const n = await evaluate(`document.querySelectorAll('.tree-row').length`).catch(() => 0);
      if (n > 0) { ready = true; break; }
      await sleep(250);
    }
    if (!ready) throw new Error('页面未加载完成');
    await sleep(200);

    /* 注入两个工具函数：读图层名字序列、按"行 + 落点"造一次拖放 */
    await evaluate(`
      window.__names = () => [...document.querySelectorAll('#tree .tree-row .t-name')]
        .map(x => x.textContent);

      window.__row = (name) => [...document.querySelectorAll('#tree .tree-row')]
        .find(r => r.querySelector('.t-name').textContent === name);

      /*
       * where: 'before' | 'after' | 'into'
       * 造一整套 dragstart → dragover → drop → dragend，
       * 用真实的 DragEvent 派发，命中同一批监听器。
       */
      window.__drag = (from, to, where) => {
        const src = window.__row(from);
        const dst = window.__row(to);
        if (!src || !dst) return { err: '找不到行 ' + from + ' / ' + to };
        const r = dst.getBoundingClientRect();
        const y = where === 'before' ? r.top + 2
                : where === 'after'  ? r.bottom - 2
                : r.top + r.height / 2;
        const dt = new DataTransfer();
        const fire = (el, type) => el.dispatchEvent(new DragEvent(type, {
          bubbles: true, cancelable: true, dataTransfer: dt,
          clientX: r.left + r.width / 2, clientY: y
        }));

        fire(src, 'dragstart');
        fire(dst, 'dragover');
        const cls = dst.className;           // 落点提示是否真的挂上去了
        fire(dst, 'drop');
        fire(src, 'dragend');
        return { cls: cls, names: window.__names() };
      };
    `);

    const results = {};
    const names = () => evaluate('window.__names()');

    // ---- 1. 上下移按钮走的行方向必须和视觉一致
    await evaluate(`window.__row('switch_1').click()`);
    const before = await names();
    const i0 = before.indexOf('switch_1');
    await evaluate(`document.getElementById('btn-layer-up').click()`);
    const afterUp = await names();
    results['1-上移按钮'] = { from: i0, to: afterUp.indexOf('switch_1') };
    assert(afterUp.indexOf('switch_1') === i0 - 1,
      '「上移」应该让行往上走一行，实际 ' + i0 + ' → ' + afterUp.indexOf('switch_1'));

    await evaluate(`document.getElementById('btn-layer-down').click()`);
    const afterDown = await names();
    results['1b-下移按钮'] = { to: afterDown.indexOf('switch_1') };
    assert(afterDown.indexOf('switch_1') === i0, '「下移」应该回到原位');

    // ---- 2. 拖到某行前面：同父级重排
    results['2-拖到最前'] = await evaluate(`window.__drag('checkbox_1', 'card_1', 'before')`);
    assert(results['2-拖到最前'].names[1] === 'checkbox_1',
      'checkbox_1 应该排到第一个，实际 ' + JSON.stringify(results['2-拖到最前'].names));
    assert(/drop-before/.test(results['2-拖到最前'].cls), '拖过目标行上半部应显示插入线');
    assert((await evaluate(`document.querySelectorAll('#tree .tree-row.drop-before').length`)) === 0,
      '松手后落点提示必须清掉');

    // ---- 3. 拖进容器：改父级 + 坐标夹回容器内
    results['3-拖进卡片'] = await evaluate(`window.__drag('button_1', 'card_1', 'into')`);
    assert(/drop-into/.test(results['3-拖进卡片'].cls), '拖到容器中部应显示"放进去"提示');

    await evaluate(`document.getElementById('btn-code').click()`);
    await sleep(400);
    const code = await evaluate(`document.querySelector('#code').textContent`);
    results['3b-代码'] = {
      parent: /ui_button_1 = lv_button_create\(ui_card_1\)/.test(code),
      clamped: /lv_obj_set_pos\(ui_button_1, 24, 84\)/.test(code)
    };
    assert(results['3b-代码'].parent, '按钮应改为在 ui_card_1 下创建');
    /*
     * button_1 原本在 (24,172)，卡片只有 208×128，按钮 132×44。
     * 换父级后 y 必须夹到 128-44=84，否则控件落在卡片外面看不见。
     */
    assert(results['3b-代码'].clamped, '换父级后坐标应夹回容器内（y=84）');
    await evaluate(`document.getElementById('btn-code').click()`);
    await sleep(200);

    // ---- 4. 非法落点：拖到自己的子孙上必须被拒绝
    const guardBefore = await names();
    results['4-拒绝成环'] = await evaluate(`window.__drag('card_1', 'label_1', 'into')`);
    const guardAfter = await names();
    assert(JSON.stringify(guardBefore) === JSON.stringify(guardAfter),
      '把容器拖进自己的子节点必须什么都不改，实际变了：' + JSON.stringify(guardAfter));
    assert(!/drop-into/.test(results['4-拒绝成环'].cls), '非法落点不应显示提示');

    // ---- 5. 撤销要能回退
    await evaluate(`document.getElementById('btn-undo').click()`);
    const undone = await names();
    results['5-撤销'] = { names: undone };
    assert(undone[1] === 'checkbox_1', '撤销后应回到上一步：' + JSON.stringify(undone));

    results['6-控制台'] = { errors: errors.slice(0, 3) };
    assert(errors.length === 0, '有控制台错误：' + errors.join(' | '));

    console.log('图层拖拽回归');
    Object.keys(results).forEach((k) => {
      const v = results[k];
      const brief = JSON.stringify(v);
      console.log('  ✓ ' + k + ' ' + (brief.length > 110 ? brief.slice(0, 110) + '…' : brief));
    });
    console.log('\n全部通过');
  } finally {
    proc.kill();
  }
}

main().catch((e) => {
  console.error('✗ ' + e.message);
  process.exit(1);
});

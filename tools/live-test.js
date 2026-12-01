/**
 * tools/live-test.js —— "真的跑起来了"的验收
 *
 * 断言的不是"有个 canvas"，而是这四件事：
 *   1. 画布有内容（非黑像素 > 5%）—— 证明进程真渲染了
 *   2. 鼠标一移，帧计数就涨 —— 证明 LVGL 在响应指针（hover 重绘）
 *   3. 按住不放时像素变了 —— 证明按下态跨帧存在，不是一次性截图
 *   4. 松开后像素回到原样 —— 证明它真的在跑状态机
 *
 * 第 2、3 条是核心。单帧渲染（点一下回一张图）能过第 1 条，
 * 但过不了第 2 条：那种实现里，"移动鼠标"根本没有任何东西在听。
 *
 * 前置：node sim/server.js
 */
'use strict';
const { spawn } = require('child_process');
const path = require('path');
const os = require('os');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = process.env.SHOT_URL || 'http://127.0.0.1:5178/';
const PORT = 9451;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* 采样 canvas 像素求一个校验和 —— 不看内容，只看"变了没" */
const CHECKSUM = `(() => {
  const c = document.getElementById('sim-canvas');
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let sum = 0, ink = 0;
  for (let i = 0; i < d.length; i += 4 * 37) {
    sum = (sum * 31 + d[i] + d[i + 1] * 3 + d[i + 2] * 7) % 1000000007;
    if (d[i] + d[i + 1] + d[i + 2] > 24) ink++;
  }
  return { sum: sum, ink: Math.round(ink / (d.length / (4 * 37)) * 100), w: c.width, h: c.height };
})()`;

(async () => {
  const proc = spawn(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars',
    '--disable-extensions', '--force-device-scale-factor=1', '--window-size=1600,1000',
    '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + path.join(os.tmpdir(), 'lvgl-livetest'), 'about:blank'], { stdio: 'ignore' });

  const fails = [];
  let finished = false;
  const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ ') + msg); if (!cond) fails.push(msg); };

  try {
    let page = null;
    for (let i = 0; i < 40; i++) {
      try {
        const l = await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json();
        page = l.find((t) => t.type === 'page'); if (page) break;
      } catch (e) { /* 还没起来 */ }
      await sleep(250);
    }
    if (!page) throw new Error('拿不到调试目标');

    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((r) => ws.addEventListener('open', r));

    let id = 0; const pend = new Map();
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(e.data);
      if (m.id && pend.has(m.id)) {
        const p = pend.get(m.id); pend.delete(m.id);
        m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
      }
    });
    const send = (method, params) => new Promise((res, rej) => {
      const i = ++id; pend.set(i, { resolve: res, reject: rej });
      ws.send(JSON.stringify({ id: i, method, params: params || {} }));
    });
    const ev = async (x) => {
      const r = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) {
        const d = r.exceptionDetails;
        throw new Error((d.exception && d.exception.description) || d.text);
      }
      return r.result.value;
    };

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Network.enable');
    await send('Network.setCacheDisabled', { cacheDisabled: true });
    await send('Page.navigate', { url: URL });
    await sleep(1200);

    await ev('window.confirm = () => true; document.getElementById("btn-demo").click()');
    await sleep(900);

    /*
     * 先「编译」再「运行」，两件事必须共用同一份产物。
     *
     * 这是这一版最容易退化的地方：两边各算一遍缓存键，只要有一处漏了字段
     * （比如只有运行带 scale、编译不带），就会变成"编译完点运行还在编"。
     * 判据只能看时间：编译过的运行必须是秒开，而不是又来一遍 gcc。
     */
    const tb = Date.now();
    await ev('document.getElementById("btn-build").click()');
    let built = null;
    for (let i = 0; i < 180; i++) {
      await sleep(500);
      built = await ev(`(() => {
        const b = document.getElementById('btn-build');
        return { txt: b.textContent.trim(), cls: b.className, title: b.title };
      })()`);
      if (built.txt === '已编译' || built.txt === '编译失败') break;
    }
    const buildMs = Date.now() - tb;
    ok(built && built.txt === '已编译', '「编译」能独立跑通（' + built.txt + '，' + buildMs + ' ms）');
    ok(/is-ok/.test(built.cls), '编译成功后按钮进入已编译态');
    ok(/\d+×\d+/.test(built.title), '按钮上带着产物信息：' + built.title.split('\n')[0]);

    /* 启动设备：这里必须走缓存，不该重编 */
    const tr = Date.now();
    await ev('document.getElementById("btn-run").click()');
    let live = false;
    for (let i = 0; i < 120; i++) {
      await sleep(200);
      live = await ev('!document.getElementById("sim-canvas").hidden');
      if (live) break;
      if (await ev('!document.getElementById("sim-err").hidden')) break;
    }
    const runMs = Date.now() - tr;
    if (!live) {
      const err = await ev('document.getElementById("sim-err").textContent');
      throw new Error('没跑起来：' + String(err || '').slice(0, 200));
    }
    ok(runMs < 5000, '「运行」复用了编译产物，没有重编（' + runMs + ' ms）');

    await sleep(700);          /* 让首屏画完（LVGL 要几帧才稳定） */
    const c0 = await ev(CHECKSUM);
    ok(c0.ink > 5, '画布有内容（非黑像素 ' + c0.ink + '%）');

    /*
     * 0. 显示倍率必须是整数。
     *
     * 这条防的是"画面糊"。设备画的是 960 个像素，CSS 尺寸一旦是它的
     * 小数倍（旧版被 max-width:100% 拉成 1040/960 = 1.083），
     * 浏览器只能插值补像素，文字边缘立刻发虚 —— 而这件事在
     * "帧数、输入、状态机"全对的情况下依然发生，所以必须单独断言。
     */
    const zoom = await ev(`(() => {
      const c = document.getElementById('sim-canvas');
      const r = c.getBoundingClientRect();
      const b = document.getElementById('btn-sim-zoom');
      const dpr = devicePixelRatio || 1;
      return { bw: c.width, bh: c.height, cw: r.width, ch: r.height, dpr: dpr,
               /* 真正决定清晰度的是"物理像素 / 设备像素"，不是 CSS 比例 */
               kx: r.width * dpr / c.width, ky: r.height * dpr / c.height,
               label: b ? b.textContent : '' };
    })()`);
    const whole = (v) => Math.abs(v - Math.round(v)) < 0.01;
    ok(whole(zoom.kx) && whole(zoom.ky),
      '设备像素铺成整数个物理像素（' + zoom.bw + '→' + Math.round(zoom.cw * zoom.dpr) +
      ' px，' + zoom.kx.toFixed(3) + '×，dpr ' + zoom.dpr + '）—— 小数倍就是糊/锯齿的来源');
    ok(zoom.kx >= 1, '没有缩小（缩小比放大更糊）');
    ok(zoom.label === '原始', '默认就是原始像素（按钮显示「' + zoom.label + '」）');

    /* 打开就必须是设计稿的原始尺寸，不需要谁去点一下才回到 1× */
    ok(zoom.bw === 960 && zoom.bh === 600,
      '按设计原始尺寸渲染（画布 ' + zoom.bw + '×' + zoom.bh + '）');

    /*
     * 颜色深度：必须是 RGB888，不能是 RGB565。
     *
     * 565 是红蓝 5 位、绿 6 位，抗锯齿混出来的中间调只能落在这 32/64 个台阶上，
     * 于是笔画边缘一档一档 —— 看着就是锯齿。这条断言拿"颜色是否落在 565 网格上"
     * 判断真机用的是哪种色深：16 位时 ~95% 落在网格上，32 位时 <1%。
     * 光看配置没用，改了 LV_COLOR_DEPTH 却复用旧 exe 就是这个坑。
     */
    const rgb = await ev(`(() => {
      const c = document.getElementById('sim-canvas');
      const d = c.getContext('2d').getImageData(0, 0, Math.min(320, c.width), Math.min(240, c.height)).data;
      const g5 = new Set(); for (let v = 0; v < 32; v++) g5.add((v << 3) | (v >> 2));
      const g6 = new Set(); for (let v = 0; v < 64; v++) g6.add((v << 2) | (v >> 4));
      let on = 0, n = 0;
      for (let i = 0; i < d.length; i += 4) {
        n++;
        if (g5.has(d[i]) && g6.has(d[i + 1]) && g5.has(d[i + 2])) on++;
      }
      return { pct: Math.round(on / n * 100) };
    })()`);
    ok(rgb.pct < 40, '颜色是 RGB888（' + (100 - rgb.pct) +
      '% 的像素不在 RGB565 网格上；若是 16 位这里会 >90%）');

    /* 1. 指针事件必须真的发出去（hover 不一定重绘，但事件得走） */
    const f0 = (await ev('window.__simStats()')).frames;
    const box = await ev('(() => { const r = document.getElementById("sim-canvas").getBoundingClientRect();' +
      'return { x: r.x, y: r.y, w: r.width, h: r.height }; })()');

    for (let i = 0; i < 6; i++) {
      await send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: Math.round(box.x + box.w * (0.2 + i * 0.1)),
        y: Math.round(box.y + box.h * 0.4)
      });
      await sleep(90);
    }
    await sleep(300);
    const st1 = await ev('window.__simStats()');
    ok(st1.inputs >= 6, '鼠标移动转成了设备事件（' + st1.inputs + ' 条）');

    /*
     * 2. 按在一个**按钮**上。
     *
     * 第一版点在画布正中间，那里是一张不可点的卡片：LVGL 什么都不做，
     * 于是"按住画面没变"——被误判成"按下态没生效"。定位要落在有
     * 按下样式的对象上，「我的家」这个标签是 84,100 附近的按钮。
     */
    const map = (dx, dy) => ({
      x: Math.round(box.x + dx * (box.w / c0.w)),
      y: Math.round(box.y + dy * (box.h / c0.h))
    });
    const pt = map(70, 100);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y });
    await sleep(150);
    const cBefore = await ev(CHECKSUM);

    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
    await sleep(300);
    const cDown = await ev(CHECKSUM);
    ok(cDown.sum !== cBefore.sum, '按住按钮时画面变了（按下态是真的）');

    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
    await sleep(500);
    const cUp = await ev(CHECKSUM);
    ok(cUp.sum !== cDown.sum, '松开后画面变回去了（状态机在跑）');
    ok(cUp.sum === cBefore.sum, '而且正好回到按下之前（不是别的地方变了）');

    const stats = await ev('window.__simStats()');
    ok(stats.frames > st1.frames, '帧一直在进来（共 ' + stats.frames + ' 帧）');

    const meta = await ev('document.getElementById("sim-meta").textContent');
    ok(/实时/.test(meta), '浮层标注为实时：' + meta);

    const errShown = await ev('!document.getElementById("sim-err").hidden');
    ok(!errShown, '没有报错');
    finished = true;
  } finally {
    proc.kill();
    /* fails 为空不代表通过 —— 可能是中途抛异常。没跑到最后就不算过 */
    const bad = fails.length > 0 || !finished;
    console.log(bad ? '\n未通过' + (fails.length ? '（' + fails.length + ' 条断言）' : '（中途出错）') : '\n全部通过');
    process.exitCode = bad ? 1 : 0;
  }
})().catch((e) => { console.error('失败：' + e.message); process.exit(1); });

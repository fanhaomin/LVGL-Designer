/**
 * tools/zoom-test.js —— 画布缩放回归
 *
 * 缩放最容易出的不是"按钮不灵"，而是"放大后拖拽不准"：
 * 指针位移是屏幕像素，节点坐标是画布像素，两者之间差一个缩放比。
 * 所以这里除了按钮，还要真的拖一次、量一下 x 走了多少。
 */
const { spawn } = require('child_process');
const path = require('path');
const os = require('os');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const ROOT = path.join(__dirname, '..');
const PORT = 9338;
const URL = 'file:///' + ROOT.replace(/\\/g, '/') + '/index.html';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function assert(cond, msg) { if (!cond) throw new Error(msg); }

async function main() {
  const proc = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--disable-extensions',
    '--force-device-scale-factor=1', '--window-size=1440,900',
    '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + path.join(os.tmpdir(), 'lvgl-edge-zoom'),
    'about:blank'
  ], { stdio: 'ignore' });

  try {
    let page = null;
    for (let i = 0; i < 40; i++) {
      try {
        const list = await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json();
        page = list.find((t) => t.type === 'page');
        if (page) break;
      } catch (e) { /* 等 */ }
      await sleep(250);
    }
    if (!page) throw new Error('无法连接调试端口');

    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0;
    const pending = new Map();
    const errors = [];
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.id && pending.has(m.id)) {
        const { resolve, reject } = pending.get(m.id);
        pending.delete(m.id);
        if (m.error) reject(new Error(JSON.stringify(m.error)));
        else resolve(m.result);
      }
      if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push(m.params.entry.text);
      if (m.method === 'Runtime.exceptionThrown') {
        const d = m.params.exceptionDetails;
        errors.push(d.text + ' ' + (d.exception?.description || ''));
      }
    };
    const send = (method, params) => new Promise((resolve, reject) => {
      const i = ++id;
      pending.set(i, { resolve, reject });
      ws.send(JSON.stringify({ id: i, method, params: params || {} }));
    });
    const evaluate = async (expr) => {
      const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    };

    await send('Log.enable');
    await send('Runtime.enable');
    await send('Page.enable');
    await send('Network.enable').catch(() => {});
    await send('Network.setCacheDisabled', { cacheDisabled: true }).catch(() => {});
    await send('Page.navigate', { url: URL });
    for (let i = 0; i < 40; i++) {
      if (await evaluate(`document.querySelectorAll('.tree-row').length`).catch(() => 0)) break;
      await sleep(250);
    }
    await sleep(200);

    const results = {};
    const zoomOf = () => evaluate(`document.getElementById('btn-zoom-reset').textContent`);
    const screenBox = () => evaluate(`(()=>{const r=document.getElementById('screen').getBoundingClientRect();
      return {w:Math.round(r.width), h:Math.round(r.height)};})()`);

    // ---- 1. 初始 100%，且设备屏幕等于设计尺寸
    results['1-初始'] = { zoom: await zoomOf(), box: await screenBox() };
    assert(results['1-初始'].zoom === '100%', '初始应为 100%');
    assert(results['1-初始'].box.w === 480 && results['1-初始'].box.h === 320,
      '100% 时屏幕应正好 480×320，实际 ' + JSON.stringify(results['1-初始'].box));

    // ---- 2. 放大一级：屏幕真的变大
    await evaluate(`document.getElementById('btn-zoom-in').click()`);
    await sleep(120);
    results['2-放大'] = { zoom: await zoomOf(), box: await screenBox() };
    assert(results['2-放大'].zoom === '125%', '放大一级应到 125%');
    assert(results['2-放大'].box.w === 600, '125% 时屏幕应为 600px 宽，实际 ' + results['2-放大'].box.w);

    // ---- 3. 缩放不改变设计尺寸
    results['3-不影响数据'] = await evaluate(`(()=>{
      const v=document.getElementById('device-meta').textContent;
      return v;
    })()`);
    assert(results['3-不影响数据'] === '480 × 320', '缩放不该改设计尺寸标注：' + results['3-不影响数据']);

    // ---- 4. 回到 100%
    await evaluate(`document.getElementById('btn-zoom-reset').click()`);
    await sleep(100);
    results['4-复位'] = { zoom: await zoomOf(), box: await screenBox() };
    assert(results['4-复位'].zoom === '100%', '复位应回到 100%');
    assert(results['4-复位'].box.w === 480, '复位后屏幕应回到 480 宽');

    // ---- 5. 适应窗口
    await evaluate(`document.getElementById('btn-zoom-fit').click()`);
    await sleep(120);
    results['5-适应窗口'] = await evaluate(`(()=>{
      const s=document.getElementById('stage').getBoundingClientRect();
      const d=document.getElementById('device').getBoundingClientRect();
      return {zoom:document.getElementById('btn-zoom-reset').textContent,
              fits: d.width <= s.width && d.height <= s.height,
              devW: Math.round(d.width)};
    })()`);
    assert(results['5-适应窗口'].fits, '「适应窗口」后设备不能溢出舞台');

    // ---- 6. 放大 200% 后拖拽，位移必须按画布像素折算
    await evaluate(`document.getElementById('btn-zoom-reset').click()`);
    await sleep(80);
    await evaluate(`(()=>{
      // 连点两下放大：100 → 125 → 150；这里直接指定 200 更直观
      const z=document.getElementById('btn-zoom-in');
      z.click(); z.click(); z.click(); z.click();
    })()`);
    await sleep(150);
    const z200 = await zoomOf();

    const dragged = await evaluate(`(()=>{
      const el=document.querySelector('#screen .el.button');
      if(!el) return {err:'没有按钮'};
      const r=el.getBoundingClientRect();
      const x0=Number(document.querySelector('[data-field="x"]').value);
      const cx=r.left+4, cy=r.top+4;
      const fire=(t,cx,cy)=>document.dispatchEvent(new PointerEvent(t,{
        bubbles:true, cancelable:true, clientX:cx, clientY:cy, pointerId:1, isPrimary:true
      }));
      el.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true,
        clientX:cx,clientY:cy,pointerId:1,isPrimary:true}));
      fire('pointermove', cx+40, cy);
      fire('pointerup', cx+40, cy);
      const x1=Number(document.querySelector('[data-field="x"]').value);
      return {x0:x0,x1:x1,dx:x1-x0};
    })()`);
    results['6-放大后拖拽'] = Object.assign({ zoom: z200 }, dragged);
    /*
     * 指针走了 40 屏幕像素，画布坐标只该走 40/缩放比。
     * 这条断言就是用来抓"忘了除缩放比"的：漏了的话 300% 下会走 40 而不是 13。
     */
    const kz = Number(String(z200).replace('%', '')) / 100;
    const expect = Math.round(40 / kz);
    assert(dragged.dx === expect,
      String(z200) + ' 下拖 40 屏幕px，x 应增加 ' + expect + '，实际 ' + dragged.dx);

    // ---- 7. 键盘快捷键
    await evaluate(`document.getElementById('btn-zoom-reset').click()`);
    await sleep(80);
    await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'+',ctrlKey:true,bubbles:true}))`);
    await sleep(100);
    results['7-快捷键'] = await zoomOf();
    assert(results['7-快捷键'] === '125%', 'Ctrl + 应该放大一级，实际 ' + results['7-快捷键']);

    // ---- 8. 滚轮缩放
    /*
     * 断言三件事，缺一条都说明滚轮缩放是"看着能动、实际不对"：
     * 方向对不对、一格是不是只走一档、指针底下的内容有没有跑。
     */
    const wheel = (dy, opts) => evaluate(`(()=>{
      const s=document.getElementById('stage');
      const r=s.getBoundingClientRect();
      const o=${JSON.stringify(opts || {})};
      s.dispatchEvent(new WheelEvent('wheel',{
        deltaY:${dy}, deltaMode:0, bubbles:true, cancelable:true,
        clientX: o.x != null ? o.x : r.left + r.width*0.5,
        clientY: o.y != null ? o.y : r.top + r.height*0.5,
        shiftKey: !!o.shift
      }));
    })()`);

    await evaluate(`document.getElementById('btn-zoom-reset').click()`);
    await sleep(80);
    await wheel(-100);                              // 鼠标一格
    await sleep(80);
    results['8-滚轮向上'] = await zoomOf();
    assert(results['8-滚轮向上'] === '125%',
      '滚轮向上应放大一档到 125%，实际 ' + results['8-滚轮向上']);

    await evaluate(`document.getElementById('btn-zoom-reset').click()`);
    await sleep(80);
    await wheel(120);                               // 一格 120，不能连跳两档
    await sleep(80);
    results['9-滚轮一格一档'] = await zoomOf();
    assert(results['9-滚轮一格一档'] === '75%',
      '滚一格（deltaY=120）只该退一档到 75%，实际 ' + results['9-滚轮一格一档']);

    // 触控板：连续小 delta 攒够阈值才动，攒不够不动
    await evaluate(`document.getElementById('btn-zoom-reset').click()`);
    await sleep(80);
    await wheel(-18); await wheel(-18);
    await sleep(60);
    const beforeAcc = await zoomOf();
    await sleep(220);                               // 让余量复位
    await wheel(-18); await wheel(-18); await wheel(-18);
    await sleep(80);
    results['10-触控板累积'] = { partial: beforeAcc, enough: await zoomOf() };
    assert(beforeAcc === '100%', '两次 18 不够阈值，不该缩放，实际 ' + beforeAcc);
    assert(results['10-触控板累积'].enough === '125%', '三次 18 攒够阈值应放大一档');

    // 锚点：指针底下的那块画布内容不该跑
    await evaluate(`document.getElementById('btn-zoom-reset').click()`);
    await sleep(80);
    await evaluate(`(()=>{const z=document.getElementById('btn-zoom-in');
      z.click();z.click();z.click();z.click();})()`);   // 100 → 300，内容溢出舞台
    await sleep(200);
    const anchored = await evaluate(`(()=>{
      const s=document.getElementById('stage');
      const d=document.getElementById('device');
      const r=s.getBoundingClientRect();
      const px=r.left+r.width*0.5, py=r.top+r.height*0.5;
      const k=Number(document.getElementById('btn-zoom-reset').textContent.replace('%',''))/100;
      /* 指针在画布坐标系里的位置：缩放前后算出来应该一样 */
      const u=()=>{const b=d.getBoundingClientRect();return {u:(px-b.left)/k,v:(py-b.top)/k};};
      const before=u();
      s.dispatchEvent(new WheelEvent('wheel',{deltaY:120,deltaMode:0,bubbles:true,
        cancelable:true,clientX:px,clientY:py}));
      return before;
    })()`);
    await sleep(160);
    results['11-滚轮锚点'] = await evaluate(`(()=>{
      const s=document.getElementById('stage');
      const d=document.getElementById('device');
      const r=s.getBoundingClientRect();
      const px=r.left+r.width*0.5, py=r.top+r.height*0.5;
      const k=Number(document.getElementById('btn-zoom-reset').textContent.replace('%',''))/100;
      const b=d.getBoundingClientRect();
      return {zoom:document.getElementById('btn-zoom-reset').textContent,
              u:(px-b.left)/k, v:(py-b.top)/k,
              scrollLeft:Math.round(s.scrollLeft)};
    })()`);
    results['11-滚轮锚点'].before = anchored;
    const an = results['11-滚轮锚点'];
    assert(an.zoom === '200%', '300% 滚一格应退到 200%，实际 ' + an.zoom);
    /*
     * 误差 2px 以内才算"锚住了"。漏掉 scrollLeft 补偿的话，
     * 放大后指针下的内容会整体平移出几十像素，这里立刻红。
     */
    assert(Math.abs(an.u - anchored.u) <= 2 && Math.abs(an.v - anchored.v) <= 2,
      '滚轮缩放后指针下的内容跑偏了：' + JSON.stringify(anchored) + ' → ' +
      JSON.stringify({ u: an.u, v: an.v }));

    // Shift + 滚轮 = 平移，不缩放
    const shiftRes = await evaluate(`(()=>{
      const s=document.getElementById('stage');
      const z=()=>document.getElementById('btn-zoom-reset').textContent;
      const r=s.getBoundingClientRect();
      const before={z:z(), top:s.scrollTop};
      s.dispatchEvent(new WheelEvent('wheel',{deltaY:120,deltaMode:0,bubbles:true,
        cancelable:true,shiftKey:true,clientX:r.left+r.width/2,clientY:r.top+r.height/2}));
      return {before:before, after:{z:z(), top:s.scrollTop}};
    })()`);
    results['12-Shift平移'] = shiftRes;
    assert(shiftRes.after.z === shiftRes.before.z, 'Shift + 滚轮不该改变缩放');
    assert(shiftRes.after.top > shiftRes.before.top, 'Shift + 滚轮应该纵向平移');

    results['13-控制台'] = { errors: errors.slice(0, 3) };
    assert(errors.length === 0, '有控制台错误：' + errors.join(' | '));

    // ---- 14. 放大后整块画布都能滚到（左上角和右下角都不许丢）
    /*
     * 舞台原来用 place-items:center 居中，溢出的内容会被推到左上角视口外，
     * scrollLeft 最小只能到 0，那部分就永远看不见。滚轮一放大就撞上。
     */
    await evaluate(`document.getElementById('btn-zoom-reset').click()`);
    await sleep(80);
    await evaluate(`(()=>{const z=document.getElementById('btn-zoom-in');
      z.click();z.click();z.click();z.click();})()`);
    await sleep(250);
    const reach = await evaluate(`(()=>{
      /* 拉到 300%：内容 1440×960，舞台约 826×752，横竖都真的溢出 */
      const s=document.getElementById('stage');
      const d=document.getElementById('device');
      s.scrollLeft=0; s.scrollTop=0;
      const a=d.getBoundingClientRect(), sr=s.getBoundingClientRect();
      const topLeftVisible = a.left >= sr.left - 1 && a.top >= sr.top - 1;
      s.scrollLeft=s.scrollWidth; s.scrollTop=s.scrollHeight;
      const b=d.getBoundingClientRect();
      const bottomRightVisible = b.right <= sr.right + 1 && b.bottom <= sr.bottom + 1;
      return {zoom:document.getElementById('btn-zoom-reset').textContent,
              topLeftVisible:topLeftVisible, bottomRightVisible:bottomRightVisible,
              scrollMax:[s.scrollWidth-s.clientWidth, s.scrollHeight-s.clientHeight]};
    })()`);
    results['14-整块可滚到'] = reach;
    assert(reach.topLeftVisible, '放大后滚到左上角极限时，画布左/上边缘应可见');
    assert(reach.bottomRightVisible, '滚到右下角极限时，画布右/下边缘应可见');

    // ---- 15. 内容没溢出时也要焦点缩放（这才是最常用的那一档）
    /*
     * 100% 时 480×320 比舞台小，内容一旦被布局钉在正中，scroll 恒为 0，
     * 滚轮就变成"从中心长大"，鼠标在右下角也不管用。这条专门钉死这个。
     */
    await evaluate(`document.getElementById('btn-zoom-reset').click()`);
    await sleep(100);
    const focus = await evaluate(`(()=>{
      const s=document.getElementById('stage');
      const d=document.getElementById('device');
      /* 先把视野摆回正中（等价于 centerStage） */
      s.scrollLeft=Math.round((s.scrollWidth-s.clientWidth)/2);
      s.scrollTop=Math.round((s.scrollHeight-s.clientHeight)/2);
      const b=d.getBoundingClientRect();
      const px=b.left+b.width*0.86, py=b.top+b.height*0.86;   // 靠近画布右下角
      const k=()=>Number(document.getElementById('btn-zoom-reset').textContent.replace('%',''))/100;
      const at=()=>{const r=d.getBoundingClientRect();
        return {u:(px-r.left)/k(), v:(py-r.top)/k(),
                zoom:document.getElementById('btn-zoom-reset').textContent};};
      const before=at();
      s.dispatchEvent(new WheelEvent('wheel',{deltaY:-120,deltaMode:0,bubbles:true,
        cancelable:true,clientX:px,clientY:py}));
      window.__focusBefore = before;
      window.__focusPx = {x:px, y:py};
      return before;
    })()`);
    await sleep(200);
    results['15-不溢出时焦点'] = {
      before: focus,
      after: await evaluate(`(()=>{
        const d=document.getElementById('device');
        const p=window.__focusPx;
        const k=Number(document.getElementById('btn-zoom-reset').textContent.replace('%',''))/100;
        const r=d.getBoundingClientRect();
        return {u:(p.x-r.left)/k, v:(p.y-r.top)/k,
                zoom:document.getElementById('btn-zoom-reset').textContent};
      })()`)
    };
    const f = results['15-不溢出时焦点'];
    assert(f.after.zoom === '125%', '应放大到 125%，实际 ' + f.after.zoom);
    assert(Math.abs(f.after.u - f.before.u) <= 2 && Math.abs(f.after.v - f.before.v) <= 2,
      '内容没溢出时焦点没锁住：' + JSON.stringify(f.before) + ' → ' +
      JSON.stringify({ u: f.after.u, v: f.after.v }));

    console.log('画布缩放回归');
    Object.keys(results).forEach((k) => {
      const s = JSON.stringify(results[k]);
      console.log('  ✓ ' + k + ' ' + (s.length > 100 ? s.slice(0, 100) + '…' : s));
    });
    console.log('\n全部通过');
  } finally {
    proc.kill();
  }
}

main().catch((e) => { console.error('✗ ' + e.message); process.exit(1); });

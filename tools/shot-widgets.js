/**
 * 全控件画布截图：证明 36 个控件都能真正画到画布上。
 *
 * 流程：新建页面 → 按控件库顺序点出控件 → 选中后在属性面板写 x/y（货架式排布，不重叠）
 *      → 裁出设备屏幕区域、2 倍缩放截图，小控件才看得清。
 *
 *   node tools/shot-widgets.js
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path'), os = require('os');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const ROOT = path.resolve(__dirname, '..');
const URL = 'file:///' + ROOT.replace(/\\/g, '/') + '/index.html';
const PORT = 9350;
const PER_PAGE = 12;
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const proc = spawn(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars',
    '--disable-extensions', '--force-device-scale-factor=1',
    '--window-size=1600,1000', '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + path.join(os.tmpdir(), 'lvgl-shots'), 'about:blank'], { stdio: 'ignore' });
  try {
    let page = null;
    for (let i = 0; i < 40; i++) {
      try {
        const l = await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json();
        page = l.find(t => t.type === 'page'); if (page) break;
      } catch (e) {}
      await sleep(250);
    }
    if (!page) throw new Error('拿不到调试目标');

    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0; const pend = new Map();
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    const errors = [];
    ws.onmessage = e => {
      const m = JSON.parse(e.data);
      if (m.id && pend.has(m.id)) {
        const p = pend.get(m.id); pend.delete(m.id);
        m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result);
      }
      if (m.method === 'Runtime.exceptionThrown') {
        const d = m.params.exceptionDetails;
        errors.push('异常 ' + ((d.exception && d.exception.description) || d.text));
      }
    };
    const send = (m, p) => new Promise((res, rej) => {
      const i = ++id; pend.set(i, { resolve: res, reject: rej });
      ws.send(JSON.stringify({ id: i, method: m, params: p || {} }));
    });
    const ev = async x => {
      const r = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error('页面内异常: ' +
        ((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text));
      return r.result.value;
    };

    await send('Runtime.enable');
    await send('Page.enable');
    /* 每次改完 CSS 都要真的看到新样式：file:// 也会走缓存 */
    await send('Network.enable').catch(() => {});
    await send('Network.setCacheDisabled', { cacheDisabled: true }).catch(() => {});
    await send('Page.navigate', { url: URL });
    await sleep(1500);

    /* 控件库顺序 = 真实用户看到的顺序（title 形如 "lv_label  →  lv_label_create()"） */
    const types = await ev(`(()=>{
      const out=[];
      [...document.querySelectorAll('.pal-btn')].forEach(b=>{
        const t=(b.title||'').split('→');
        if(t.length<2) return;
        const type=t[0].trim();
        if(LV.WIDGETS[type]) out.push(type);
      });
      return out;
    })()`);
    console.log('控件库：' + types.length + ' 个 -> ' + types.join(', '));

    const groups = [];
    for (let i = 0; i < types.length; i += PER_PAGE) groups.push(types.slice(i, i + PER_PAGE));

    let shotNo = 0;
    for (const group of groups) {
      shotNo += 1;
      await ev(`document.querySelector('.page-add').click()`);
      await sleep(250);
      await ev(`(()=>{const w=document.getElementById('res-w'),h=document.getElementById('res-h');
        w.value='800';h.value='480';h.dispatchEvent(new Event('change',{bubbles:true}));})()`);
      await sleep(200);

      /* 逐个点出控件：每次先点一下画布空白，把插入目标选回屏幕根，
         否则第一个容器会一直吞掉后面所有控件（这也是真实用户会遇到的情况） */
      for (const t of group) {
        await ev(`(()=>{ const s=document.getElementById('screen');
          s.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true})); })()`);
        const ok = await ev(`(()=>{
          const b=[...document.querySelectorAll('.pal-btn')]
            .find(x=>(x.title||'').split('→')[0].trim()===${JSON.stringify(t)});
          if(!b) return false;
          b.click(); return true;
        })()`);
        if (!ok) console.log('  ! 找不到控件库按钮：' + t);
        await sleep(60);
      }
      await sleep(200);

      /* 货架排布：按控件真实尺寸从左到右铺，超宽换行 */
      const laid = await ev(`(()=>{
        const group=${JSON.stringify(group)};
        const done=[];
        let cx=8, cy=8, rowH=0;
        group.forEach(t=>{
          const short=t.replace('lv_','');
          const row=[...document.querySelectorAll('#tree .tree-row')].find(r=>{
            const ty=r.querySelector('.t-type'), nm=r.querySelector('.t-name');
            if(!ty||!nm) return false;
            if(/^scr_/.test(nm.textContent)) return false;   /* 屏幕根也是 obj，排除 */
            return ty.textContent===short;
          });
          if(!row){ done.push(t+'：找不到图层行'); return; }
          row.click();
          const inp=k=>document.querySelector('.inspector [data-field="'+k+'"]');
          const rd=k=>{ const i=inp(k); return i?Number(i.value)||0:0; };
          const w=rd('w')||100, h=rd('h')||40;
          if(cx+w>792){ cx=8; cy+=rowH+10; rowH=0; }
          const put=(k,v)=>{ const i=inp(k); if(!i) return;
            i.value=String(v);
            i.dispatchEvent(new Event('input',{bubbles:true}));
            i.dispatchEvent(new Event('change',{bubbles:true})); };
          put('x',cx); put('y',cy);
          cx+=w+10; rowH=Math.max(rowH,h);
          done.push(t+'@'+w+'x'+h);
        });
        return done;
      })()`);
      await sleep(350);

      /* 画布上真的画出了几个？越界的单独点出来 */
      const stat = await ev(`(()=>{
        const scr=document.getElementById('screen');
        const els=[...scr.querySelectorAll('.el')].filter(e=>!e.classList.contains('centered'));
        const r=scr.getBoundingClientRect();
        const outside=els.filter(e=>{const b=e.getBoundingClientRect();
          return b.width===0||b.height===0||b.right<r.left-1||b.left>r.right+1||b.bottom<r.top-1||b.top>r.bottom+1;});
        return {els:els.length, outside:outside.map(e=>String(e.className)), rect:[r.x,r.y,r.width,r.height]};
      })()`);

      const png = await send('Page.captureScreenshot', {
        format: 'png', captureBeyondViewport: true,
        clip: { x: stat.rect[0], y: stat.rect[1], width: stat.rect[2], height: stat.rect[3], scale: 2 }
      });
      const file = path.join(ROOT, '_shot-g' + shotNo + '.png');
      fs.writeFileSync(file, Buffer.from(png.data, 'base64'));

      console.log('\n[第 ' + shotNo + ' 页] 期望 ' + group.length + ' 个 / 画布 ' + stat.els +
        ' 个 / 越界 ' + stat.outside.length + ' -> ' + path.basename(file));
      if (stat.outside.length) console.log('  越界: ' + stat.outside.join(', '));
      console.log('  ' + laid.join('  '));
    }

    console.log('\n控制台异常：' + (errors.length ? '\n  ' + errors.join('\n  ') : '无'));
  } finally {
    proc.kill();
  }
})().catch(e => { console.error('失败:', e.message); process.exit(1); });

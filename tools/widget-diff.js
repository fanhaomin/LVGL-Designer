/**
 * tools/widget-diff.js —— 画布 vs 真机，同一个控件并排放
 *
 * 设计器的画布是 DOM 近似（preview.js），真机是 LVGL 自己画的（sim/pipeline.js）。
 * 两边是两套渲染器，只要有一边没实现某个属性，形状就会不一样 ——
 * 这类问题看断言看不出来，只能把两张图摆在一起看。
 *
 * 做法：用 UI 真的把控件点出来（和用户操作一致），导出当前页的 doc，
 *      同一份 doc 分别交给画布截图和真机渲染，最后左右拼接。
 *
 *   node tools/widget-diff.js          每页 12 个控件，共 3 组
 *   node tools/widget-diff.js 36       一页放 36 个（屏幕不够高会被裁）
 */
'use strict';
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const ROOT = path.resolve(__dirname, '..');
const URL = 'file:///' + ROOT.replace(/\\/g, '/') + '/index.html';
const PORT = 9360;
const PER_PAGE = Number(process.argv[2]) || 12;
const WORK = path.join(ROOT, 'sim', 'work');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  fs.mkdirSync(WORK, { recursive: true });
  const proc = spawn(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars',
    '--disable-extensions', '--force-device-scale-factor=1',
    '--window-size=1600,1000', '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + path.join(os.tmpdir(), 'lvgl-wdiff-' + Date.now()), 'about:blank'], { stdio: 'ignore' });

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
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    let id = 0; const pend = new Map();
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.id && pend.has(m.id)) {
        const p = pend.get(m.id); pend.delete(m.id);
        m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result);
      }
    };
    const send = (m, p) => new Promise((res, rej) => {
      const i = ++id; pend.set(i, { resolve: res, reject: rej });
      ws.send(JSON.stringify({ id: i, method: m, params: p || {} }));
    });
    const ev = async (x) => {
      const r = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error('页面内异常: ' +
        ((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text));
      return r.result.value;
    };

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Network.enable').catch(() => {});
    await send('Network.setCacheDisabled', { cacheDisabled: true }).catch(() => {});
    await send('Page.navigate', { url: URL });
    await sleep(1500);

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
    console.log('控件库 ' + types.length + ' 个：' + types.join(', '));

    const groups = [];
    for (let i = 0; i < types.length; i += PER_PAGE) groups.push(types.slice(i, i + PER_PAGE));

    const pipeline = require(path.join(ROOT, 'sim', 'pipeline.js'));
    const shots = [];

    for (let g = 0; g < groups.length; g++) {
      const group = groups[g];
      await ev(`document.querySelector('.page-add').click()`);
      await sleep(250);
      await ev(`(()=>{const w=document.getElementById('res-w'),h=document.getElementById('res-h');
        w.value='800';h.value='480';h.dispatchEvent(new Event('change',{bubbles:true}));})()`);
      await sleep(200);

      for (const t of group) {
        await ev(`(()=>{ const s=document.getElementById('screen');
          s.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true})); })()`);
        await ev(`(()=>{
          const b=[...document.querySelectorAll('.pal-btn')]
            .find(x=>(x.title||'').split('→')[0].trim()===${JSON.stringify(t)});
          if(b) b.click();
        })()`);
        await sleep(60);
      }

      /* 货架排布：按真实尺寸从左往右铺，超宽换行 */
      await ev(`(()=>{
        const group=${JSON.stringify(group)};
        let cx=8, cy=8, rowH=0;
        group.forEach(t=>{
          const short=t.replace('lv_','');
          const row=[...document.querySelectorAll('#tree .tree-row')].find(r=>{
            const ty=r.querySelector('.t-type'), nm=r.querySelector('.t-name');
            if(!ty||!nm) return false;
            if(/^scr_/.test(nm.textContent)) return false;
            return ty.textContent===short;
          });
          if(!row) return;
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
        });
      })()`);
      await sleep(400);

      /* 把当前画板滚进视口：3 组画板纵向超过视口，不滚的话 clip
         （按视口坐标解释）会截到画布之外的内容 */
      await ev(`document.querySelector('.board.is-active').scrollIntoView({ block: 'center' })`);
      await sleep(250);

      /* 导出当前页，构造只含这一页的 doc —— 真机渲染按页跑 */
      const info = await ev(`(()=>{
        const d = window.__doc();
        const s = d.screens.find(x=>x.id===d.activeScreenId);
        const el = document.getElementById('screen');
        const r = el.getBoundingClientRect();
        return { doc: { format:d.format, version:d.version, activeScreenId:s.id,
                        screens:[s], styles:d.styles, assets:d.assets },
                 rect: [r.x, r.y, r.width, r.height], w: s.w, h: s.h, name: s.name };
      })()`);

      const jsonPath = path.join(WORK, 'wdiff-g' + g + '.json');
      fs.writeFileSync(jsonPath, JSON.stringify(info.doc));

      const png = await send('Page.captureScreenshot', {
        format: 'png',
        clip: { x: info.rect[0], y: info.rect[1], width: info.rect[2], height: info.rect[3], scale: 1 }
      });
      const canvasPng = path.join(WORK, 'wdiff-g' + g + '-canvas.png');
      fs.writeFileSync(canvasPng, Buffer.from(png.data, 'base64'));

      const bmp = path.join(WORK, 'wdiff-g' + g + '-sim.bmp');
      const r = await pipeline.render(info.doc, info.doc.activeScreenId, { out: bmp });
      const simPng = path.join(WORK, 'wdiff-g' + g + '-sim.png');
      execFileSync('python', ['-c',
        'from PIL import Image;' +
        'Image.open(r"' + bmp.replace(/\\/g, '/') + '").convert("RGB").save(r"' + simPng.replace(/\\/g, '/') + '")'
      ]);

      shots.push({ g: g, canvas: canvasPng, sim: simPng, w: info.w, h: info.h, ms: r.ms });
      console.log('[组 ' + (g + 1) + '] ' + group.length + ' 个控件，' + info.w + '×' + info.h +
        '，真机 ' + r.ms + 'ms');
    }

    /* 左右拼接：左画布、右真机，中间留一条分隔带 */
    const out = path.join(ROOT, 'shots', 'widget-diff.png');
    const py = [
      'from PIL import Image, ImageDraw',
      'shots = ' + JSON.stringify(shots.map((s) => ({ c: s.canvas.replace(/\\/g, '/'), s: s.sim.replace(/\\/g, '/'), w: s.w, h: s.h }))),
      'rows = []',
      'for it in shots:',
      '    a = Image.open(it["c"]).convert("RGB").resize((it["w"], it["h"]))',
      '    b = Image.open(it["s"]).convert("RGB").resize((it["w"], it["h"]))',
      '    rows.append((a, b))',
      'pad, head = 44, 22',
      'W = rows[0][0].width * 2 + pad',
      'H = sum(r[0].height + head + 10 for r in rows) + 10',
      'im = Image.new("RGB", (W, H), (250, 251, 253))',
      'd = ImageDraw.Draw(im)',
      'y = 8',
      'for a, b in rows:',
      '    d.text((8, y), "canvas (DOM)", fill=(120, 124, 132))',
      '    d.text((a.width + pad + 8, y), "sim (LVGL)", fill=(120, 124, 132))',
      '    y += head',
      '    im.paste(a, (0, y)); im.paste(b, (a.width + pad, y))',
      '    y += a.height + 10',
      'im.save(r"' + out.replace(/\\/g, '/') + '")',
      'print("saved", im.size)'
    ].join('\n');
    execFileSync('python', ['-c', py], { stdio: 'inherit' });
  } finally {
    proc.kill();
  }
})().catch((e) => { console.error('失败:', e.message); process.exit(1); });

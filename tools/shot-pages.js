/**
 * shot-pages.js —— 截「多页面并排」的画布
 *
 *   node tools/shot-pages.js           载入示例 + 新建 2 页 = 3 块画板
 *   node tools/shot-pages.js 4         再多建一页
 *   node tools/shot-pages.js 3 --fit   顺便按一下「适应窗口」，看能不能全装下
 *
 * 为什么要单独一个脚本：多画板的排版问题（间距、对齐、滚动、缩放锚点）
 * 全都只能看出来，断言不出来。而且页面数量是动态的，截图要能按需造场景。
 */
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const ROOT = path.resolve(__dirname, '..');
const URL_ = process.env.SHOT_URL || 'http://127.0.0.1:5178/';
const PAGES = Number(process.argv[2]) || 3;
const FIT = process.argv.includes('--fit');
const W = Number(process.env.SHOT_W) || 1440;
const H = Number(process.env.SHOT_H) || 900;
const PORT = 9471;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const proc = spawn(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars',
    '--disable-extensions', '--window-size=' + W + ',' + H,
    '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + path.join(os.tmpdir(), 'lvgl-shot-pages-' + Date.now()), 'about:blank'],
  { stdio: 'ignore' });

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
        if (m.error) p.reject(new Error(m.error.message)); else p.resolve(m.result);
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
    await send('Page.navigate', { url: URL_ });
    await sleep(1200);

    await ev('window.confirm = () => true; document.getElementById("btn-demo").click()');
    await sleep(900);

    /* 第一页已经有内容（示例），后面几页是空白页 —— 正好看"有内容 / 没内容"两种板 */
    for (let i = 1; i < PAGES; i++) {
      await ev('document.querySelector(".page-add").click()');
      await sleep(260);
    }

    if (FIT) {
      await ev('document.getElementById("btn-zoom-fit").click()');
      await sleep(500);
    }

    const info = await ev(`(() => {
      const bs = Array.from(document.querySelectorAll('.board'));
      const zoom = document.getElementById('btn-zoom-reset').textContent;
      const d = window.__doc ? window.__doc() : null;
      return {
        docScreens: d ? d.screens.map((x) => x.name) : [],
        err: window.__lastErr || '',
        n: bs.length, zoom: zoom,
        active: document.querySelectorAll('.board.is-active').length,
        ids: bs.map((b) => b.dataset.screenId),
        activeId: (document.querySelector('.board.is-active') || {}).dataset ?
                  document.querySelector('.board.is-active').dataset.screenId : '',
        /* 板宽是不是一致：并排铺开时最容易出问题的地方 */
        widths: bs.map((b) => Math.round(b.getBoundingClientRect().width)),
        tops: bs.map((b) => Math.round(b.getBoundingClientRect().top)),
        pagesW: Math.round(document.querySelector('.pages').getBoundingClientRect().width),
        stageScrollW: document.getElementById('stage').scrollWidth,
        stageClientW: document.getElementById('stage').clientWidth
      };
    })()`);
    console.log('doc.screens=' + JSON.stringify(info.docScreens) + ' err=' + info.err);
    const rows = {};
    info.tops.forEach((t) => { const k = 'y' + t; rows[k] = (rows[k] || 0) + 1; });
    console.log('分行=' + JSON.stringify(rows) + ' 顶部条宽=' + info.pagesW +
                ' 舞台 scrollW/clientW=' + info.stageScrollW + '/' + info.stageClientW);
    console.log(PAGES + ' 块画板，缩放 ' + info.zoom + '，激活 ' + info.active +
      '（' + info.activeId + '），宽 ' + info.widths.join(' / '));

    fs.mkdirSync(path.join(ROOT, 'shots'), { recursive: true });
    const tag = 'pages' + PAGES + (FIT ? '-fit' : '');
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(ROOT, 'shots', tag + '.png'), Buffer.from(shot.data, 'base64'));
    console.log('已写入 shots/' + tag + '.png');
  } finally {
    proc.kill();
  }
})().catch((e) => { console.error('失败：' + e.message); process.exit(1); });

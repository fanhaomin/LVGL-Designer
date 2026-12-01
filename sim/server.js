/**
 * sim/server.js —— 本地服务：编辑器的"真机"后端
 *
 * 浏览器里跑不了 gcc，所以真机预览必须有个本机进程。这个服务同时干三件事：
 *   1. 托管编辑器静态文件（这样页面是 http:// 而不是 file://，能发请求）
 *   2. POST /api/sim  —— 收 doc，生成 C，编译，渲染，回一张真 LVGL 的图
 *   3. POST /api/build —— 收 doc，只编译出可执行文件，不启动（编辑器上的「编译」）
 *   4. POST /api/live  —— 收 doc，编译（若需要）并常驻运行，流式回帧（「运行」）
 *   5. POST /api/export —— 收 doc，回全部 C/H 与中文字体源文件（「导出 C」）
 *   6. POST /api/fonts —— 收 doc，只回中文字体源文件（代码面板页签）
 *   7. GET  /api/ping —— 让编辑器知道"模拟器可用"
 *
 * 为什么值得多开一个进程：画布是 DOM 近似（改样式快、能选中），
 * 模拟器是真 LVGL（慢一点，但结果可信）。两者答案不一样时，
 * 以这里为准——这正是它存在的理由。
 *
 * 用法：node sim/server.js [端口]
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const os = require('os');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SIM = __dirname;
const WORK = path.join(SIM, 'work');
const PORT = Number(process.argv[2]) || 5178;

/* 渲染链路只有一条：就是 sim/pipeline.js，服务端不重复实现 */
const pipeline = require('./pipeline');
/* 导出链路：界面源码 + 按字符集生成的中文字体，交给编辑器写盘 */
const exporter = require('./export');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.bmp': 'image/bmp',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2'
};

const BMP = path.join(WORK, 'out.bmp');

/*
 * 两级缓存，因为两件事的成本差两个数量级：
 *
 *   designKey —— 文档 + 页面。变了才需要重新生成 C、重造字体、重编译。
 *   built     —— 上一次编出来的 exe。命中时"点一下"只是换个坐标再跑一遍。
 *
 * 早先把 click 也算进缓存键，结果每点一次就重编一次（几秒），
 * 交互根本没法做。缓存键里不该出现纯渲染参数。
 */
let built = null;             /* { key, exe, w, h } */
let lastKey = '';
let lastBmp = null;

/* 串行队列：构建和跑帧都不能并发，否则 work 目录和 sim.exe 会互相踩 */
let queue = Promise.resolve();
function enqueue(fn) {
  const p = queue.then(fn, fn);
  queue = p.then(() => {}, () => {});
  return p;
}

async function render(payload) {
  const doc = payload.doc;
  const screenId = payload.screenId || doc.activeScreenId || doc.screens[0].id;
  const click = payload.click || null;

  /* scale 进 key：同一份设计，1× 和 2× 是两份不同的二进制 */
  const scale = Math.max(1, Math.round(payload.scale || 1));
  const designKey = crypto.createHash('sha1')
    .update(JSON.stringify({ doc, screenId, scale }))
    .digest('hex');

  /* 同一份设计、同一个点：连按两次没必要再跑一遍 */
  const frameKey = designKey + ':' + (click ? click.x + ',' + click.y : '-');
  if (frameKey === lastKey && lastBmp && fs.existsSync(lastBmp)) {
    return { bmp: lastBmp, cached: true, ms: 0 };
  }

  const t0 = Date.now();
  return enqueue(async () => {
    let bin = built;
    if (!bin || bin.key !== designKey) {
      const b = await pipeline.build(doc, screenId, { scale });
      bin = { key: designKey, exe: b.exe, w: b.w, h: b.h, chars: b.chars };
      built = bin;
    }
    const f = await pipeline.frame(bin.exe, bin.w, bin.h, BMP, click);
    lastKey = frameKey;
    lastBmp = f.bmp;
    /* ms 是整个请求的墙钟时间：命中编译缓存时就是"跑一帧"的成本 */
    return { bmp: f.bmp, w: f.w, h: f.h, scale, ms: Date.now() - t0, chars: bin.chars };
  });
}

/* ==================================================================
   实时会话：把"真 LVGL 进程"接到浏览器上
   ------------------------------------------------------------------
   单帧模式（/api/sim）点一下回一张图，看得见"某一刻"，看不见"过程"：
   hover、按下、转场、滚动都是随时间发生的。要让这些真的发生，
   LVGL 必须是个一直活着的进程。

   所以这里起一个常驻的 sim.exe --live：
     stdout = 帧流（每次 flush 的脏矩形，RGBA）
     UDP    = 鼠标事件
   浏览器用 fetch 的流式响应读帧，用 canvas 贴图。
   ================================================================== */

const sessions = new Map();      /* id -> { proc, exe, born, touched } */
const LIVE_MAX_MS = 30 * 60 * 1000;   /* 忘关的会话不该永远吃 CPU */

function liveCleanup(id) {
  const s = sessions.get(id);
  if (!s) return;
  sessions.delete(id);
  try { s.proc.kill(); } catch (e) { /* 已经退了 */ }
  /* exe 可能还被句柄占着，删不掉就算了，下次启动会清 */
  setTimeout(() => { try { fs.unlinkSync(s.exe); } catch (e) {} }, 800);
}

setInterval(() => {
  const now = Date.now();
  sessions.forEach((s, id) => {
    if (now - s.touched > LIVE_MAX_MS) liveCleanup(id);
  });
}, 30000).unref();

/* 每个"设计"一份可执行文件：正在跑的进程会锁住自己的 exe，
   下一次构建必须写到别的路径上，否则 gcc 直接失败。 */
/*
 * 文件名里还要带上"生成器版本"。
 * 只按设计内容命名的话，改完 main.c / codegen.js 之后旧 exe 会被当成
 * "已经构建过"直接复用 —— 于是浏览器按新协议发事件、进程还在讲旧协议，
 * 表现是"改了代码没反应"。mtime 进文件名，代码一变自然重编。
 */
function generatorStamp() {
  /*
   * lv_conf.h 必须在里面：它决定 LV_COLOR_DEPTH，改了色深却不换 exe，
   * 就是"配置改了、画面纹丝不动"——同一个坑在 build.js 里踩过一次
   * （LV_USE_GIF），这里用同一套办法兜住。
   */
  const files = ['sim/main.c', 'sim/lv_conf.h', 'sim/pipeline.js',
                 'js/commands.js', 'js/codegen.js'];
  const parts = files.map((f) => {
    try { return String(Math.round(fs.statSync(path.join(ROOT, f)).mtimeMs)); }
    catch (e) { return '0'; }
  });
  return crypto.createHash('sha1').update(parts.join(',')).digest('hex').slice(0, 8);
}

function liveExe(designKey) {
  return path.join(SIM, 'bin',
    'live-' + designKey.slice(0, 10) + '-' + generatorStamp() + '.exe');
}

/*
 * 一次"构建目标"由三个东西决定：文档、页面、采样倍数。
 * 抽出来是因为编译（只出 exe）和运行（编译 + spawn）必须用同一个 key —
 * 两处各算一遍 hash，只要有一处漏了字段，就是"编译过了但运行还要再编译一遍"。
 *
 * scale：2× 不是"把画面放大"，是"让 LVGL 按 1920×1200 重新画一遍"
 * （坐标、线宽、字号全部 ×2，见 sim/scale.js）。所以它属于构建参数，
 * 必须进缓存键 —— 否则切到高清会命中原始像素的 exe，画面纹丝不动。
 */
function buildTarget(payload) {
  const doc = payload.doc;
  const screenId = payload.screenId || doc.activeScreenId || doc.screens[0].id;
  const screen = pipeline.LV.IR.getScreen(doc, screenId);
  const scale = Math.max(1, Math.round(payload.scale || 1));
  const designKey = crypto.createHash('sha1')
    .update(JSON.stringify({ doc, screenId, scale })).digest('hex');
  const exe = liveExe(designKey);
  return { doc, screenId, screen, scale, designKey, exe };
}

/**
 * 只编译，不启动进程。
 *
 * 和"运行"共用 buildTarget 的 key，所以编译完再点运行是直接 spawn，
 * 不会白等一次 gcc。exe 已存在就当缓存命中，实测几乎瞬时返回。
 */
async function compileOnly(payload) {
  const t = buildTarget(payload);
  const cached = fs.existsSync(t.exe);
  const t0 = Date.now();
  if (!cached) {
    /* 走队列：两个并发构建会抢同一个 work/gen 目录 */
    console.log('[build] ' + t.scale + 'x ' + path.basename(t.exe));
    await enqueue(() => pipeline.build(t.doc, t.screenId, { exe: t.exe, scale: t.scale }));
    console.log('[build] done');
  }
  return {
    ok: true,
    exe: path.basename(t.exe),
    w: t.screen.w * t.scale,
    h: t.screen.h * t.scale,
    scale: t.scale,
    ms: Date.now() - t0,
    cached,
    bytes: fs.existsSync(t.exe) ? fs.statSync(t.exe).size : 0
  };
}

async function startLive(payload, res) {
  const t = buildTarget(payload);
  const { doc, screenId, screen, scale, exe } = t;
  if (!fs.existsSync(exe)) {
    console.log('[live] build ' + scale + 'x ' + path.basename(exe));
    await enqueue(() => pipeline.build(doc, screenId, { exe, scale }));
    console.log('[live] built');
  }

  /* stdin 是输入通道：鼠标事件写成一行行文本送进去 */
  const proc = spawn(exe, ['--live', String(screen.w * scale), String(screen.h * scale)], {
    stdio: ['pipe', 'pipe', 'pipe']
  });

  /* 头 8 字节：'LVGL' + w + h。先摘掉它再往浏览器转发帧，
     这样前端拿到的流从第一个 'F' 字节开始，解析器不用处理前导。 */
  let head = Buffer.alloc(0);
  let ready = false;
  const id = crypto.randomBytes(8).toString('hex');

  const fail = (msg) => {
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('启动失败：' + msg);
    try { proc.kill(); } catch (e) {}
  };

  proc.stderr.on('data', (d) => {
    const t = d.toString().trim();
    if (t) console.log('[sim] ' + t);
    if (!ready) fail(t || '进程立刻退出');
  });
  proc.on('error', (e) => fail(e.message));
  proc.on('exit', () => {
    liveCleanup(id);
    try { res.end(); } catch (e) {}
  });

  proc.stdout.on('data', (chunk) => {
    if (ready) { res.write(chunk); return; }
    head = Buffer.concat([head, chunk]);
    if (head.length < 8) return;

    const rest = head.subarray(8);
    head = null;
    ready = true;

    sessions.set(id, { proc, exe, born: Date.now(), touched: Date.now() });
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Cache-Control': 'no-store',
      'X-Sim-Session': id,
      'X-Sim-W': String(screen.w * scale),
      'X-Sim-H': String(screen.h * scale)
    });
    if (rest.length) res.write(rest);
  });

  /* 浏览器断开（关浮层、刷新、切页）就是"关掉设备电源" */
  res.on('close', () => liveCleanup(id));
}

function feedInput(payload) {
  const s = sessions.get(payload.session);
  if (!s || !s.proc.stdin || s.proc.stdin.destroyed) return false;
  s.touched = Date.now();
  s.proc.stdin.write(payload.t + ' ' + Math.round(payload.x) + ' ' + Math.round(payload.y) + '\n');
  return true;
}

function serveStatic(req, res, urlPath) {
  let rel = decodeURIComponent(urlPath.split('?')[0]);
  if (rel === '/') rel = '/index.html';
  /* 目录穿越防护：解析后必须还在 ROOT 里 */
  const full = path.normalize(path.join(ROOT, rel));
  if (!full.startsWith(ROOT)) { res.writeHead(403).end('forbidden'); return; }
  fs.readFile(full, (err, buf) => {
    if (err) { res.writeHead(404).end('not found'); return; }
    /*
     * no-store：这是开发服务器，每次改完 css/js 都指望刷新就生效。
     * 不加的话浏览器会按 Last-Modified 做启发式缓存，改完看不到变化，
     * 人就该怀疑"是不是改错了"——排查成本远高于这点带宽。
     */
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(full)] || 'application/octet-stream',
      'Cache-Control': 'no-store'
    });
    res.end(buf);
  });
}

/*
 * CORS。
 *
 * 编辑器不一定是由这个服务托管的 —— 从 file:// 打开、从 IDE 的预览面板打开
 * 都很常见，那些页面的 POST 会打到它们自己的服务器上，得到 403 Forbidden。
 * 所以真机请求要允许跨源直接找到这里：浏览器先发 OPTIONS 预检，
 * 这里必须明确放行，否则请求连 body 都发不出去。
 */
function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Max-Age', '86400');
  /* 前端要读耗时/缓存标记，跨源时默认拿不到，必须显式暴露 */
  res.setHeader('Access-Control-Expose-Headers',
    'X-Sim-Ms, X-Sim-Cached, X-Sim-Click, X-Sim-Session, X-Sim-W, X-Sim-H');
}

const server = http.createServer((req, res) => {
  const url = req.url || '/';
  cors(res);

  if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }

  if (url.startsWith('/api/ping')) {
    const ok = fs.existsSync(path.join(SIM, 'bin', 'liblvgl.a'));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok, port: PORT }));
    return;
  }

  if (url.startsWith('/api/export') && req.method === 'POST') {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      let payload;
      try { payload = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
      catch (e) { res.writeHead(400).end('bad json'); return; }
      try {
        const r = await exporter.collectSources(payload.doc);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: true, files: r.files, chars: r.chars, font: r.font }));
      } catch (e) {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: String(e.message || e).slice(0, 4000) }));
      }
    });
    return;
  }

  if (url.startsWith('/api/fonts') && req.method === 'POST') {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      let payload;
      try { payload = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
      catch (e) { res.writeHead(400).end('bad json'); return; }
      try {
        const r = await exporter.collectFonts(payload.doc);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: true, files: r.files, chars: r.chars, font: r.font }));
      } catch (e) {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: String(e.message || e).slice(0, 4000) }));
      }
    });
    return;
  }

  if (url.startsWith('/api/build') && req.method === 'POST') {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      let payload;
      try { payload = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
      catch (e) { res.writeHead(400).end('bad json'); return; }
      try {
        const r = await compileOnly(payload);
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(r));
      } catch (e) {
        /* 编译错误要原样回去：gcc 的报错定位是这类工具唯一的调试入口 */
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: String(e.message || e).slice(0, 4000) }));
      }
    });
    return;
  }

  if (url.startsWith('/api/live') && req.method === 'POST') {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      let payload;
      try { payload = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
      catch (e) { res.writeHead(400).end('bad json'); return; }
      startLive(payload, res).catch((e) => {
        if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('构建失败：' + e.message);
      });
    });
    return;
  }

  if (url.startsWith('/api/input') && req.method === 'POST') {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      let payload;
      try { payload = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
      catch (e) { res.writeHead(400).end('bad json'); return; }
      res.writeHead(feedInput(payload) ? 204 : 404).end();
    });
    return;
  }

  if (url.startsWith('/api/sim') && req.method === 'POST') {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      try {
        const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        /* 排队在 render() 里做（enqueue），这里不用再套一层 */
        const r = await render(payload);
        const buf = fs.readFileSync(r.bmp);
        res.writeHead(200, {
          'Content-Type': 'image/bmp',
          'X-Sim-Ms': String(r.ms),
          'X-Sim-Cached': r.cached ? '1' : '0',
          'X-Sim-Click': payload.click ? '1' : '0',
          'Cache-Control': 'no-store'
        });
        res.end(buf);
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: String(e.message || e) }));
      }
    });
    return;
  }

  if (req.method === 'GET') { serveStatic(req, res, url); return; }
  res.writeHead(405).end('method not allowed');
});

server.listen(PORT, '127.0.0.1', () => {
  const hasLib = fs.existsSync(path.join(SIM, 'bin', 'liblvgl.a'));
  console.log('');
  console.log('  LVGL Designer 已启动');
  console.log('  ────────────────────────────────────────────');
  console.log('  编辑器   http://localhost:' + PORT + '/');
  console.log('  模拟器   ' + (hasLib ? '就绪（真 LVGL 9.5）' : '未构建，先跑 node sim/build.js'));
  console.log('');
});

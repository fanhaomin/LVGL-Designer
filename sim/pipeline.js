/**
 * pipeline.js —— "文档 → 真 LVGL 像素"的完整链路
 *
 * 这是模拟器的核心，HTTP 服务只是它的一层壳。单独拆出来有两个好处：
 *   1. 可以当命令行用：node sim/pipeline.js demos/smart-home.json out.bmp
 *   2. 改生成器的时候不用起服务就能验证，出错信息也不会被 HTTP 包一层
 *
 * 链路：doc → 编辑器自己的 commands/codegen 生成 C（与导出完全同一套代码）
 *      → 按文档字符集生成中文字体 → gcc 编成 .o → 链接 liblvgl.a
 *      → 跑离屏渲染，输出 BMP
 *
 * 之所以坚持用"导出那一套"生成器而不是另写一份渲染：
 * 模拟器一旦和导出物不一致，它给出的"真机效果"就是假的。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const SIM = __dirname;
const ROOT = path.join(__dirname, '..');
const WORK = path.join(SIM, 'work');

/* ---- 在 Node 里加载浏览器端的生成器（它们只依赖挂在 global 上的 LV）---- */
global.window = global;
['props.gen', 'manifest', 'ir', 'commands', 'codegen'].forEach((name) => {
  eval(fs.readFileSync(path.join(ROOT, 'js', name + '.js'), 'utf8'));
});
const LV = global.LV;

const { buildFonts } = require('./font');
const { scaleDoc } = require('./scale');

function sh(cmd, args, opts) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, Object.assign({ maxBuffer: 1 << 26, cwd: ROOT }, opts || {}), (err, so, se) => {
      if (err) reject(new Error(cmd + ' 失败：' + (se || err.message).slice(0, 2000)));
      else resolve({ stdout: so, stderr: se });
    });
  });
}

/** 生成一个页面的全部 C 文件（与"导出工程"逐字一致） */
function generate(doc, screenId, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const Cmd = LV.Commands;
  const CG = LV.Codegen;

  const names = {};
  doc.screens.forEach((s) => { names[s.id] = Cmd.varName(s.root); });

  const screens = doc.screens.map((s) => ({ screen: s, ops: Cmd.build(doc, s.id) }));
  const styleNames = Cmd.usedStyles(doc);
  const assetNames = Cmd.usedAssets(doc);
  const events = Cmd.collectEvents(doc);

  const files = [];
  const write = (name, text) => {
    const p = path.join(outDir, name);
    fs.writeFileSync(p, text);
    files.push(p);
  };

  write('ui.h', CG.genH(doc, screens, styleNames, events, assetNames));
  screens.forEach((s) => {
    write(Cmd.varName(s.screen.root) + '.c', CG.genScreen(doc, s.screen, s.ops));
  });
  write('ui_theme.c', CG.genTheme(doc, styleNames));
  write('ui_assets.c', CG.genAssets(doc, assetNames));
  write('ui_events.c', CG.genEvents(doc, events));

  return { files, names };
}

/** 启动桩：让 main.c 不用关心页面名 */
function writeBoot(screenVar, outDir) {
  /* 函数名就是句柄名 + _create（ui_scr_home → ui_scr_home_create）。
     以前这里把 ui_ 前缀 strip 掉了，链接时找不到符号。 */
  const fn = screenVar + '_create';
  const text = [
    '/* 由 sim/pipeline.js 生成 */',
    '#include "lvgl.h"',
    'extern void ui_theme_init(void);',
    'extern lv_obj_t * ' + screenVar + ';',
    'extern void ' + fn + '(void);',
    '',
    'void ui_sim_boot(void)',
    '{',
    '    ui_theme_init();',
    '    ' + fn + '();',
    '    lv_screen_load(' + screenVar + ');',
    '}',
    ''
  ].join('\n');
  const p = path.join(outDir, 'ui_sim_boot.c');
  fs.writeFileSync(p, text);
  return p;
}

/**
 * 只编译，不渲染。
 *
 * 拆出来是因为"点一下图"和"改一次设计"的成本完全不是一回事：
 * 改设计要重生成 C、重造字体、重编译（秒级）；点一下只是拿同一个
 * 可执行文件换个坐标再跑一遍（几十毫秒）。混在一起，交互就没法做。
 *
 * @returns {Promise<{exe:string,w:number,h:number,chars:number,ms:number}>}
 */
async function build(doc, screenId, opts) {
  opts = opts || {};
  /*
   * scale：按 N 倍分辨率真渲染（见 sim/scale.js）。
   * 这一步必须在取屏幕尺寸之前 —— 缩放会把 w/h 一起改掉，
   * 之后 generate/buildFonts/gcc 拿到的都已经是放大后的文档，
   * 所以"2× 真机"和"1× 真机"走的是同一条链路，只是坐标系不同。
   * screenId 不变，不用重新找。
   */
  const k = Math.max(1, Math.round(opts.scale || 1));
  if (k > 1) doc = scaleDoc(doc, k);

  const screen = LV.IR.getScreen(doc, screenId);
  const w = screen.w, h = screen.h;
  const t0 = Date.now();

  /*
   * 不删目录，直接覆盖。
   *
   * 早先是 rmSync(recursive) —— 语义上干净，但一是每次构建删几十个文件
   * 在安全策略下会被拦（批量删除要确认），二是没必要：文件名是确定的，
   * 覆盖即可；上次构建多出来的页面 .c 不会被 gcc 编到（sources 只取本轮
   * 生成的清单），留着也不影响正确性。
   */
  const dir = path.join(WORK, 'gen');
  fs.mkdirSync(dir, { recursive: true });

  const { files, names } = generate(doc, screen.id, dir);

  /* 字体：按当前文档的字符集生成（含缓存）。2× 时要的是 28/32/40 号字 */
  const fontRes = await buildFonts(doc, dir, k);
  files.push(...fontRes.files);

  const boot = writeBoot(names[screen.id] || 'ui_scr_main', dir);
  /* ui.h 是头文件，别当源文件丢给 gcc */
  const sources = files.filter((f) => f.endsWith('.c')).concat([boot]);

  /* 允许指定可执行文件路径：实时会话要独占一份，否则正在跑的那份
     会被下一次构建覆盖（Windows 下文件锁，gcc 直接失败） */
  const exe = opts.exe || path.join(SIM, 'bin', 'sim.exe');
  const objs = [];
  for (const src of sources) {
    const o = path.join(dir, path.basename(src).replace(/\.c$/, '.o'));
    await sh('gcc', ['-c', '-std=gnu99', '-O1', '-w', '-DLV_CONF_INCLUDE_SIMPLE',
      '-I' + path.join(ROOT, 'vendor', 'lvgl-9.5.0'), '-I' + SIM, '-I' + dir, src, '-o', o]);
    objs.push(o);
  }
  const winLibs = [];   /* 输入走 stdin，不碰 socket，省掉 -lws2_32 */
  await sh('gcc', objs.concat([
    path.join(SIM, 'main.c'), '-o', exe,
    '-L' + path.join(SIM, 'bin'), '-llvgl',
    '-I' + path.join(ROOT, 'vendor', 'lvgl-9.5.0'), '-I' + SIM,
    '-DLV_CONF_INCLUDE_SIMPLE', '-std=gnu99', '-w'
  ], winLibs));

  return { exe, w, h, chars: fontRes.chars, scale: k, ms: Date.now() - t0 };
}

/**
 * 跑一帧。同一个 exe 可以反复跑，click 只是坐标参数。
 * @returns {Promise<{bmp:string,w:number,h:number}>}
 */
async function frame(exe, w, h, out, click) {
  const bmp = out || path.join(WORK, 'out.bmp');
  const args = [bmp, String(w), String(h)];
  if (click) args.push(String(Math.round(click.x)), String(Math.round(click.y)));
  await sh(exe, args);
  return { bmp, w, h };
}

/** 编译 + 渲染一步到位（命令行与首次渲染用） */
async function render(doc, screenId, opts) {
  opts = opts || {};
  const t0 = Date.now();
  const b = await build(doc, screenId, opts);
  const f = await frame(b.exe, b.w, b.h, opts.out, opts.click);
  return { bmp: f.bmp, w: f.w, h: f.h, scale: b.scale, ms: Date.now() - t0, chars: b.chars };
}

module.exports = { generate, build, frame, render, LV };

/* 直接跑：node sim/pipeline.js demos/smart-home.json [out.bmp] [--scale=2] */
if (require.main === module) {
  const argv = process.argv.slice(2);
  const scArg = argv.find((a) => a.indexOf('--scale=') === 0);
  const scale = scArg ? Number(scArg.split('=')[1]) || 1 : 1;
  const pos = argv.filter((a) => a.indexOf('--') !== 0);
  const src = pos[0];
  if (!src) {
    console.error('用法: node sim/pipeline.js <doc.json> [out.bmp]');
    process.exit(1);
  }
  const doc = LV.IR.migrate(JSON.parse(fs.readFileSync(path.resolve(ROOT, src), 'utf8')));
  render(doc, doc.activeScreenId, {
    out: pos[1] ? path.resolve(ROOT, pos[1]) : path.join(WORK, 'out.bmp'),
    scale
  }).then((r) => {
    console.log('渲染完成 ' + r.w + '×' + r.h + '（' + r.scale + '×），' + r.ms + ' ms，字符 ' + r.chars);
    console.log('-> ' + path.relative(ROOT, r.bmp) + '  (' + fs.statSync(r.bmp).size + ' 字节)');
  }).catch((e) => {
    console.error('失败：' + e.message);
    process.exit(1);
  });
}

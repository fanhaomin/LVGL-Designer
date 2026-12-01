/**
 * sim/build.js —— 把 LVGL 9.5 + 生成的界面代码编译成离屏渲染器
 *
 * 分两段，因为耗时差两个数量级：
 *   lib  —— LVGL 本身两百多个 .c，一次编好打包成 liblvgl.a，之后一直复用
 *   exe  —— 只编 ui_*.c + main.c，链接一下就出可执行文件，约 1~2 秒
 *
 * 这就是"模拟器能跟得上编辑"的前提：改一个属性不需要重编 LVGL。
 *
 * 用法：
 *   node sim/build.js              # 增量构建
 *   node sim/build.js --force      # 强制重编 LVGL
 */
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SIM = __dirname;
const LVGL = path.join(ROOT, 'vendor', 'lvgl-9.5.0');
const OBJ = path.join(SIM, 'obj');
const BIN = path.join(SIM, 'bin');
const LJOBJ = path.join(OBJ, 'lvgl');
const LIB = path.join(BIN, 'liblvgl.a');
const EXE = path.join(BIN, 'sim.exe');

const GCC = 'gcc';
const AR = 'ar';
const CFLAGS = [
  '-c', '-std=gnu99', '-O1', '-w',
  '-DLV_CONF_INCLUDE_SIMPLE',
  '-I' + LVGL,
  '-I' + SIM
];

const force = process.argv.includes('--force');

function mkdir(p) { fs.mkdirSync(p, { recursive: true }); }

function run(cmd, args, opts) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, Object.assign({ maxBuffer: 1 << 26 }, opts || {}), (err, stdout, stderr) => {
      if (err) {
        const e = new Error(cmd + ' ' + args.join(' ') + '\n' + (stderr || '').slice(0, 3000));
        e.stdout = stdout;
        return reject(e);
      }
      resolve({ stdout, stderr });
    });
  });
}

/** 递归收集 LVGL 源码 */
function collectLvgl(dir, out) {
  out = out || [];
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const st = fs.statSync(full);
    if (st.isDirectory()) collectLvgl(full, out);
    else if (name.endsWith('.c')) out.push(full);
  }
  return out;
}

/** 并发跑一批任务，默认 8 路 */
async function pool(tasks, limit) {
  const results = [];
  let i = 0;
  const workers = new Array(Math.min(limit || 8, tasks.length || 1)).fill(0).map(async () => {
    while (i < tasks.length) {
      const k = i++;
      results[k] = await tasks[k]();
    }
  });
  await Promise.all(workers);
  return results;
}

async function buildLib() {
  mkdir(LJOBJ);
  const srcs = collectLvgl( path.join(LVGL, 'src') );

  /*
   * 改 lv_conf.h 等于改了每一个 .c 的编译结果，但文件时间戳看不出来，
   * 增量判断会全部"复用"，于是配置改了却毫无反应（LV_USE_GIF 就是这么
   * 白调了一轮）。用一个 hash 文件兜住这件事。
   */
  const confFile = path.join(SIM, 'lv_conf.h');
  const stampFile = path.join(OBJ, '.confstamp');
  const crypto = require('crypto');
  const stamp = crypto.createHash('sha1').update(fs.readFileSync(confFile)).digest('hex');
  const prevStamp = fs.existsSync(stampFile) ? fs.readFileSync(stampFile, 'utf8') : '';
  const confChanged = stamp !== prevStamp;

  /* 每个 .c 对应一个 .o，路径拼平（src/draw/sw/a.c → src_draw_sw_a.o）避免建一堆目录 */
  const jobs = srcs.map((src) => {
    const rel = path.relative(LVGL, src).replace(/\.c$/, '').replace(/[\\/]/g, '_');
    const obj = path.join(LJOBJ, rel + '.o');
    return { src, obj };
  });

  let built = 0, skipped = 0;
  const t0 = Date.now();
  await pool(jobs.map((j) => async () => {
    if (!force && !confChanged && fs.existsSync(j.obj)) {
      const s = fs.statSync(j.obj), c = fs.statSync(j.src);
      if (s.mtimeMs >= c.mtimeMs) { skipped++; return; }
    }
    await run(GCC, CFLAGS.concat([j.src, '-o', j.obj]));
    built++;
  }), 8);

  mkdir(BIN);
  if (confChanged) fs.writeFileSync(stampFile, stamp);
  const needAr = force || confChanged || built > 0 || !fs.existsSync(LIB);
  if (needAr) {
    if (fs.existsSync(LIB)) fs.unlinkSync(LIB);
    /* ar 的命令行长度有限，分批塞 */
    const objs = jobs.map((j) => j.obj).filter((p) => fs.existsSync(p));
    for (let i = 0; i < objs.length; i += 60) {
      await run(AR, ['rcs', LIB].concat(objs.slice(i, i + 60)));
    }
  }

  return { total: jobs.length, built, skipped, ms: Date.now() - t0, ar: needAr };
}

/**
 * 生成启动桩。
 * 生成器把每个页面输出成独立的 ui_scr_xxx_create()，没有统一入口；
 * 模拟器要知道"先建主题、再建这一屏、再 load"。这段 glue 放在 C 里
 * 比改生成器更合适——它是宿主的事，不是设计稿的事。
 */
function genBoot(screenVar, bootExtra) {
  const file = path.join(OBJ, 'ui_sim_boot.c');
  const lines = [
    '/* 由 sim/build.js 生成，勿手改 */',
    '#include "lvgl.h"',
    'extern void ui_theme_init(void);',
    'extern lv_obj_t * ' + screenVar + ';',
    'extern void ui_' + screenVar.replace(/^ui_/, '') + '_create(void);',
    '',
    'void ui_sim_boot(void)',
    '{',
    '    ui_theme_init();',
    '    ui_' + screenVar.replace(/^ui_/, '') + '_create();',
    bootExtra || '',
    '    lv_screen_load(' + screenVar + ');',
    '}',
    ''
  ];
  fs.writeFileSync(file, lines.join('\n'));
  return file;
}

async function buildExe(opts) {
  mkdir(OBJ); mkdir(BIN);
  const boot = genBoot(opts.screen, opts.bootExtra);
  const sources = opts.sources.concat([path.join(SIM, 'main.c'), boot]);
  const objs = [];
  for (const src of sources) {
    const o = path.join(OBJ, path.basename(src).replace(/\.c$/, '.o'));
    await run(GCC, CFLAGS.concat([src, '-o', o]));
    objs.push(o);
  }
  await run(GCC, objs.concat([LIB, '-o', EXE]));
  return EXE;
}

async function main() {
  const t0 = Date.now();
  const lib = await buildLib();
  console.log('liblvgl: ' + lib.total + ' 文件，编译 ' + lib.built +
    '，复用 ' + lib.skipped + '，' + (lib.ms / 1000).toFixed(1) + 's' +
    (lib.ar ? '（已重打包）' : ''));

  /* 默认拿 _build 里现有产物试跑 */
  const buildDir = path.join(ROOT, '_build');
  const srcs = fs.existsSync(buildDir)
    ? fs.readdirSync(buildDir).filter((f) => /^ui_.*\.c$/.test(f))
        .map((f) => path.join(buildDir, f))
    : [];
  /* 字体不是导出的，是模拟器按字符集生成的；漏掉它们就是一堆 undefined reference */
  const genDir = path.join(SIM, 'work', 'gen');
  if (fs.existsSync(genDir)) {
    fs.readdirSync(genDir).filter((f) => /^ui_font.*\.c$/.test(f))
      .forEach((f) => srcs.push(path.join(genDir, f)));
  }

  const exe = await buildExe({
    screen: 'ui_scr_main',
    sources: srcs,
    bootExtra: ''
  });
  console.log('sim.exe: ' + exe + '  总耗时 ' + ((Date.now() - t0) / 1000).toFixed(1) + 's');
}

if (require.main === module) {
  main().catch((e) => { console.error('✗ ' + e.message); process.exit(1); });
}

module.exports = { buildExe, buildLib, run, GCC, CFLAGS, SIM, BIN, OBJ, EXE };

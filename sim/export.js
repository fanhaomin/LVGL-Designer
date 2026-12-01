/**
 * sim/export.js —— 把当前工程导出成"能直接烧到板子上"的 C 源文件
 *
 * 以前导出的文件夹里只有 ui_scr_*.c / ui.h / ui_theme.c ...，
 * 而 ui.h 里声明了 ui_font_cjk14/16/20 —— 这些字体点阵只在模拟器
 * 编译时由 sim/font.js 按文档字符集临时生成。结果就是：仿真里中文正常，
 * 板子上一片豆腐块，或者干脆链接报 undefined reference。
 *
 * 这里把两条链路合一：pipeline.generate() 出界面代码（与代码面板逐字一致），
 * buildFonts() 出中文字体 .c，一起作为文件清单交给调用方写盘。
 * 字体单独提供 collectFonts()，供代码面板把它们列成页签。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

const SIM = __dirname;
const FONT_CACHE = path.join(SIM, 'work', 'fontcache');
const { generate, LV } = require('./pipeline');
const { buildFonts } = require('./font');

function noteText(info) {
  return [
    'LVGL Designer 导出说明',
    '',
    '本文件夹包含可直接加入 LVGL 9.5 工程的全部源文件：',
    '  ui.h              汇总声明（含中文字体声明）',
    '  ui_scr_*.c        每页一个界面源码',
    '  ui_theme.c        共享样式',
    '  ui_assets.c       图片资源',
    '  ui_events.c       事件回调模板；若文件夹里已有同名文件，导出时会保留你的版本',
    '  ui_font_cjk*.c    中文字体点阵（14 / 16 / 20 px）',
    '',
    '字体说明：',
    '  - 由 lv_font_conv 按本工程实际用到的 ' + info.chars + ' 个非 ASCII 字符生成，',
    '    外加 ASCII 0x20-0x7F；不是完整字库，体积最小。',
    '  - 字体源文件：' + (info.font || '（复用缓存）'),
    '  - 文案改动后出现新汉字时，必须重新导出，否则新字会显示豆腐块。',
    '  - 英文/数字若未指定中文字体，仍走 LVGL 内置 montserrat。',
    '',
    '把本文件夹里所有 .c 加进工程编译即可；入口 ui_init() 需自行按',
    'lv_init -> ui_theme_init -> ui_scr_xxx_create -> lv_screen_load 拼装。',
    ''
  ].join('\n');
}

/* 字体生成较慢，串行化并复用缓存；同一份文档重复打开代码面板不会反复造字形 */
let fontChain = Promise.resolve();

async function doCollectFonts(doc) {
  doc = LV.IR.migrate(doc);
  if (!doc || !doc.screens || !doc.screens.length) throw new Error('工程格式不正确');
  fs.mkdirSync(FONT_CACHE, { recursive: true });
  const r = await buildFonts(doc, FONT_CACHE, 1);
  return {
    files: r.files.map((p) => ({ name: path.basename(p), text: fs.readFileSync(p, 'utf8') })),
    chars: r.chars,
    font: r.font
  };
}

function collectFonts(doc) {
  const run = fontChain.then(() => doCollectFonts(doc));
  fontChain = run.catch(() => {});
  return run;
}

/**
 * 汇总全部源文件。界面代码在临时目录里过一遍，字体走缓存目录。
 * @returns {Promise<{files:{name:string,text:string}[],chars:number,font:string|null}>}
 */
async function collectSources(doc) {
  doc = LV.IR.migrate(doc);
  if (!doc || !doc.screens || !doc.screens.length) throw new Error('工程格式不正确');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lvgl-export-'));
  try {
    const genDir = path.join(tmp, 'gen');
    const screenId = doc.activeScreenId || doc.screens[0].id;
    const { files: genFiles } = generate(doc, screenId, genDir);
    const fontRes = await collectFonts(doc);

    const seen = new Set();
    const out = [];
    genFiles.forEach((p) => {
      const name = path.basename(p);
      seen.add(name);
      out.push({ name, text: fs.readFileSync(p, 'utf8') });
    });
    fontRes.files.forEach((f) => {
      if (seen.has(f.name)) return;
      seen.add(f.name);
      out.push(f);
    });

    const info = { chars: fontRes.chars, font: fontRes.font };
    out.push({ name: 'README_EXPORT.txt', text: noteText(info) });
    return { files: out, chars: info.chars, font: info.font };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** 直接写进指定文件夹（命令行导出用） */
async function writeFolder(doc, dir) {
  const r = await collectSources(doc);
  const target = path.resolve(dir);
  fs.mkdirSync(target, { recursive: true });
  const written = [];
  r.files.forEach((f) => {
    const p = path.join(target, f.name);
    /* ui_events.c 归用户所有：已有实现就不覆盖，只补缺失的文件 */
    if (f.name === 'ui_events.c' && fs.existsSync(p)) return;
    fs.writeFileSync(p, f.text);
    written.push(f.name);
  });
  return { dir: target, files: written, chars: r.chars, font: r.font };
}

module.exports = { collectSources, collectFonts, writeFolder };

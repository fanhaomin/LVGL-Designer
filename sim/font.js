/**
 * sim/font.js —— 按项目实际用到的字符生成 LVGL 点阵字体
 *
 * 为什么必须自己生成：LVGL 内置的 montserrat 一个汉字都没有，
 * 所谓的 CJK 字体（source_han_sans_sc_*_cjk）也只带 1338 个部首，
 * "测试"两个字就掉出来了。真机上是方块，而画布上一切正常——
 * 这种问题只有真跑起来才看得见。
 *
 * 做法是标准的 embedded 套路：扫一遍文档里所有字符串，收集去重后的字符集，
 * 只把这些字打进字体。项目里有多少字就打多少，不背一份完整字库。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

const SIM = __dirname;
const ROOT = path.join(__dirname, '..');
const CONV = path.join(ROOT, 'node_modules', 'lv_font_conv', 'lv_font_conv.js');

/*
 * 每个字形像素的覆盖率用几位表达。
 *
 * 8bpp = 256 级。4bpp 只有 16 级 —— 那是给 flash 只有几 MB 的单片机留的取舍，
 * 在 PC 上它唯一的后果就是抗锯齿的过渡只有 16 档：暗底浅字时 1px 笔画的
 * 两侧只能取到少数几个中间值，笔画边缘一档一档往下掉，看着就是"锯齿"。
 * 这个值必须进字体缓存签名，否则改了它还会复用旧字形（踩过一次）。
 */
const BPP = 8;

/* 系统里可用的中文字体，按优先级挑第一个存在的 */
const FONT_CANDIDATES = [
  'C:/Windows/Fonts/simhei.ttf',     // 黑体：无衬线，最像 UI 字
  'C:/Windows/Fonts/msyh.ttf',       // 微软雅黑
  'C:/Windows/Fonts/simsun.ttc',     // 宋体
  '/System/Library/Fonts/PingFang.ttc',
  '/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc'
];

function pickFont() {
  for (const f of FONT_CANDIDATES) if (fs.existsSync(f)) return f;
  return null;
}

/** 扫出文档里所有字符串用的字符（只挑非 ASCII，ASCII 由 0x20-0x7F 覆盖） */
function collectChars(doc) {
  const set = new Set();
  (function walk(o) {
    if (typeof o === 'string') {
      for (const ch of o) {
        if (ch.codePointAt(0) > 0x7e) set.add(ch);
      }
      return;
    }
    if (Array.isArray(o)) { o.forEach(walk); return; }
    if (o && typeof o === 'object') {
      for (const k in o) {
        /* id / name 是内部标识符，用户看不到，没必要打进字体 */
        if (k === 'id' || k === 'name' || k === 'type' || k === 'cb' || k === 'src') continue;
        walk(o[k]);
      }
    }
  })(doc.screens);
  return Array.from(set).sort();
}

function run(args) {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [CONV].concat(args), { maxBuffer: 1 << 26 }, (err, so, se) => {
      if (err) return reject(new Error('lv_font_conv 失败: ' + (se || err.message).slice(0, 1200)));
      resolve();
    });
  });
}

/**
 * 生成字体。字符集没变就直接复用上次的产物。
 * @returns {Promise<{files:string[], chars:number, cached:boolean, font:string}>}
 */
async function buildFonts(doc, outDir, scale) {
  outDir = outDir || path.join(SIM, 'work');
  fs.mkdirSync(outDir, { recursive: true });

  const k = Math.max(1, Math.round(scale || 1));

  const chars = collectChars(doc);
  /* 倍率进签名：同字符集、不同倍率是两份完全不同的字形，不能互相复用 */
  /* 倍率、色阶、字符集 —— 任何一项变了都是另一份字形，不能互相复用 */
  const sig = crypto.createHash('sha1')
    .update(k + ':' + BPP + ':' + chars.join('')).digest('hex').slice(0, 12);
  const stampFile = path.join(outDir, '.fontstamp');

  /* 与编辑器可选的 cjk14/cjk16/cjk20 对应；2× 时就是 cjk28/cjk32/cjk40 */
  const sizes = [14, 16, 20].map((s) => s * k);
  const files = sizes.map((s) => path.join(outDir, 'ui_font_cjk' + s + '.c'));

  if (fs.existsSync(stampFile) && fs.readFileSync(stampFile, 'utf8') === sig &&
      files.every((f) => fs.existsSync(f))) {
    return { files, chars: chars.length, sizes, cached: true, font: null };
  }

  const ttf = pickFont();
  if (!ttf) throw new Error('找不到可用的中文字体（试过 ' + FONT_CANDIDATES.join(', ') + '）');

  for (let i = 0; i < sizes.length; i++) {
    const args = [
      '--font', ttf,
      '--range', '0x20-0x7F',                 /* ASCII 始终带上，中英混排才不会缺字 */
      '--size', String(sizes[i]),
      '--bpp', String(BPP),
      '--format', 'lvgl',
      '--no-compress',
      '--lv-include', 'lvgl.h',
      '--output', files[i]
    ];
    if (chars.length) args.push('--symbols', chars.join(''));
    await run(args);
  }

  fs.writeFileSync(stampFile, sig);
  return { files, chars: chars.length, sizes, cached: false, font: ttf };
}

module.exports = { buildFonts, collectChars, pickFont };

/* 直接跑一次用来看效果 */
if (require.main === module) {
  const fs2 = require('fs');
  global.window = global;
  ['props.gen', 'manifest', 'ir', 'commands', 'codegen'].forEach((n) => {
    eval(fs2.readFileSync(path.join(ROOT, 'js', n + '.js'), 'utf8'));
  });
  const doc = global.LV.IR.newDoc(480, 320);
  buildFonts(doc).then((r) => {
    console.log('字符', r.chars, '缓存', r.cached, r.files.map((f) => path.basename(f)).join(' '));
  }).catch((e) => { console.error(e.message); process.exit(1); });
}

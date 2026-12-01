/**
 * tools/export-c.js —— 不打开浏览器，直接把工程 JSON 导出成完整 C 文件夹
 *
 * 用法：
 *   node tools/export-c.js <工程.json> [输出文件夹]
 *
 * 和编辑器顶栏「导出 C」是同一套产物，但字体点阵由本机 lv_font_conv
 * 按工程字符集生成，不依赖浏览器或仿真服务是否正在运行。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { writeFolder } = require('../sim/export');

const args = process.argv.slice(2).filter((a) => a.indexOf('--') !== 0);
const src = args[0];
if (!src) {
  console.error('用法: node tools/export-c.js <工程.json> [输出文件夹]');
  process.exit(1);
}
const out = args[1] || 'ui_export';

try {
  const doc = JSON.parse(fs.readFileSync(path.resolve(src), 'utf8'));
  writeFolder(doc, out).then((r) => {
    console.log('导出完成：' + r.dir);
    console.log('文件 ' + r.files.length + ' 个：' + r.files.join(', '));
    console.log('字符集 ' + r.chars + ' 个非 ASCII 字符，字体源：' + (r.font || '复用缓存'));
  }).catch((e) => {
    console.error('导出失败：' + e.message);
    process.exit(1);
  });
} catch (e) {
  console.error('读取工程失败：' + e.message);
  process.exit(1);
}

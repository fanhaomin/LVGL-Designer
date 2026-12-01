/**
 * worker.js — 后台线程：把工程 JSON 的解析挪出主线程
 *
 * 5.5MB 的工程 JSON.parse 要几百毫秒，全部冻在 UI 线程上就是
 * "读文件时整个界面白屏卡死"。解析 + migrate 放到这里做，
 * 主线程只负责接收结果、铺界面。
 *
 * 注意：file:// 直开页面时浏览器禁止 Worker（安全策略），
 * app.js 里会捕获并退回主线程解析 —— 行为不变，只是少了并行。
 *
 * 模块们都是 (function(global){...})(window) 的写法，worker 里没有
 * window，先把 self 装成 window 再 importScripts。
 */
self.window = self;
importScripts(
  'props.gen.js',
  'manifest.js',
  'ir.js',
  'commands.js',
  'codegen.js'
);

self.onmessage = function (e) {
  var m = e.data || {};
  if (m.type !== 'parse') return;
  try {
    var doc = JSON.parse(m.text);
    doc = self.LV.IR.migrate(doc);
    self.postMessage({ type: 'parsed', id: m.id, doc: doc });
  } catch (err) {
    self.postMessage({ type: 'failed', id: m.id, error: String((err && err.message) || err) });
  }
};

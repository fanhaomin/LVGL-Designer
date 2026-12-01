/**
 * tools/live-diff.js —— 看像素，不看"帧数"
 *
 * 帧数为 0 只说明"没重绘"，不说明"画面没变"；反过来 2 帧也可能只是
 * 滚动条淡出。这里把帧流还原成整帧缓冲，按时刻比对像素差异。
 *
 * 关键：TCP/管道的 chunk 不保证对齐到帧边界，必须留残帧缓冲。
 * （第一版没留，第一个 chunk 从半帧中间断掉之后就永远对不上，
 *  结果是"收到 2MB、解析 0 帧"——排查这种要先怀疑自己的解析器。）
 *
 * 用法：node tools/live-diff.js [x] [y]
 */
'use strict';
const { spawn } = require('child_process');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const X = Number(process.argv[2]) || 480;
const Y = Number(process.argv[3]) || 300;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const proc = spawn(path.join(ROOT, 'sim', 'bin', 'sim.exe'), ['--live', '960', '600'],
    { cwd: ROOT, stdio: ['pipe', 'pipe', 'inherit'] });

  let head = Buffer.alloc(0), rest = Buffer.alloc(0), ready = false;
  let W = 0, H = 0, fb = null;
  let frames = 0;

  proc.stdout.on('data', (chunk) => {
    let buf = rest.length ? Buffer.concat([rest, chunk]) : chunk;
    if (!ready) {
      if (buf.length < 8) { rest = buf; return; }
      W = buf.readUInt16LE(4); H = buf.readUInt16LE(6);
      fb = Buffer.alloc(W * H * 4);
      buf = buf.subarray(8);
      ready = true;
    }
    let off = 0;
    while (buf.length - off >= 9) {
      if (buf[off] !== 0x46) { off++; continue; }
      const x = buf.readUInt16LE(off + 1), y = buf.readUInt16LE(off + 3);
      const w = buf.readUInt16LE(off + 5), h = buf.readUInt16LE(off + 7);
      if (!w || !h || x + w > W || y + h > H) { off++; continue; }
      const need = 9 + w * h * 4;
      if (buf.length - off < need) break;
      for (let row = 0; row < h; row++) {
        buf.copy(fb, ((y + row) * W + x) * 4, off + 9 + row * w * 4, off + 9 + (row + 1) * w * 4);
      }
      off += need;
      frames++;
    }
    rest = Buffer.from(buf.subarray(off));
  });

  const snap = () => Buffer.from(fb);
  const diff = (a, b) => {
    let n = 0;
    for (let i = 0; i < a.length; i += 4) {
      if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) n++;
    }
    return n;
  };

  await sleep(1500);
  const base = snap();
  let ink = 0;
  for (let i = 0; i < base.length; i += 4) if (base[i] + base[i + 1] + base[i + 2] > 24) ink++;
  console.log('首帧：收到 ' + frames + ' 帧，非黑像素 ' + ink);

  proc.stdin.write('M ' + X + ' ' + Y + '\n');
  await sleep(400);
  console.log('移动后差异像素：' + diff(base, snap()));

  proc.stdin.write('D ' + X + ' ' + Y + '\n');
  await sleep(450);
  const pressed = snap();
  console.log('按下后差异像素：' + diff(base, pressed));

  proc.stdin.write('U ' + X + ' ' + Y + '\n');
  await sleep(600);
  const released = snap();
  console.log('抬起后 vs 按下：' + diff(pressed, released));
  console.log('抬起后 vs 初始：' + diff(base, released) + '（理想是 0）');
  console.log('总帧数：' + frames);

  proc.kill();
})();

/**
 * tools/live-probe.js —— 直接和 sim.exe --live 对话，绕过浏览器
 *
 * 把"进程有没有把 release 画出来"和"前端有没有把 release 发出去"分开定位。
 * 用法：node tools/live-probe.js [x] [y]
 */
'use strict';
const { spawn } = require('child_process');
const path = require('path');


const ROOT = path.join(__dirname, '..');
const exe = path.join(ROOT, 'sim', 'bin', 'sim.exe');
const X = Number(process.argv[2]) || 480;
const Y = Number(process.argv[3]) || 300;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const proc = spawn(exe, ['--live', '960', '600'], { cwd: ROOT, stdio: ['pipe', 'pipe', 'pipe'] });
  let head = Buffer.alloc(0);
  let ready = false;
  let frames = 0;
  let idleMark = 0;

  proc.stderr.on('data', (d) => console.log('[err]', d.toString().trim()));
  proc.stdout.on('data', (chunk) => {
    if (!ready) {
      head = Buffer.concat([head, chunk]);
      if (head.length < 8) return;
      console.log('设备就绪：' + head.readUInt16LE(4) + '×' + head.readUInt16LE(6));
      chunk = head.subarray(8);
      head = Buffer.alloc(0);
      ready = true;
    }
    /* 数帧：只扫 'F' 头的合法性，不做完整解析 */
    for (let i = 0; i + 9 < chunk.length; i++) {
      if (chunk[i] !== 0x46) continue;
      const w = chunk[i + 5] | (chunk[i + 6] << 8);
      const h = chunk[i + 7] | (chunk[i + 8] << 8);
      if (w > 0 && w <= 960 && h > 0 && h <= 600) { frames++; i += 8; }
    }
  });

  await sleep(1200);
  const send = (t) => proc.stdin.write(t + ' ' + X + ' ' + Y + '\n');

  idleMark = frames;
  await sleep(600);
  console.log('空闲 600ms 新增帧：', frames - idleMark, '（应该是 0：没变就不该重绘）');

  idleMark = frames;
  send('M');
  await sleep(400);
  console.log('移动指针后新增帧：', frames - idleMark);

  idleMark = frames;
  send('D');
  await sleep(400);
  console.log('按下后新增帧：', frames - idleMark);

  idleMark = frames;
  send('U');
  await sleep(500);
  console.log('抬起后新增帧：', frames - idleMark, '（应该 > 0：画面要回到常态）');

  idleMark = frames;
  await sleep(500);
  console.log('再空闲新增帧：', frames - idleMark);

  proc.kill();
})();

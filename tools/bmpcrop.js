/**
 * bmpcrop.js —— 裁剪 / 放大模拟器输出的 BMP
 *
 *   node tools/bmpcrop.js sim/shot.bmp 340 120 340 130 shots/crop.png 2
 *
 * 为什么不用现成的图像库：模拟器出的是 24 位无压缩 BMP，读它比装一个
 * sharp/ImageMagick 便宜得多，而且这条路在任何机器上都能跑。
 * 输出 PNG 需要 zlib —— Node 自带，顺手就写了。
 */
'use strict';
const fs = require('fs');
const zlib = require('zlib');

const [src, cx, cy, cw, ch, out, scale] = process.argv.slice(2);
if (!src) {
  console.error('用法: node tools/bmpcrop.js <in.bmp> <x> <y> <w> <h> <out.png> [scale]');
  process.exit(1);
}
const S = Number(scale) || 1;

const buf = fs.readFileSync(src);
if (buf.toString('ascii', 0, 2) !== 'BM') throw new Error('不是 BMP');
const off = buf.readUInt32LE(10);
const W = buf.readInt32LE(18);
const H = buf.readInt32LE(22);          // 正数 = 自下而上
const bpp = buf.readUInt16LE(28);
if (bpp !== 24) throw new Error('只支持 24 位 BMP，当前 ' + bpp);

const stride = (W * 3 + 3) & ~3;
const X = Number(cx), Y = Number(cy), CW = Number(cw), CH = Number(ch);

function px(x, y) {
  const row = H > 0 ? (H - 1 - y) : y;
  const i = off + row * stride + x * 3;
  return [buf[i + 2], buf[i + 1], buf[i]];   // BGR -> RGB
}

// ---- PNG 编码（每行前面加 filter 字节 0）
const w = CW * S, h = CH * S;
const raw = Buffer.alloc((w * 3 + 1) * h);
let p = 0;
for (let y = 0; y < h; y++) {
  raw[p++] = 0;
  for (let x = 0; x < w; x++) {
    const c = px(X + Math.floor(x / S), Y + Math.floor(y / S));
    raw[p++] = c[0]; raw[p++] = c[1]; raw[p++] = c[2];
  }
}

function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([len, body, crc]);
}
let TBL = null;
function crc32(b) {
  if (!TBL) {
    TBL = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
      TBL[n] = c;
    }
  }
  let c = -1;
  for (let i = 0; i < b.length; i++) c = TBL[(c ^ b[i]) & 0xFF] ^ (c >>> 8);
  return c ^ -1;
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0))
]);
fs.writeFileSync(out, png);
console.log('-> ' + out + '  ' + w + '×' + h);

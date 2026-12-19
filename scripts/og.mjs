// Generates public/og.png (1200x630) without dependencies: brand panel with an "M" mark.
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
const W = 1200, H = 630;
const px = Buffer.alloc((W * 3 + 1) * H);
const bg = [246, 247, 244], green = [31, 95, 74], light = [227, 239, 233];
const inMark = (x, y) => {
  const cx = 600, cy = 300, s = 9;
  const lx = (x - cx) / s, ly = (y - cy) / s;
  if (Math.abs(lx) > 18 || Math.abs(ly) > 18) return null;
  const r = Math.max(Math.abs(lx), Math.abs(ly));
  const onStroke = (ly > -8 && ly < 8 && (Math.abs(lx + 9) < 1.6 || Math.abs(lx - 9) < 1.6)) || (lx >= -9 && lx <= 9 && Math.abs(ly - (-8 + (9 - Math.abs(lx)) * 0.8)) < 1.6);
  return onStroke ? 'stroke' : r <= 17 ? 'tile' : null;
};
for (let y = 0; y < H; y++) {
  px[y * (W * 3 + 1)] = 0;
  for (let x = 0; x < W; x++) {
    const m = inMark(x, y);
    const band = y > 520 ? light : bg;
    const c = m === 'stroke' ? bg : m === 'tile' ? green : band;
    px.set(c, y * (W * 3 + 1) + 1 + x * 3);
  }
}
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
writeFileSync(new URL('../public/og.png', import.meta.url), Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(px, { level: 9 })), chunk('IEND', Buffer.alloc(0))]));
console.log('wrote public/og.png');

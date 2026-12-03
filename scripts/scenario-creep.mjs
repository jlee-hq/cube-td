import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// prep:   S=3 G=8 node scripts/scenario-creep.mjs prep skeleton   (frames laid out G per row, padded)
// import: node scripts/scenario-creep.mjs import skeleton skeleton-a.png
const [mode, tid, arg] = process.argv.slice(2);
const root = process.cwd();
const dir = join(root, 'art-src', 'scenario');
mkdirSync(join(dir, 'in'), { recursive: true });
const iso = JSON.parse(readFileSync(join(root, 'public', 'sprites', 'iso', 'iso.json'), 'utf8'));
const t = iso.creeps[tid]; const S = Number(process.env.S ?? 3), G = Number(process.env.G ?? t.cols), n = t.cols * t.rows;
const PAD = 20;
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--remote-debugging-port=9349', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'cdp-'))}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws;
for (let i = 0; i < 60; i++) { try { const l = await (await fetch('http://127.0.0.1:9349/json')).json(); const p = l.find((x) => x.type === 'page'); if (p) { ws = new WebSocket(p.webSocketDebuggerUrl); break; } } catch {} await sleep(250); }
await new Promise((r) => ws.addEventListener('open', r));
let id = 0;
const pending = new Map();
ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } });
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const run = async (expr) => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result.result.value;
const dataUrl = (file, mime) => `data:${mime};base64,${readFileSync(file).toString('base64')}`;

if (mode === 'prep') {
  const src = join(root, 'art-src', 'scenario', 'orig', t.file);
  const res = JSON.parse(await run(`new Promise((ok) => { const i = new Image(); i.onload = () => {
    const fw = ${t.w}, fh = ${t.h}, cw = fw * ${S} + ${PAD} * 2, ch = fh * ${S} + ${PAD} * 2, rows = Math.ceil(${n} / ${G});
    const W = Math.ceil(cw * ${G} / 16) * 16, H = Math.ceil(ch * rows / 16) * 16;
    const g = document.createElement('canvas'); g.width = W; g.height = H; const gx = g.getContext('2d');
    gx.fillStyle = '#e6e6e6'; gx.fillRect(0, 0, W, H); gx.imageSmoothingQuality = 'high';
    for (let f = 0; f < ${n}; f++) { const sx = (f % ${t.cols}) * fw, sy = Math.floor(f / ${t.cols}) * fh; const cx = (f % ${G}) * cw, cy = Math.floor(f / ${G}) * ch; gx.drawImage(i, sx, sy, fw, fh, cx + ${PAD}, cy + ${PAD}, fw * ${S}, fh * ${S}); }
    ok(JSON.stringify({ url: g.toDataURL('image/png'), meta: { cw, ch, W, H, S: ${S}, pad: ${PAD}, G: ${G} } }));
  }; i.src = '${dataUrl(src, 'image/webp')}'; })`));
  writeFileSync(join(dir, 'in', `creep-${tid}.png`), Buffer.from(res.url.split(',')[1], 'base64'));
  writeFileSync(join(dir, 'in', `creep-${tid}.json`), JSON.stringify(res.meta));
  console.log(tid, res.meta);
} else {
  const m = JSON.parse(readFileSync(join(dir, 'in', `creep-${tid}.json`), 'utf8'));
  const url = await run(`new Promise((ok) => { const i = new Image(); i.onload = () => {
    const kx = i.width / ${m.W}, ky = i.height / ${m.H}; const fw = ${t.w}, fh = ${t.h};
    const c = document.createElement('canvas'); c.width = fw * ${t.cols}; c.height = fh * ${t.rows}; const x = c.getContext('2d'); x.imageSmoothingQuality = 'high';
    for (let f = 0; f < ${n}; f++) { const cx = (f % ${m.G}) * ${m.cw}, cy = Math.floor(f / ${m.G}) * ${m.ch};
      x.drawImage(i, (cx + ${m.pad}) * kx, (cy + ${m.pad}) * ky, fw * ${m.S} * kx, fh * ${m.S} * ky, (f % ${t.cols}) * fw, Math.floor(f / ${t.cols}) * fh, fw, fh); }
    ok(c.toDataURL('image/webp', 0.9)); }; i.src = '${dataUrl(join(dir, 'out', arg), 'image/png')}'; })`);
  writeFileSync(join(root, 'public', 'sprites', 'iso', t.file), Buffer.from(url.split(',')[1], 'base64'));
  console.log(tid, '->', t.file);
}
ws.close();
chrome.kill();

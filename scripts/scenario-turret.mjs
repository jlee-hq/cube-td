import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// prep:   node scripts/scenario-turret.mjs prep oC33 [srcSheet]
// import: node scripts/scenario-turret.mjs import oC33 oC33-turret-a.png
const [mode, tid, arg] = process.argv.slice(2);
const root = process.cwd();
const dir = join(root, 'art-src', 'scenario');
mkdirSync(join(dir, 'in'), { recursive: true });
const iso = JSON.parse(readFileSync(join(root, 'public', 'sprites', 'iso', 'iso.json'), 'utf8'));
const t = iso.towers[tid].turret;
const SCALE = 3, PAD = 24, GRID = 4;
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--remote-debugging-port=9344', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'cdp-'))}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws;
for (let i = 0; i < 60; i++) { try { const l = await (await fetch('http://127.0.0.1:9344/json')).json(); const p = l.find((x) => x.type === 'page'); if (p) { ws = new WebSocket(p.webSocketDebuggerUrl); break; } } catch {} await sleep(250); }
await new Promise((r) => ws.addEventListener('open', r));
let id = 0;
const pending = new Map();
ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } });
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const run = async (expr) => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result.result.value;
const dataUrl = (file, mime) => `data:${mime};base64,${readFileSync(file).toString('base64')}`;

if (mode === 'prep') {
  const src = arg ?? join(root, 'public', 'sprites', 'iso', t.file);
  const res = JSON.parse(await run(`new Promise((ok) => { const i = new Image(); i.onload = () => {
    const fw = ${t.w}, fh = ${t.h}, n = ${t.cols};
    const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const x = c.getContext('2d'); x.drawImage(i, 0, 0);
    const d = x.getImageData(0, 0, c.width, c.height).data;
    let x0 = fw, y0 = fh, x1 = 0, y1 = 0;
    for (let f = 0; f < n; f++) for (let y = 0; y < fh; y++) for (let xx = 0; xx < fw; xx++) if (d[(y * c.width + f * fw + xx) * 4 + 3] > 8) { x0 = Math.min(x0, xx); y0 = Math.min(y0, y); x1 = Math.max(x1, xx); y1 = Math.max(y1, y); }
    x0 = Math.max(0, x0 - 4); y0 = Math.max(0, y0 - 4); x1 = Math.min(fw - 1, x1 + 4); y1 = Math.min(fh - 1, y1 + 4);
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1, cw = bw * ${SCALE} + ${PAD} * 2, ch = bh * ${SCALE} + ${PAD} * 2;
    const W = Math.ceil(cw * ${GRID} / 16) * 16, H = Math.ceil(ch * ${GRID} / 16) * 16;
    const g = document.createElement('canvas'); g.width = W; g.height = H; const gx = g.getContext('2d');
    gx.fillStyle = '#e6e6e6'; gx.fillRect(0, 0, W, H); gx.imageSmoothingQuality = 'high';
    for (let f = 0; f < n; f++) { const cx = (f % ${GRID}) * cw, cy = Math.floor(f / ${GRID}) * ch; gx.drawImage(i, f * fw + x0, y0, bw, bh, cx + ${PAD}, cy + ${PAD}, bw * ${SCALE}, bh * ${SCALE}); }
    ok(JSON.stringify({ url: g.toDataURL('image/png'), meta: { x0, y0, bw, bh, cw, ch, W, H, scale: ${SCALE}, pad: ${PAD}, grid: ${GRID} } }));
  }; i.src = '${dataUrl(src, 'image/webp')}'; })`));
  writeFileSync(join(dir, 'in', `${tid}-turret.png`), Buffer.from(res.url.split(',')[1], 'base64'));
  writeFileSync(join(dir, 'in', `${tid}-turret.json`), JSON.stringify(res.meta));
  console.log(tid, res.meta);
} else {
  const m = JSON.parse(readFileSync(join(dir, 'in', `${tid}-turret.json`), 'utf8'));
  const url = await run(`new Promise((ok) => { const i = new Image(); i.onload = () => {
    const k = i.width / ${m.W}; const n = ${t.cols};
    const c = document.createElement('canvas'); c.width = ${t.w} * n; c.height = ${t.h}; const x = c.getContext('2d'); x.imageSmoothingQuality = 'high';
    for (let f = 0; f < n; f++) { const cx = (f % ${m.grid}) * ${m.cw}, cy = Math.floor(f / ${m.grid}) * ${m.ch};
      x.drawImage(i, (cx + ${m.pad}) * k, (cy + ${m.pad}) * k, ${m.bw * m.scale} * k, ${m.bh * m.scale} * k, f * ${t.w} + ${m.x0}, ${m.y0}, ${m.bw}, ${m.bh}); }
    ok(c.toDataURL('image/webp', 0.9)); }; i.src = '${dataUrl(join(dir, 'out', arg), 'image/png')}'; })`);
  writeFileSync(join(root, 'public', 'sprites', 'iso', t.file), Buffer.from(url.split(',')[1], 'base64'));
  console.log(tid, '->', t.file);
}
ws.close();
chrome.kill();

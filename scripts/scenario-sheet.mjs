import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// prep:   node scripts/scenario-sheet.mjs prep <name> <id> <id> ...   -> art-src/scenario/in/<name>.png (+ .json)
// import: node scripts/scenario-sheet.mjs import <name> <generated.png>  -> fits each cell back onto the original footprint
const [mode, name, ...rest] = process.argv.slice(2);
const root = process.cwd();
const dir = join(root, 'art-src', 'scenario');
mkdirSync(join(dir, 'in'), { recursive: true });
const iso = JSON.parse(readFileSync(join(root, 'public', 'sprites', 'iso', 'iso.json'), 'utf8'));
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--remote-debugging-port=9346', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'cdp-'))}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws;
for (let i = 0; i < 60; i++) { try { const l = await (await fetch('http://127.0.0.1:9346/json')).json(); const p = l.find((x) => x.type === 'page'); if (p) { ws = new WebSocket(p.webSocketDebuggerUrl); break; } } catch {} await sleep(250); }
await new Promise((r) => ws.addEventListener('open', r));
let id = 0;
const pending = new Map();
ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } });
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const run = async (expr) => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result.result.value;
const b64 = (f) => readFileSync(f).toString('base64');
const helpers = `
  const load = (src) => new Promise((r) => { const i = new Image(); i.onload = () => r(i); i.src = src; });
  const box = (img, th, sx = 0, sy = 0, sw = img.width, sh = img.height) => { const c = document.createElement('canvas'); c.width = sw; c.height = sh; const x = c.getContext('2d'); x.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh); const d = x.getImageData(0, 0, sw, sh).data; let x0 = sw, y0 = sh, x1 = 0, y1 = 0; for (let y = 0; y < sh; y++) for (let i = 0; i < sw; i++) if (d[(y * sw + i) * 4 + 3] > th) { x0 = Math.min(x0, i); x1 = Math.max(x1, i); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } return [x0, y0, x1 + 1, y1 + 1]; };`;

if (mode === 'prep') {
  const ids = rest;
  const origs = ids.map((t) => `'data:image/webp;base64,${b64(join(dir, 'orig', `tower-${t}.webp`))}'`).join(',');
  const res = JSON.parse(await run(`new Promise(async (ok) => { ${helpers}
    const imgs = await Promise.all([${origs}].map(load));
    const boxes = imgs.map((i) => box(i, 200));
    const S = 3, P = 28, n = imgs.length, cols = Math.min(n, ${process.env.COLS ?? 5}), rows = Math.ceil(n / cols);
    const cw = Math.max(...boxes.map((b) => b[2] - b[0])) * S + P * 2, ch = Math.max(...boxes.map((b) => b[3] - b[1])) * S + P * 2;
    const W = Math.ceil(cw * cols / 16) * 16, H = Math.ceil(ch * rows / 16) * 16;
    const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d');
    x.fillStyle = '#e6e6e6'; x.fillRect(0, 0, W, H); x.imageSmoothingQuality = 'high';
    const cells = imgs.map((img, k) => { const b = boxes[k]; const w = (b[2] - b[0]) * S, h = (b[3] - b[1]) * S; const cx = (k % cols) * cw, cy = Math.floor(k / cols) * ch; const dx = cx + (cw - w) / 2, dy = cy + ch - P - h; x.drawImage(img, b[0], b[1], b[2] - b[0], b[3] - b[1], dx, dy, w, h); return { cx, cy }; });
    ok(JSON.stringify({ url: c.toDataURL('image/png'), meta: { ids: ${JSON.stringify(ids)}, cw, ch, W, H, cols, cells } }));
  })`));
  writeFileSync(join(dir, 'in', `${name}.png`), Buffer.from(res.url.split(',')[1], 'base64'));
  writeFileSync(join(dir, 'in', `${name}.json`), JSON.stringify(res.meta));
  console.log(name, res.meta.W, res.meta.H, res.meta.ids.join(','));
} else {
  const m = JSON.parse(readFileSync(join(dir, 'in', `${name}.json`), 'utf8'));
  const gen = b64(join(dir, 'out', rest[0]));
  for (const [k, tid] of m.ids.entries()) {
    const b = iso.towers[tid].base;
    const url = await run(`new Promise(async (ok) => { ${helpers}
      const gen = await load('data:image/png;base64,${gen}'); const src = await load('data:image/webp;base64,${b64(join(dir, 'orig', `tower-${tid}.webp`))}');
      const s = gen.width / ${m.W}, sy = gen.height / ${m.H}; const cell = ${JSON.stringify(m.cells[k])};
      const g = box(gen, 40, cell.cx * s, cell.cy * sy, ${m.cw} * s, ${m.ch} * sy); const o = box(src, 200);
      const k = (o[2] - o[0]) / (g[2] - g[0]); const w = (g[2] - g[0]) * k, h = (g[3] - g[1]) * k;
      const c = document.createElement('canvas'); c.width = ${b.w}; c.height = ${b.h}; const x = c.getContext('2d'); x.imageSmoothingQuality = 'high';
      x.drawImage(gen, cell.cx * s + g[0], cell.cy * sy + g[1], g[2] - g[0], g[3] - g[1], (o[0] + o[2]) / 2 - w / 2, o[3] - h, w, h);
      ok(c.toDataURL('image/webp', 0.9)); })`);
    writeFileSync(join(root, 'public', 'sprites', 'iso', b.file), Buffer.from(url.split(',')[1], 'base64'));
    console.log(tid, '->', b.file);
  }
}
ws.close();
chrome.kill();

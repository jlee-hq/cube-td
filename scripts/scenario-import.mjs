import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Usage: node scripts/scenario-import.mjs oC33=oC33-b.png oC36=oC36-a.png ...
const pairs = process.argv.slice(2).map((a) => a.split('='));
const root = process.cwd();
const frames = JSON.parse(readFileSync(join(root, 'art-src', 'scenario', 'in', 'frames.json'), 'utf8'));
const iso = JSON.parse(readFileSync(join(root, 'public', 'sprites', 'iso', 'iso.json'), 'utf8'));
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--remote-debugging-port=9343', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'cdp-'))}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws;
for (let i = 0; i < 60; i++) { try { const l = await (await fetch('http://127.0.0.1:9343/json')).json(); const p = l.find((x) => x.type === 'page'); if (p) { ws = new WebSocket(p.webSocketDebuggerUrl); break; } } catch {} await sleep(250); }
await new Promise((r) => ws.addEventListener('open', r));
let id = 0;
const pending = new Map();
ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } });
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await send('Page.navigate', { url: 'about:blank' });
for (const [tid, file] of pairs) {
  const f = frames[tid];
  const data = readFileSync(join(root, 'art-src', 'scenario', 'out', file)).toString('base64');
  const orig = readFileSync(join(root, 'art-src', 'scenario', 'orig', `tower-${tid}.webp`)).toString('base64');
  const expr = `new Promise((ok) => {
    const load = (src) => new Promise((r) => { const i = new Image(); i.onload = () => r(i); i.src = src; });
    const box = (img, th) => { const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const x = c.getContext('2d'); x.drawImage(img, 0, 0); const d = x.getImageData(0, 0, c.width, c.height).data; let x0 = c.width, y0 = c.height, x1 = 0, y1 = 0; for (let y = 0; y < c.height; y++) for (let i = 0; i < c.width; i++) if (d[(y * c.width + i) * 4 + 3] > th) { x0 = Math.min(x0, i); x1 = Math.max(x1, i); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } return [x0, y0, x1 + 1, y1 + 1]; };
    Promise.all([load('data:image/png;base64,${data}'), load('data:image/webp;base64,${orig}')]).then(([gen, src]) => {
      const g = box(gen, 40), o = box(src, 200);
      const k = (o[2] - o[0]) / (g[2] - g[0]);
      const w = (g[2] - g[0]) * k, h = (g[3] - g[1]) * k;
      const c = document.createElement('canvas'); c.width = ${f.w}; c.height = ${f.h}; const x = c.getContext('2d'); x.imageSmoothingQuality = 'high';
      x.drawImage(gen, g[0], g[1], g[2] - g[0], g[3] - g[1], (o[0] + o[2]) / 2 - w / 2, o[3] - h, w, h);
      ok(c.toDataURL('image/webp', 0.9));
    });
  })`;
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  const out = iso.towers[tid].base.file;
  writeFileSync(join(root, 'public', 'sprites', 'iso', out), Buffer.from(r.result.result.value.split(',')[1], 'base64'));
  console.log(tid, '->', out);
}
ws.close();
chrome.kill();

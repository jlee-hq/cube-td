import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// node scripts/scenario-proj.mjs <generated.png>
// Cuts a 4x3 projectile/effect sheet (art-src/scenario/out) into public/sprites/iso/{proj,fx}-*.webp and records them in iso.json `paint`.
const ITEMS = [
  ['proj:arrow', 96], ['proj:bolt', 96], ['proj:rock', 56], ['proj:shell', 48],
  ['proj:bullet', 40], ['proj:shard', 80], ['proj:fireball', 96], ['proj:orb', 64],
  ['fx:spark', 48], ['fx:puff', 64], ['fx:coin', 48], ['fx:ring', 128],
];
const root = process.cwd();
const isoDir = join(root, 'public', 'sprites', 'iso');
const src = readFileSync(join(root, 'art-src', 'scenario', 'out', process.argv[2])).toString('base64');
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--remote-debugging-port=9365', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'cdp-'))}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws;
for (let i = 0; i < 60; i++) { try { const l = await (await fetch('http://127.0.0.1:9365/json')).json(); const p = l.find((q) => q.type === 'page'); if (p) { ws = new WebSocket(p.webSocketDebuggerUrl); break; } } catch {} await sleep(250); }
await new Promise((r) => ws.addEventListener('open', r));
let id = 0; const pending = new Map();
ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } });
const run = (expression) => new Promise((r) => { const i = ++id; pending.set(i, (d) => r(d.result.result.value ?? JSON.stringify(d.result))); ws.send(JSON.stringify({ id: i, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } })); });
const out = JSON.parse(await run(`new Promise((ok) => { const i = new Image(); i.onload = () => {
  const items = ${JSON.stringify(ITEMS)}, cw = i.width / 4, ch = i.height / 3, res = [];
  const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const x = c.getContext('2d'); x.drawImage(i, 0, 0);
  const d = x.getImageData(0, 0, c.width, c.height).data;
  items.forEach(([key, size], k) => {
    const cx = (k % 4) * cw, cy = Math.floor(k / 4) * ch; let x0 = 1e9, y0 = 1e9, x1 = 0, y1 = 0;
    for (let y = cy; y < cy + ch; y++) for (let q = cx; q < cx + cw; q++) if (d[(y * c.width + q) * 4 + 3] > 16) { x0 = Math.min(x0, q); x1 = Math.max(x1, q); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const w = x1 - x0 + 1, h = y1 - y0 + 1, s = size / Math.max(w, h);
    const o = document.createElement('canvas'); o.width = Math.max(1, Math.round(w * s)); o.height = Math.max(1, Math.round(h * s));
    const ox = o.getContext('2d'); ox.imageSmoothingQuality = 'high'; ox.drawImage(i, x0, y0, w, h, 0, 0, o.width, o.height);
    res.push([key, o.toDataURL('image/webp', 0.92)]);
  });
  ok(JSON.stringify(res)); }; i.src = 'data:image/png;base64,${src}'; })`));
const iso = JSON.parse(readFileSync(join(isoDir, 'iso.json'), 'utf8'));
iso.paint = {};
for (const [key, url] of out) {
  const file = `${key.replace(':', '-')}.webp`;
  writeFileSync(join(isoDir, file), Buffer.from(url.split(',')[1], 'base64'));
  iso.paint[key] = file;
  console.log(key, '->', file);
}
writeFileSync(join(isoDir, 'iso.json'), JSON.stringify(iso, null, 1));
ws.close(); chrome.kill(); process.exit(0);

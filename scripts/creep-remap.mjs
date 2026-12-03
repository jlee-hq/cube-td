import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// node scripts/creep-remap.mjs <model> <D>,<DL>,<L>,<UL>,<U>
// Repaints don't keep the guide's 8 headings, so pick (by eye, e.g. with a row contact sheet) the sheet rows that
// actually face down, down-left, left, up-left and up. This rebuilds the sheet in game order (row = Phaser dir:
// 0 right, 1 down-right, 2 down, 3 down-left, 4 left, 5 up-left, 6 up, 7 up-right), mirroring the left-facing rows
// for the right-facing ones about the anchor, and widens frames so the anchor sits in the middle.
const [model, spec] = process.argv.slice(2);
const [D, DL, L, UL, U] = spec.split(',').map(Number);
const table = [[L, true], [DL, true], [D, false], [DL, false], [L, false], [UL, false], [U, false], [UL, true]];
const root = process.cwd();
const isoDir = join(root, 'public', 'sprites', 'iso');
const iso = JSON.parse(readFileSync(join(isoDir, 'iso.json'), 'utf8'));
const m = iso.creeps[model];
const half = Math.ceil(Math.max(m.ax, m.w - m.ax));
const W = half * 2;
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--remote-debugging-port=9368', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'cdp-'))}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws;
for (let i = 0; i < 60; i++) { try { const l = await (await fetch('http://127.0.0.1:9368/json')).json(); const p = l.find((q) => q.type === 'page'); if (p) { ws = new WebSocket(p.webSocketDebuggerUrl); break; } } catch {} await sleep(250); }
await new Promise((r) => ws.addEventListener('open', r));
let id = 0; const pending = new Map();
ws.addEventListener('message', (e) => { const d = JSON.parse(e.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } });
const run = (expression) => new Promise((r) => { const i = ++id; pending.set(i, (d) => r(d.result.result.value ?? JSON.stringify(d.result))); ws.send(JSON.stringify({ id: i, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } })); });
const url = await run(`new Promise((ok) => { const i = new Image(); i.onload = () => {
  const m = ${JSON.stringify(m)}, table = ${JSON.stringify(table)}, W = ${W}, half = ${half};
  const c = document.createElement('canvas'); c.width = W * m.cols; c.height = m.h * 8; const x = c.getContext('2d');
  table.forEach(([row, flip], dir) => { for (let f = 0; f < m.cols; f++) {
    x.save();
    if (flip) { x.translate((f + 1) * W, 0); x.scale(-1, 1); } else x.translate(f * W, 0);
    x.drawImage(i, f * m.w, row * m.h, m.w, m.h, half - m.ax, dir * m.h, m.w, m.h);
    x.restore();
  } });
  ok(c.toDataURL('image/webp', 0.9)); }; i.src = 'data:image/webp;base64,${readFileSync(join(isoDir, m.file)).toString('base64')}'; })`);
writeFileSync(join(isoDir, m.file), Buffer.from(url.split(',')[1], 'base64'));
iso.creeps[model] = { ...m, w: W, ax: half, rows: 8 };
writeFileSync(join(isoDir, 'iso.json'), JSON.stringify(iso, null, 1));
console.log(model, 'remapped', spec, 'frame', W, 'x', m.h);
ws.close(); chrome.kill(); process.exit(0);

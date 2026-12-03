import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// node scripts/creep-pose.mjs <model> <gait> [col]
// AI repaints don't produce a coherent walk cycle (the frames are the same pose with jitter), so keep one pose per
// direction (column `col`, default 0) and let Phaser animate the gait procedurally (`gait`: walk | roll).
const [model, gait, colArg] = process.argv.slice(2);
const col = Number(colArg ?? 0);
const root = process.cwd();
const isoDir = join(root, 'public', 'sprites', 'iso');
const iso = JSON.parse(readFileSync(join(isoDir, 'iso.json'), 'utf8'));
const m = iso.creeps[model];
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--remote-debugging-port=9369', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'cdp-'))}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws;
for (let i = 0; i < 60; i++) { try { const l = await (await fetch('http://127.0.0.1:9369/json')).json(); const p = l.find((q) => q.type === 'page'); if (p) { ws = new WebSocket(p.webSocketDebuggerUrl); break; } } catch {} await sleep(250); }
await new Promise((r) => ws.addEventListener('open', r));
let id = 0; const pending = new Map();
ws.addEventListener('message', (e) => { const d = JSON.parse(e.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } });
const run = (expression) => new Promise((r) => { const i = ++id; pending.set(i, (d) => r(d.result.result.value ?? JSON.stringify(d.result))); ws.send(JSON.stringify({ id: i, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } })); });
const url = await run(`new Promise((ok) => { const i = new Image(); i.onload = () => {
  const m = ${JSON.stringify(m)};
  const c = document.createElement('canvas'); c.width = m.w; c.height = m.h * m.rows; const x = c.getContext('2d');
  for (let r = 0; r < m.rows; r++) x.drawImage(i, ${col} * m.w, r * m.h, m.w, m.h, 0, r * m.h, m.w, m.h);
  ok(c.toDataURL('image/webp', 0.9)); }; i.src = 'data:image/webp;base64,${readFileSync(join(isoDir, m.file)).toString('base64')}'; })`);
writeFileSync(join(isoDir, m.file), Buffer.from(url.split(',')[1], 'base64'));
iso.creeps[model] = { ...m, cols: 1, fps: 0, gait };
writeFileSync(join(isoDir, 'iso.json'), JSON.stringify(iso, null, 1));
console.log(model, `kept column ${col}, gait ${gait}`);
ws.close(); chrome.kill(); process.exit(0);

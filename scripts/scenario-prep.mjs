import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ids = (process.env.IDS ?? 'oC33,oC36,oC08,oC39,oC01').split(',');
const SCALE = 4, PAD = 32;
const outDir = join(process.cwd(), 'art-src', 'scenario', 'in');
mkdirSync(outDir, { recursive: true });
const iso = JSON.parse(readFileSync(join(process.cwd(), 'public', 'sprites', 'iso', 'iso.json'), 'utf8'));
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--remote-debugging-port=9342', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'cdp-'))}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws;
for (let i = 0; i < 60; i++) { try { const l = await (await fetch('http://127.0.0.1:9342/json')).json(); const p = l.find((x) => x.type === 'page'); if (p) { ws = new WebSocket(p.webSocketDebuggerUrl); break; } } catch {} await sleep(250); }
await new Promise((r) => ws.addEventListener('open', r));
let id = 0;
const pending = new Map();
ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } });
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await send('Page.navigate', { url: 'http://localhost:5199/dev/render.html' });
await sleep(1500);
const frames = {};
for (const tid of ids) {
  const b = iso.towers[tid].base;
  const W = Math.ceil((b.w * SCALE + PAD * 2) / 16) * 16, H = Math.ceil((b.h * SCALE + PAD * 2) / 16) * 16;
  const expr = `new Promise((ok) => { const i = new Image(); i.onload = () => { const c = document.createElement('canvas'); c.width = ${W}; c.height = ${H}; const x = c.getContext('2d'); x.fillStyle = '#e6e6e6'; x.fillRect(0, 0, ${W}, ${H}); x.imageSmoothingQuality = 'high'; x.drawImage(i, ${PAD}, ${PAD}, ${b.w * SCALE}, ${b.h * SCALE}); ok(c.toDataURL('image/png')); }; i.src = '/sprites/iso/${b.file}'; })`;
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  writeFileSync(join(outDir, `${tid}.png`), Buffer.from(r.result.result.value.split(',')[1], 'base64'));
  frames[tid] = { W, H, pad: PAD, scale: SCALE, w: b.w, h: b.h };
  console.log(tid, W, H);
}
writeFileSync(join(outDir, 'frames.json'), JSON.stringify(frames, null, 1));
ws.close();
chrome.kill();

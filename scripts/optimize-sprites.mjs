import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--remote-debugging-port=9341', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'cdp-'))}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws;
for (let i = 0; i < 60; i++) { try { const l = await (await fetch('http://127.0.0.1:9341/json')).json(); const p = l.find((x) => x.type === 'page'); if (p) { ws = new WebSocket(p.webSocketDebuggerUrl); break; } } catch {} await sleep(250); }
await new Promise((r) => ws.addEventListener('open', r));
let id = 0;
const pending = new Map();
ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } if (d.method === 'Runtime.exceptionThrown') console.error('EXC', JSON.stringify(d.params.exceptionDetails).slice(0, 600)); });
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await send('Runtime.enable');
await send('Page.navigate', { url: 'http://localhost:5199/dev/render.html' });
await sleep(1500);
const dir = join(process.cwd(), 'public', 'sprites', 'iso');
const { readdirSync, readFileSync, unlinkSync, statSync } = await import('node:fs');
const manifest = JSON.parse(readFileSync(join(dir, 'iso.json'), 'utf8'));
const conv = async (file, scale) => {
  const expr = `new Promise((ok) => { const i = new Image(); i.onload = () => { const c = document.createElement('canvas'); c.width = Math.round(i.width * ${scale}); c.height = Math.round(i.height * ${scale}); c.getContext('2d').drawImage(i, 0, 0, c.width, c.height); ok(c.toDataURL('image/webp', 0.88)); }; i.src = '/sprites/iso/${file}?t=' + Date.now(); })`;
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  return Buffer.from(r.result.result.value.split(',')[1], 'base64');
};
let before = 0, after = 0;
const fix = async (meta, half) => {
  if (!meta || !meta.file.endsWith('.png')) return;
  const png = meta.file;
  before += statSync(join(dir, png)).size;
  const webp = png.replace(/\.png$/, '.webp');
  const buf = await conv(png, 1);
  writeFileSync(join(dir, webp), buf);
  after += buf.length;
  if (half) {
    const hb = await conv(png, 0.5);
    const hf = png.replace(/\.png$/, '@half.webp');
    writeFileSync(join(dir, hf), hb);
    meta.half = hf;
  }
  meta.file = webp;
  unlinkSync(join(dir, png));
};
for (const t of Object.values(manifest.towers)) { await fix(t.base); await fix(t.turret); }
for (const k of ['creeps', 'ammo']) for (const v of Object.values(manifest[k])) await fix(v);
for (const v of Object.values(manifest.maps)) await fix(v, true);
writeFileSync(join(dir, 'iso.json'), JSON.stringify(manifest, null, 1));
console.log(`png ${(before / 1e6).toFixed(1)} MB -> webp ${(after / 1e6).toFixed(1)} MB; files left:`, readdirSync(dir).filter((f) => f.endsWith('.png')).length, 'png');
ws.close(); chrome.kill(); process.exit(0);

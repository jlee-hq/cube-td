import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const url = process.argv[2] ?? 'http://localhost:5199/dev/render.html';
const outDir = join(process.cwd(), 'public', 'sprites', 'iso');
// The shipped sheets are painted Scenario art; a render would overwrite them with the 3D look.
if (existsSync(join(outDir, 'iso.json')) && JSON.parse(readFileSync(join(outDir, 'iso.json'), 'utf8')).paint && process.env.FORCE !== '1') {
  console.error('public/sprites/iso holds painted Scenario art; rendering would overwrite it. Re-run with FORCE=1 to render anyway.');
  process.exit(1);
}
const PPU = { tower: 64, creep: 64, ammo: 48, map: { solo: 56 } };
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--remote-debugging-port=9340', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'cdp-'))}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws;
for (let i = 0; i < 60; i++) { try { const l = await (await fetch('http://127.0.0.1:9340/json')).json(); const p = l.find((x) => x.type === 'page'); if (p) { ws = new WebSocket(p.webSocketDebuggerUrl); break; } } catch {} await sleep(250); }
await new Promise((r) => ws.addEventListener('open', r));
let id = 0;
const pending = new Map();
ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } if (d.method === 'Runtime.exceptionThrown') console.error('EXC', JSON.stringify(d.params.exceptionDetails).slice(0, 600)); });
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await send('Runtime.enable');
await send('Page.navigate', { url });
for (let i = 0; i < 100; i++) { const r = await send('Runtime.evaluate', { expression: 'typeof window.renderAll', returnByValue: true }); if (r.result?.result?.value === 'function') break; await sleep(300); }
const t = Date.now();
const res = await send('Runtime.evaluate', { expression: `renderAll(${JSON.stringify(PPU)}).then((o) => JSON.stringify(o))`, awaitPromise: true, returnByValue: true });
if (res.result?.exceptionDetails || !res.result?.result?.value) { console.error('render failed', JSON.stringify(res).slice(0, 1500)); chrome.kill(); process.exit(1); }
const data = JSON.parse(res.result.result.value);
mkdirSync(outDir, { recursive: true });
let files = 0;
const save = (name, sheet) => {
  if (!sheet) return undefined;
  writeFileSync(join(outDir, name), Buffer.from(sheet.url.split(',')[1], 'base64'));
  files++;
  const { url: _u, ...meta } = sheet;
  return { file: name, ...meta };
};
const manifest = { ppu: data.ppu, creepLook: data.creepLook, towers: {}, creeps: {}, ammo: {}, maps: {} };
for (const [k, v] of Object.entries(data.towers)) manifest.towers[k] = { base: save(`tower-${k}.png`, v.base), turret: save(`turret-${k}.png`, v.turret) };
for (const [k, v] of Object.entries(data.creeps)) manifest.creeps[k] = save(`creep-${k}.png`, v);
for (const [k, v] of Object.entries(data.ammo)) manifest.ammo[k] = save(`${k}.png`, v);
for (const [k, v] of Object.entries(data.maps)) manifest.maps[k] = save(`map-${k}.png`, v);
writeFileSync(join(outDir, 'iso.json'), JSON.stringify(manifest, null, 1));
console.log(`wrote ${files} sprite sheets + iso.json in ${((Date.now() - t) / 1000).toFixed(1)}s`);
ws.close();
chrome.kill();
process.exit(0);

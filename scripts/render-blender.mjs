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
const spec = await send('Runtime.evaluate', { expression: `exportSpec(${JSON.stringify(PPU)}).then((o) => JSON.stringify(o))`, awaitPromise: true, returnByValue: true });
ws.close();
chrome.kill();
if (!spec.result?.result?.value) { console.error('spec failed', JSON.stringify(spec).slice(0, 800)); process.exit(1); }
const specPath = join(tmpdir(), 'cube-td-spec.json');
writeFileSync(specPath, spec.result.result.value);
const BLENDER = process.env.BLENDER ?? 'D:/Users/joslee/tools/blender-5.2.3-windows-x64/blender.exe';
mkdirSync(outDir, { recursive: true });
const t = Date.now();
await new Promise((ok, fail) => {
  const b = spawn(BLENDER, ['-b', '--factory-startup', '-P', join('scripts', 'blender_render.py'), '--', specPath, outDir, join(process.cwd(), 'art-src')], { stdio: ['ignore', 'pipe', 'pipe'] });
  b.stdout.on('data', (d) => { for (const line of String(d).split('\n')) if (/^(tower|creep|map|DONE|Error|Traceback)/.test(line)) console.log(line.trim()); });
  b.stderr.on('data', (d) => process.stderr.write(d));
  b.on('exit', (code) => (code === 0 ? ok() : fail(new Error(`blender exited ${code}`))));
});
const meta = JSON.parse(readFileSync(join(outDir, '_blender_meta.json'), 'utf8'));
const prev = JSON.parse(readFileSync(join(outDir, 'iso.json'), 'utf8'));
const data = JSON.parse(spec.result.result.value);
const merged = { ppu: data.ppu, creepLook: data.creepLook, towers: { ...prev.towers, ...meta.towers }, creeps: { ...prev.creeps, ...meta.creeps }, ammo: { ...prev.ammo, ...meta.ammo }, maps: { ...prev.maps, ...meta.maps } };
writeFileSync(join(outDir, 'iso.json'), JSON.stringify(merged, null, 1));
console.log(`blender render done in ${((Date.now() - t) / 1000).toFixed(0)}s`);
process.exit(0);

import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// node scripts/creep-pose.mjs <model> <gait> [col]
// AI repaints don't produce a coherent walk cycle (the frames are the same pose with jitter), so keep one pose per
// direction (column `col`, default 0) and let Phaser animate the gait procedurally (`gait`: walk | roll | fly).
// `node scripts/creep-pose.mjs <model> clean all` keeps every frame (painted walk cycles) and only removes specks.
const [model, gait, colArg] = process.argv.slice(2);
const all = colArg === 'all';
const col = all ? 0 : Number(colArg ?? 0);
const keep = all ? m0().cols : 1;
function m0() { return JSON.parse(readFileSync(join(process.cwd(), 'public', 'sprites', 'iso', 'iso.json'), 'utf8')).creeps[process.argv[2]]; }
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
  const K = ${keep};
  const c = document.createElement('canvas'); c.width = m.w * K; c.height = m.h * m.rows; const x = c.getContext('2d');
  for (let r = 0; r < m.rows; r++) for (let k = 0; k < K; k++) x.drawImage(i, (K > 1 ? k : ${col}) * m.w, r * m.h, m.w, m.h, k * m.w, r * m.h, m.w, m.h);
  // Drop detached specks (bits of neighbouring cells picked up by the import); keep blobs >= 4% of the frame's largest.
  const img = x.getImageData(0, 0, c.width, c.height), d = img.data, W = c.width;
  for (let fr = 0; fr < m.rows * K; fr++) {
    const r = Math.floor(fr / K), ox = (fr % K) * m.w;
    const seen = new Int32Array(m.w * m.h).fill(-1), sizes = [];
    for (let p = 0; p < m.w * m.h; p++) {
      if (seen[p] >= 0 || d[((r * m.h + Math.floor(p / m.w)) * W + ox + (p % m.w)) * 4 + 3] < 24) continue;
      const id = sizes.length, st = [p]; seen[p] = id; let n = 0;
      while (st.length) { const q = st.pop(); n++; const qx = q % m.w, qy = Math.floor(q / m.w);
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = qx + dx, ny = qy + dy; if (nx < 0 || ny < 0 || nx >= m.w || ny >= m.h) continue;
          const nq = ny * m.w + nx; if (seen[nq] >= 0 || d[((r * m.h + ny) * W + ox + nx) * 4 + 3] < 24) continue; seen[nq] = id; st.push(nq); } }
      sizes.push(n);
    }
    const big = Math.max(0, ...sizes);
    for (let p = 0; p < m.w * m.h; p++) { const id = seen[p]; if (id >= 0 && sizes[id] < big * 0.04) d[((r * m.h + Math.floor(p / m.w)) * W + ox + (p % m.w)) * 4 + 3] = 0; }
    // faint alpha fringe left around removed specks
    for (let p = 0; p < m.w * m.h; p++) if (seen[p] < 0) d[((r * m.h + Math.floor(p / m.w)) * W + ox + (p % m.w)) * 4 + 3] = 0;
  }
  x.putImageData(img, 0, 0);
  ok(c.toDataURL('image/webp', 0.9)); }; i.src = 'data:image/webp;base64,${readFileSync(join(isoDir, m.file)).toString('base64')}'; })`);
writeFileSync(join(isoDir, m.file), Buffer.from(url.split(',')[1], 'base64'));
iso.creeps[model] = all ? m : { ...m, cols: 1, fps: 0, gait };
writeFileSync(join(isoDir, 'iso.json'), JSON.stringify(iso, null, 1));
console.log(model, `kept column ${col}, gait ${gait}`);
ws.close(); chrome.kill(); process.exit(0);

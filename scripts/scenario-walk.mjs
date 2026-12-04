import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Painted walk cycles. The image model can't invent a coherent stride, so we give it one:
//   guide                         -> art-src/scenario/in/walk-guide.png (+ .json): a chunky mannequin seen from the game's
//                                    55-degree camera, 5 headings (down, down-left, left, up-left, up) x 8 stride frames,
//                                    left limbs red, right limbs blue, nose/chest mark on the front.
//   ref <model>                   -> art-src/scenario/in/walk-ref-<model>.png: the model's current painted poses for those
//                                    5 headings, as an identity reference for the repaint.
//   import <model> <out png>      -> public/sprites/iso/creep-<model>.webp: frames sized to the painted content around the
//                                    guide's foot anchor, mirrored into all 8 Phaser directions; iso.creeps.<model> gets
//                                    cols 8 + `stride` (cells walked per full cycle) so Phaser steps frames by distance.
const [mode, model, arg] = process.argv.slice(2);
const root = process.cwd();
const dir = join(root, 'art-src', 'scenario');
const isoDir = join(root, 'public', 'sprites', 'iso');
mkdirSync(join(dir, 'in'), { recursive: true });
const G = { fw: 120, fh: 132, ax: 60, ay: 112, S: 3, pad: 20, cols: 8, heads: [90, 135, 180, 225, 270] };
const cw = G.fw * G.S + G.pad * 2, ch = G.fh * G.S + G.pad * 2;
const W = Math.ceil((cw * G.cols) / 16) * 16, H = Math.ceil((ch * G.heads.length) / 16) * 16;

const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--remote-debugging-port=9371', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'cdp-'))}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws;
for (let i = 0; i < 60; i++) { try { const l = await (await fetch('http://127.0.0.1:9371/json')).json(); const p = l.find((q) => q.type === 'page'); if (p) { ws = new WebSocket(p.webSocketDebuggerUrl); break; } } catch {} await sleep(250); }
await new Promise((r) => ws.addEventListener('open', r));
let id = 0; const pending = new Map();
ws.addEventListener('message', (e) => { const d = JSON.parse(e.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } });
const run = async (expression) => { const v = await new Promise((r) => { const i = ++id; pending.set(i, (d) => r(d.result.result.value ?? JSON.stringify(d.result))); ws.send(JSON.stringify({ id: i, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } })); }); const o = JSON.parse(v); if (o.err) throw new Error(o.err); return o; };
const b64 = (f) => readFileSync(f).toString('base64');

if (mode === 'guide') {
  const res = await run(`new Promise((ok) => { try {
    const G = ${JSON.stringify(G)}, cw = ${cw}, ch = ${ch};
    const c = document.createElement('canvas'); c.width = ${W}; c.height = ${H}; const x = c.getContext('2d');
    x.fillStyle = '#e6e6e6'; x.fillRect(0, 0, c.width, c.height);
    const SIN = Math.sin(55 * Math.PI / 180), COS = Math.cos(55 * Math.PI / 180);
    // world: X right, Y down the screen (ground), Z up; frame px
    const P = (ox, oy, X, Y, Z) => [ox + X * G.S, oy + (Y * SIN - Z * COS) * G.S];
    const cap = (a, b, r, col) => { x.strokeStyle = col; x.lineWidth = r * 2 * G.S; x.lineCap = 'round'; x.beginPath(); x.moveTo(a[0], a[1]); x.lineTo(b[0], b[1]); x.stroke(); };
    const ell = (p, rx, ry, col) => { x.fillStyle = col; x.beginPath(); x.ellipse(p[0], p[1], rx * G.S, ry * G.S, 0, 0, Math.PI * 2); x.fill(); };
    G.heads.forEach((deg, row) => {
      const a = deg * Math.PI / 180, f = [Math.cos(a), Math.sin(a)], sd = [f[1], -f[0]];
      for (let k = 0; k < G.cols; k++) {
        const t = (k / G.cols) * Math.PI * 2, swing = 0.62 * Math.sin(t);
        const ox = (k * cw) + G.pad + G.ax * G.S, oy = (row * ch) + G.pad + G.ay * G.S;
        const hipZ = 30 + 2.5 * Math.cos(2 * t), legL = 30;
        const parts = [];
        const at = (side, fwd, z) => [side * sd[0] + fwd * f[0], side * sd[1] + fwd * f[1], z];
        // legs: left (red) leads when sin(t) > 0; the swinging leg lifts its foot
        for (const [side, sgn, col, foot] of [[9, 1, '#d23030', '#8a1f1f'], [-9, -1, '#2a62d0', '#1b3f8a']]) {
          const ang = swing * sgn, liftFoot = Math.max(0, Math.cos(t) * sgn) * 7;
          const hip = at(side, 0, hipZ), ft = at(side, Math.sin(ang) * legL, hipZ - Math.cos(ang) * legL + liftFoot);
          const knee = at(side, Math.sin(ang) * legL * 0.5 + liftFoot * 0.5, hipZ - Math.cos(ang) * legL * 0.5);
          parts.push({ d: ft[1], draw: () => { cap(P(ox, oy, ...hip), P(ox, oy, ...knee), 7, col); cap(P(ox, oy, ...knee), P(ox, oy, ...ft), 6.5, col);
            const toe = at(side, Math.sin(ang) * legL + 6, ft[2]); cap(P(ox, oy, ...ft), P(ox, oy, toe[0], toe[1], toe[2]), 5.5, foot); } });
        }
        // arms swing opposite the legs
        for (const [side, sgn, col] of [[21, -1, '#a83a3a'], [-21, 1, '#3a5aa8']]) {
          const ang = swing * sgn * 0.8, sh = at(side, 0, hipZ + 30), hand = at(side, Math.sin(ang) * 24, hipZ + 30 - Math.cos(ang) * 24);
          parts.push({ d: (sh[1] + hand[1]) / 2, draw: () => { cap(P(ox, oy, ...sh), P(ox, oy, ...hand), 6, col); ell(P(ox, oy, ...hand), 6.5, 6, col); } });
        }
        const torso = at(0, 0, hipZ + 18);
        parts.push({ d: torso[1] + 0.01, draw: () => {
          cap(P(ox, oy, ...at(0, 0, hipZ + 4)), P(ox, oy, ...at(0, 0, hipZ + 32)), 18, '#8c8c8c');
          const chest = at(0, 12, hipZ + 22); if (f[1] > -0.3) ell(P(ox, oy, ...chest), 6, 7, '#f4f4f4');
        } });
        const head = at(0, 2, hipZ + 58);
        parts.push({ d: head[1] + 0.02, draw: () => {
          ell(P(ox, oy, ...head), 19, 19, '#e2c39a');
          if (f[1] > -0.3) { const nose = at(0, 17, hipZ + 56); ell(P(ox, oy, ...nose), 4.5, 4.5, '#5a3a20');
            for (const e of [-7, 7]) { const eye = at(e, 15, hipZ + 63); ell(P(ox, oy, ...eye), 2.6, 3.2, '#222'); } }
        } });
        parts.sort((p, q) => p.d - q.d).forEach((p) => p.draw());
      }
    });
    ok(JSON.stringify({ url: c.toDataURL('image/png') }));
  } catch (e) { ok(JSON.stringify({ err: String(e) })); } })`);
  writeFileSync(join(dir, 'in', 'walk-guide.png'), Buffer.from(res.url.split(',')[1], 'base64'));
  writeFileSync(join(dir, 'in', 'walk-guide.json'), JSON.stringify({ ...G, cw, ch, W, H }));
  console.log('walk-guide', W, H);
} else if (mode === 'ref') {
  const iso = JSON.parse(readFileSync(join(isoDir, 'iso.json'), 'utf8'));
  const m = iso.creeps[model];
  const res = await run(`new Promise((ok) => { const i = new Image(); i.onload = () => { try {
    const m = ${JSON.stringify(m)}, rows = [2, 3, 4, 5, 6], s = 2.5;
    const c = document.createElement('canvas'); c.width = Math.round(m.w * s * rows.length); c.height = Math.round(m.h * s); const x = c.getContext('2d');
    x.imageSmoothingQuality = 'high';
    rows.forEach((r, k) => x.drawImage(i, 0, r * m.h, m.w, m.h, k * m.w * s, 0, m.w * s, m.h * s));
    ok(JSON.stringify({ url: c.toDataURL('image/png') })); } catch (e) { ok(JSON.stringify({ err: String(e) })); } }; i.src = 'data:image/webp;base64,${b64(join(isoDir, m.file))}'; })`);
  writeFileSync(join(dir, 'in', `walk-ref-${model}.png`), Buffer.from(res.url.split(',')[1], 'base64'));
  console.log('ref', model);
} else if (mode === 'import') {
  const iso = JSON.parse(readFileSync(join(isoDir, 'iso.json'), 'utf8'));
  const g = JSON.parse(readFileSync(join(dir, 'in', 'walk-guide.json'), 'utf8'));
  const res = await run(`new Promise((ok) => { const i = new Image(); i.onload = () => { try {
    const g = ${JSON.stringify(g)}, kx = i.width / g.W, ky = i.height / g.H, n = g.heads.length * g.cols;
    const src = document.createElement('canvas'); src.width = i.width; src.height = i.height; const sx = src.getContext('2d'); sx.drawImage(i, 0, 0);
    const d = sx.getImageData(0, 0, i.width, i.height).data;
    const cells = []; let L = 0, R = 0, U = 0, D = 0;
    for (let f = 0; f < n; f++) {
      const cx = (f % g.cols) * g.cw, cy = Math.floor(f / g.cols) * g.ch;
      const gx0 = Math.round(cx * kx), gy0 = Math.round(cy * ky), gx1 = Math.round((cx + g.cw) * kx), gy1 = Math.round((cy + g.ch) * ky);
      const axg = (cx + g.pad + g.ax * g.S) * kx, ayg = (cy + g.pad + g.ay * g.S) * ky;
      let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
      for (let y = gy0; y < gy1; y++) for (let x = gx0; x < gx1; x++) if (d[(y * i.width + x) * 4 + 3] > 40) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      cells.push({ gx0, gy0, gx1, gy1, axg, ayg });
      if (x1 < 0) continue;
      L = Math.max(L, (axg - x0) / (g.S * kx)); R = Math.max(R, (x1 + 1 - axg) / (g.S * kx)); U = Math.max(U, (ayg - y0) / (g.S * ky)); D = Math.max(D, (y1 + 1 - ayg) / (g.S * ky));
    }
    const half = Math.ceil(Math.max(L, R)) + 2, fw = half * 2, top = Math.ceil(U) + 2, fh = top + Math.ceil(D) + 2;
    // Phaser dir order: 0 right, 1 down-right, 2 down, 3 down-left, 4 left, 5 up-left, 6 up, 7 up-right (painted rows: D, DL, L, UL, U)
    const table = [[2, true], [1, true], [0, false], [1, false], [2, false], [3, false], [4, false], [3, true]];
    const c = document.createElement('canvas'); c.width = fw * g.cols; c.height = fh * 8; const x = c.getContext('2d'); x.imageSmoothingQuality = 'high';
    table.forEach(([row, flip], dirI) => { for (let k = 0; k < g.cols; k++) {
      const q = cells[row * g.cols + k];
      x.save(); x.beginPath(); x.rect(k * fw, dirI * fh, fw, fh); x.clip();
      if (flip) { x.translate((k + 1) * fw, 0); x.scale(-1, 1); } else x.translate(k * fw, 0);
      x.drawImage(i, q.gx0, q.gy0, q.gx1 - q.gx0, q.gy1 - q.gy0, half - (q.axg - q.gx0) / (g.S * kx), dirI * fh + top - (q.ayg - q.gy0) / (g.S * ky), (q.gx1 - q.gx0) / (g.S * kx), (q.gy1 - q.gy0) / (g.S * ky));
      x.restore();
    } });
    ok(JSON.stringify({ url: c.toDataURL('image/webp', 0.9), fw, fh, half, top })); } catch (e) { ok(JSON.stringify({ err: String(e) })); } }; i.src = 'data:image/png;base64,${b64(join(dir, 'out', arg))}'; })`);
  const file = `creep-${model}.webp`;
  writeFileSync(join(isoDir, file), Buffer.from(res.url.split(',')[1], 'base64'));
  iso.creeps[model] = { file, w: res.fw, h: res.fh, ax: res.half, ay: res.top, cols: G.cols, rows: 8, fps: 0, stride: 0.9 };
  writeFileSync(join(isoDir, 'iso.json'), JSON.stringify(iso, null, 1));
  console.log(model, '->', file, `${res.fw}x${res.fh}`);
}
ws.close(); chrome.kill(); process.exit(0);

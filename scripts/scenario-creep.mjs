import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// prep:   S=3 G=8 node scripts/scenario-creep.mjs prep skeleton   (frames laid out G per row, padded)
// import: node scripts/scenario-creep.mjs import skeleton skeleton-a.png
// grow:   M=12 node scripts/scenario-creep.mjs grow skeleton   (re-lays out in/creep-skeleton.png with M frame-px of room
//         around every frame -> in/creep-skeleton-g.png, so a bulkier repaint isn't clipped)
// importfit: same args as import, but frames are sized to the painted content (nothing clipped).
// import from a grown guide into a new model slot:
//         AS=grunt node scripts/scenario-creep.mjs import skeleton-g grunt-a.png  (writes creep-grunt.webp + iso.creeps.grunt)
const [mode, tid, arg] = process.argv.slice(2);
const root = process.cwd();
const dir = join(root, 'art-src', 'scenario');
mkdirSync(join(dir, 'in'), { recursive: true });
const iso = JSON.parse(readFileSync(join(root, 'public', 'sprites', 'iso', 'iso.json'), 'utf8'));
// Guide frame metadata: the original Blender sheets (art-src/scenario/orig/creeps.json) the guides were made from.
const guides = JSON.parse(readFileSync(join(root, 'art-src', 'scenario', 'orig', 'creeps.json'), 'utf8'));
const t = guides[tid.replace(/-g$/, '')] ?? iso.creeps[tid]; const S = Number(process.env.S ?? 3), G = Number(process.env.G ?? t.cols), n = t.cols * t.rows;
const PAD = 20;
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--remote-debugging-port=9349', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'cdp-'))}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws;
for (let i = 0; i < 60; i++) { try { const l = await (await fetch('http://127.0.0.1:9349/json')).json(); const p = l.find((x) => x.type === 'page'); if (p) { ws = new WebSocket(p.webSocketDebuggerUrl); break; } } catch {} await sleep(250); }
await new Promise((r) => ws.addEventListener('open', r));
let id = 0;
const pending = new Map();
ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } });
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const run = async (expr) => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result.result.value;
const dataUrl = (file, mime) => `data:${mime};base64,${readFileSync(file).toString('base64')}`;

if (mode === 'prep') {
  const src = join(root, 'art-src', 'scenario', 'orig', t.file);
  const res = JSON.parse(await run(`new Promise((ok) => { const i = new Image(); i.onload = () => {
    const fw = ${t.w}, fh = ${t.h}, cw = fw * ${S} + ${PAD} * 2, ch = fh * ${S} + ${PAD} * 2, rows = Math.ceil(${n} / ${G});
    const W = Math.ceil(cw * ${G} / 16) * 16, H = Math.ceil(ch * rows / 16) * 16;
    const g = document.createElement('canvas'); g.width = W; g.height = H; const gx = g.getContext('2d');
    gx.fillStyle = '#e6e6e6'; gx.fillRect(0, 0, W, H); gx.imageSmoothingQuality = 'high';
    for (let f = 0; f < ${n}; f++) { const sx = (f % ${t.cols}) * fw, sy = Math.floor(f / ${t.cols}) * fh; const cx = (f % ${G}) * cw, cy = Math.floor(f / ${G}) * ch; gx.drawImage(i, sx, sy, fw, fh, cx + ${PAD}, cy + ${PAD}, fw * ${S}, fh * ${S}); }
    ok(JSON.stringify({ url: g.toDataURL('image/png'), meta: { cw, ch, W, H, S: ${S}, pad: ${PAD}, G: ${G} } }));
  }; i.src = '${dataUrl(src, 'image/webp')}'; })`));
  writeFileSync(join(dir, 'in', `creep-${tid}.png`), Buffer.from(res.url.split(',')[1], 'base64'));
  writeFileSync(join(dir, 'in', `creep-${tid}.json`), JSON.stringify(res.meta));
  console.log(tid, res.meta);
} else if (mode === 'grow') {
  const m = JSON.parse(readFileSync(join(dir, 'in', `creep-${tid}.json`), 'utf8'));
  const M = Number(process.env.M ?? 12), rows = Math.ceil(n / m.G);
  const fw = t.w + 2 * M, fh = t.h + 2 * M, cw = fw * m.S + m.pad * 2, ch = fh * m.S + m.pad * 2;
  const W = Math.ceil((cw * m.G) / 16) * 16, H = Math.ceil((ch * rows) / 16) * 16;
  const url = await run(`new Promise((ok) => { const i = new Image(); i.onload = () => {
    const g = document.createElement('canvas'); g.width = ${W}; g.height = ${H}; const gx = g.getContext('2d');
    gx.fillStyle = '#e6e6e6'; gx.fillRect(0, 0, ${W}, ${H});
    for (let f = 0; f < ${n}; f++) { const ox = (f % ${m.G}) * ${m.cw} + ${m.pad}, oy = Math.floor(f / ${m.G}) * ${m.ch} + ${m.pad};
      const nx = (f % ${m.G}) * ${cw} + ${m.pad} + ${M * m.S}, ny = Math.floor(f / ${m.G}) * ${ch} + ${m.pad} + ${M * m.S};
      gx.drawImage(i, ox, oy, ${t.w * m.S}, ${t.h * m.S}, nx, ny, ${t.w * m.S}, ${t.h * m.S}); }
    ok(g.toDataURL('image/png')); }; i.src = '${dataUrl(join(dir, 'in', `creep-${tid}.png`), 'image/png')}'; })`);
  writeFileSync(join(dir, 'in', `creep-${tid}-g.png`), Buffer.from(url.split(',')[1], 'base64'));
  writeFileSync(join(dir, 'in', `creep-${tid}-g.json`), JSON.stringify({ cw, ch, W, H, S: m.S, pad: m.pad, G: m.G, M }));
  console.log(`${tid}-g`, W, H);
} else if (mode === 'importfit') {
  // Like import, but sizes the frame to whatever was painted in each grid cell (repaints often come out bigger than
  // the guide and would lose feet or props at the frame edge). Every frame keeps the guide's foot anchor.
  const m = JSON.parse(readFileSync(join(dir, 'in', `creep-${tid}.json`), 'utf8'));
  const M = m.M ?? 0, name = process.env.AS ?? tid;
  const res = JSON.parse(await run(`new Promise((ok) => { const i = new Image(); i.onerror = () => ok(JSON.stringify({ err: 'load' })); i.onload = () => { try {
    const kx = i.width / ${m.W}, ky = i.height / ${m.H}, S = ${m.S}, n = ${n};
    const src = document.createElement('canvas'); src.width = i.width; src.height = i.height; const sx = src.getContext('2d'); sx.drawImage(i, 0, 0);
    const d = sx.getImageData(0, 0, i.width, i.height).data;
    const cells = []; let L = 0, R = 0, U = 0, D = 0;
    for (let f = 0; f < n; f++) {
      const cx = (f % ${m.G}) * ${m.cw}, cy = Math.floor(f / ${m.G}) * ${m.ch};
      const gx0 = Math.round(cx * kx), gy0 = Math.round(cy * ky), gx1 = Math.round((cx + ${m.cw}) * kx), gy1 = Math.round((cy + ${m.ch}) * ky);
      const axg = (cx + ${m.pad} + (${t.ax} + ${M}) * S) * kx, ayg = (cy + ${m.pad} + (${t.ay} + ${M}) * S) * ky;
      let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
      for (let y = gy0; y < gy1; y++) for (let x = gx0; x < gx1; x++) if (d[(y * i.width + x) * 4 + 3] > 40) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      cells.push({ gx0, gy0, gx1, gy1, axg, ayg });
      if (x1 < 0) continue;
      L = Math.max(L, (axg - x0) / (S * kx)); R = Math.max(R, (x1 + 1 - axg) / (S * kx)); U = Math.max(U, (ayg - y0) / (S * ky)); D = Math.max(D, (y1 + 1 - ayg) / (S * ky));
    }
    const half = Math.ceil(Math.max(L, R)) + 2, fw = half * 2, top = Math.ceil(U) + 2, fh = top + Math.ceil(D) + 2;
    const c = document.createElement('canvas'); c.width = fw * ${t.cols}; c.height = fh * ${t.rows}; const x = c.getContext('2d'); x.imageSmoothingQuality = 'high';
    cells.forEach((q, f) => { const ox = (f % ${t.cols}) * fw, oy = Math.floor(f / ${t.cols}) * fh; x.save(); x.beginPath(); x.rect(ox, oy, fw, fh); x.clip();
      x.drawImage(i, q.gx0, q.gy0, q.gx1 - q.gx0, q.gy1 - q.gy0, ox + half - (q.axg - q.gx0) / (S * kx), oy + top - (q.ayg - q.gy0) / (S * ky), (q.gx1 - q.gx0) / (S * kx), (q.gy1 - q.gy0) / (S * ky)); x.restore(); });
    ok(JSON.stringify({ url: c.toDataURL('image/webp', 0.9), fw, fh, half, top })); } catch (e) { ok(JSON.stringify({ err: String(e) })); } }; i.src = '${dataUrl(join(dir, 'out', arg), 'image/png')}'; })`));
  if (res.err) throw new Error(res.err);
  const file = `creep-${name}.webp`;
  writeFileSync(join(root, 'public', 'sprites', 'iso', file), Buffer.from(res.url.split(',')[1], 'base64'));
  iso.creeps[name] = { ...t, file, w: res.fw, h: res.fh, ax: res.half, ay: res.top };
  delete iso.creeps[name].gait;
  writeFileSync(join(root, 'public', 'sprites', 'iso', 'iso.json'), JSON.stringify(iso, null, 1));
  console.log(tid, '->', file, `${res.fw}x${res.fh}`, 'anchor', res.half, res.top);
} else {
  const m = JSON.parse(readFileSync(join(dir, 'in', `creep-${tid}.json`), 'utf8'));
  const M = m.M ?? 0;
  const url = await run(`new Promise((ok) => { const i = new Image(); i.onload = () => {
    const kx = i.width / ${m.W}, ky = i.height / ${m.H}; const fw = ${t.w + 2 * M}, fh = ${t.h + 2 * M};
    const c = document.createElement('canvas'); c.width = fw * ${t.cols}; c.height = fh * ${t.rows}; const x = c.getContext('2d'); x.imageSmoothingQuality = 'high';
    for (let f = 0; f < ${n}; f++) { const cx = (f % ${m.G}) * ${m.cw}, cy = Math.floor(f / ${m.G}) * ${m.ch};
      x.drawImage(i, (cx + ${m.pad}) * kx, (cy + ${m.pad}) * ky, fw * ${m.S} * kx, fh * ${m.S} * ky, (f % ${t.cols}) * fw, Math.floor(f / ${t.cols}) * fh, fw, fh); }
    ok(c.toDataURL('image/webp', 0.9)); }; i.src = '${dataUrl(join(dir, 'out', arg), 'image/png')}'; })`);
  const name = process.env.AS;
  const file = name ? `creep-${name}.webp` : t.file;
  writeFileSync(join(root, 'public', 'sprites', 'iso', file), Buffer.from(url.split(',')[1], 'base64'));
  if (name) {
    iso.creeps[name] = { ...t, file, w: t.w + 2 * M, h: t.h + 2 * M, ax: t.ax + M, ay: t.ay + M };
    writeFileSync(join(root, 'public', 'sprites', 'iso', 'iso.json'), JSON.stringify(iso, null, 1));
  }
  console.log(tid, '->', file);
}
ws.close();
chrome.kill();

import './start.css';
import '../ui/portrait.css';
import { Game } from '../core/sim';
import { AIMS, creepScale, familyOf, proceduralArt, terrain } from '../art/procedural';
import { getSfx } from '../audio/sfx';
import { SHOWCASE_BUILDS, SHOWCASE_FACILITY } from '../core/showcase';

const PX = 12;
const RES = 0.6;
const FRAME_MS = 1000 / 30;
const startEl = document.getElementById('start')!;
const app = document.getElementById('app')!;
const btn = document.getElementById('start-btn') as HTMLButtonElement;
const canvas = document.getElementById('start-bg') as HTMLCanvasElement;
const ctx = canvas.getContext('2d', { alpha: false })!;
const sfx = getSfx();
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const art = proceduralArt();
const isoMap = new Image();
let isoReady = false;
isoMap.onload = () => { isoReady = true; };
isoMap.src = import.meta.env.BASE_URL + (window.matchMedia('(pointer: coarse)').matches ? 'sprites/iso/map-solo@half.webp' : 'sprites/iso/map-solo.webp');

function newAttractGame() {
  const g = new Game({ seed: Math.floor(Math.random() * 1e9) });
  g.start('easy');
  g.gold = 1e6;
  g.lives = 1e6;
  g.level = 3 + Math.floor(Math.random() * 8);
  g.place('hC09', ...SHOWCASE_FACILITY);
  g.buyCopter('super');
  g.buyCopter('advanced');
  for (const [id, x, y, ups] of SHOWCASE_BUILDS) {
    if (!g.place(id, x, y).ok) continue;
    const t = g.towers[g.towers.length - 1];
    for (let i = 0; i < ups; i++) g.upgrade(t.id);
  }
  g.phaseTimer = 1;
  return g;
}

function staticLayer(g: Game) {
  const layer = terrain(g, PX);
  const lctx = layer.getContext('2d')!;
  for (const tw of g.towers) {
    const s = tw.def.size * PX;
    lctx.drawImage(art.get(`tower:${tw.def.id}`)!, tw.cx * PX, tw.cy * PX, s, s);
  }
  return layer;
}

let game = newAttractGame();
let layer = staticLayer(game);
let running = true;
const facing = new Map<number, number>();
const last = new Map<number, [number, number]>();

function resize() {
  canvas.width = Math.round(innerWidth * RES);
  canvas.height = Math.round(innerHeight * RES);
}
resize();
window.addEventListener('resize', resize);

function cameraAt(t: number): [number, number] {
  const cx = game.cols * PX * 0.5;
  const cy = game.rows * PX * 0.5;
  if (reduceMotion) return [cx, cy];
  return [cx + Math.sin(t / 19) * game.cols * PX * 0.06, cy + Math.cos(t / 23) * game.rows * PX * 0.06];
}

function drawIso(t: number) {
  const w = canvas.width;
  const h = canvas.height;
  const zoom = (h / (isoMap.height * 0.9)) * (1 + Math.sin(t / 17) * 0.03);
  const cx = isoMap.width * (0.5 + Math.sin(t / 23) * 0.06);
  const cy = isoMap.height * (0.5 + Math.cos(t / 19) * 0.06);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#0c0e12';
  ctx.fillRect(0, 0, w, h);
  ctx.setTransform(zoom, 0, 0, zoom, w / 2 - cx * zoom, h / 2 - cy * zoom);
  const reach = Math.ceil(w / (2 * isoMap.width * zoom)) + 1;
  for (let k = -reach; k <= reach; k++) ctx.drawImage(isoMap, k * isoMap.width, 0);
}

function draw(t: number) {
  if (isoReady) return drawIso(t);
  const k = PX / game.cell;
  const w = canvas.width;
  const h = canvas.height;
  const [cx, cy] = cameraAt(t);
  const zoom = Math.max(w / (game.cols * PX * 0.85), h / (game.rows * PX * 0.85));
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#0c0e12';
  ctx.fillRect(0, 0, w, h);
  ctx.setTransform(zoom, 0, 0, zoom, w / 2 - cx * zoom, h / 2 - cy * zoom);
  ctx.drawImage(layer, 0, 0);

  for (const tw of game.towers) {
    const turret = art.get(`turret:${tw.def.id}`);
    if (!turret) continue;
    const s = tw.def.size * PX;
    const mode = AIMS[familyOf(tw.def.id).family];
    ctx.save();
    ctx.translate(tw.cx * PX + s / 2, tw.cy * PX + s / 2);
    ctx.rotate(mode === 'aim' ? tw.aim : mode === 'spin' ? t * 0.8 : 0);
    ctx.drawImage(turret, -s / 2, -s / 2, s, s);
    ctx.restore();
  }

  for (const c of game.creeps) {
    const x = c.x * k;
    const y = c.y * k;
    const prev = last.get(c.id);
    if (prev && Math.hypot(x - prev[0], y - prev[1]) > 0.05) facing.set(c.id, Math.atan2(y - prev[1], x - prev[0]));
    last.set(c.id, [x, y]);
    const size = creepScale(c.wave.id) * PX * 2.4;
    ctx.save();
    ctx.translate(x, y - (c.air ? 4 + Math.sin(t * 4 + c.id) * 1.5 : 0));
    ctx.rotate(facing.get(c.id) ?? 0);
    ctx.drawImage(art.get(`creep:${c.wave.id}`)!, -size / 2, -size / 2, size, size);
    ctx.restore();
  }

  for (const p of game.projectiles) {
    ctx.fillStyle = '#fff6d0';
    ctx.beginPath();
    ctx.arc(p.x * k, p.y * k, 2.2, 0, Math.PI * 2);
    ctx.fill();
  }

  for (const e of game.effects) {
    if (e.kind === 'fire' || e.kind === 'hit') continue;
    ctx.globalAlpha = Math.max(0, e.ttl / e.maxTtl);
    ctx.strokeStyle = e.color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    if (e.kind === 'shot') { ctx.moveTo(e.x1 * k, e.y1 * k); ctx.lineTo(e.x2 * k, e.y2 * k); }
    else ctx.arc(e.x1 * k, e.y1 * k, e.radius * k, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  if (last.size > game.creeps.length + 60) {
    const live = new Set(game.creeps.map((c) => c.id));
    for (const id of last.keys()) if (!live.has(id)) { last.delete(id); facing.delete(id); }
  }
}

let prevT = performance.now();
let acc = 0;
function frame(now: number) {
  if (!running) return;
  requestAnimationFrame(frame);
  acc += now - prevT;
  prevT = now;
  if (acc < FRAME_MS) return;
  const dt = Math.min(0.1, acc / 1000);
  acc = 0;
  game.update(dt);
  if (game.over || game.level >= 25) {
    game = newAttractGame();
    layer = staticLayer(game);
  }
  draw(now / 1000);
}
requestAnimationFrame(frame);

async function start() {
  if (btn.disabled) return;
  btn.disabled = true;
  btn.textContent = 'Loading…';
  sfx.play('unlock');
  running = false;
  app.hidden = false;
  try {
    await import('../phaser/main');
    startEl.classList.add('leaving');
    setTimeout(() => startEl.remove(), 600);
  } catch (err) {
    console.error(err);
    app.hidden = true;
    btn.disabled = false;
    btn.textContent = 'Failed to load. Retry';
    running = true;
    prevT = performance.now();
    requestAnimationFrame(frame);
  }
}

btn.addEventListener('click', start);
window.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && startEl.isConnected) start();
});

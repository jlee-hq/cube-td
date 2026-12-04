import '../ui/style.css';
import '../ui/portrait.css';
import * as Phaser from 'phaser';
import { Controller } from '../ui/controller';
import { mountPanel } from '../ui/panel';
import { applyDemo } from '../ui/demo';
import { loadArt, type ArtSource } from '../art/registry';
import { AIMS, PROJECTILES, familyOf, type ProjectileKind } from '../art/procedural';
import { TOWERS, WAVES } from '../core/data';
import type { Creep, Effect, Game, Tower } from '../core/sim';

const Q = 32;
const MAP = 'solo';
const SIN = Math.sin((55 * Math.PI) / 180);
const HZ = Math.cos((55 * Math.PI) / 180) * Q;
const MAX_ZOOM = 2.5;
const BASE = import.meta.env.BASE_URL;
const LOW = window.matchMedia('(pointer: coarse)').matches || Math.min(screen.width, screen.height) < 700;

interface SheetMeta { half?: string; file: string; w: number; h: number; ax: number; ay: number; cols: number; rows: number; fps?: number; gait?: 'walk' | 'roll' | 'hover' | 'fly'; stride?: number }
interface IsoManifest {
  ppu: { tower: number; creep: number; ammo: number; map: Record<string, number> };
  towers: Record<string, { base: SheetMeta; turret?: SheetMeta }>;
  creeps: Record<string, SheetMeta>;
  ammo: Record<string, SheetMeta>;
  maps: Record<string, SheetMeta>;
  portals?: Record<string, string>;
  paint?: Record<string, string>;
  creepLook: Record<string, { model: string; tint: string; scale: number }>;
}

const LEG_OVERLAP = 2;
const LEG_CUT = 0.8;
const hex = (css: string) => parseInt(css.slice(1), 16);
const AMMO: Partial<Record<ProjectileKind, { key: string; tint?: number; dirs: boolean }>> = {
  arrow: { key: 'weapon-ammo-arrow', dirs: true },
  bolt: { key: 'weapon-ammo-arrow', tint: 0x9fe8ff, dirs: true },
  bullet: { key: 'weapon-ammo-bullet', dirs: true },
  rock: { key: 'weapon-ammo-boulder', dirs: false },
  shell: { key: 'weapon-ammo-cannonball', dirs: false },
};
// Longest side of painted projectiles, in cells.
const PAINTED_SIZE: Partial<Record<ProjectileKind, number>> = { arrow: 1.0, bolt: 1.0, rock: 0.5, shell: 0.42, bullet: 0.38, shard: 0.8, fireball: 1.0, orb: 0.6 };
const GLOW: Partial<Record<string, number>> = { fire: 0xff7030, frost: 0x80e0ff, cube: 0x40ffff, storm: 0x7090ff, death: 0xa060ff, pulse: 0x40ffb0, snare: 0xa0ff60, super: 0xc070ff };

interface TowerView { base: Phaser.GameObjects.Image; turret?: Phaser.GameObjects.Image; glow?: Phaser.GameObjects.Image; shadow?: Phaser.GameObjects.Image; defId: string; rot: number }
interface CreepView { img: Phaser.GameObjects.Sprite; legs?: [Phaser.GameObjects.Image, Phaser.GameObjects.Image]; shadow?: Phaser.GameObjects.Image; dir: number; px: number; py: number; hp: number; flash: number; phase: number; dist: number }
interface ProjView { img: Phaser.GameObjects.Image; kind: ProjectileKind }
interface Bolt { pts: [number, number][]; color: number; ttl: number; max: number; width: number }

class IsoScene extends Phaser.Scene {
  private art: Map<string, ArtSource>;
  private ctrl: Controller;
  private iso!: IsoManifest;
  private mapImg!: Phaser.GameObjects.Image;
  private wallFronts: Phaser.GameObjects.Image[] = [];
  private pathG!: Phaser.GameObjects.Graphics;
  private overlayG!: Phaser.GameObjects.Graphics;
  private hpG!: Phaser.GameObjects.Graphics;
  private boltG!: Phaser.GameObjects.Graphics;
  private ghostBase!: Phaser.GameObjects.Image;
  private ghostTurret!: Phaser.GameObjects.Image;
  private portals: Phaser.GameObjects.Image[] = [];
  private towers = new Map<number, TowerView>();
  private creeps = new Map<number, CreepView>();
  /** Per walker model and direction row: hip line (frame px) where the pose is split into body + two legs. */
  private hips = new Map<string, number[]>();
  private projectiles = new Map<number, ProjView>();
  private bolts: Bolt[] = [];
  private emitters = new Map<string, Phaser.GameObjects.Particles.ParticleEmitter>();
  private seen = new WeakSet<Effect>();
  private gameRef: Game;
  private routeKey = '';
  private pathKey = '';
  private pathPts: [number, number][] = [];
  private dash = 0;
  private ox = 0;
  private oy = 0;
  private mapW = 0;
  private mapH = 0;
  private minZoom = 0.3;
  private autoFit = true;
  private drag = { active: false, moved: false, x: 0, y: 0 };
  private cursors?: Phaser.Types.Input.Keyboard.CursorKeys;
  private pinchDist = 0;
  private pinchMid: [number, number] = [0, 0];

  private pinchActive() {
    return this.input.pointer1.isDown && this.input.pointer2.isDown;
  }

  private pinch() {
    const cam = this.cameras.main;
    const a = this.input.pointer1, b = this.input.pointer2;
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    const mid: [number, number] = [(a.x + b.x) / 2, (a.y + b.y) / 2];
    if (this.pinchDist > 0) {
      const before = cam.getWorldPoint(mid[0], mid[1]);
      const zoom = Phaser.Math.Clamp(cam.zoom * (d / this.pinchDist), this.minZoom, MAX_ZOOM);
      cam.setZoom(zoom);
      this.autoFit = false;
      this.fit(false);
      cam.scrollX = before.x - (mid[0] - cam.width / 2) / zoom - cam.width / 2 - (mid[0] - this.pinchMid[0]) / zoom;
      cam.scrollY = before.y - (mid[1] - cam.height / 2) / zoom - cam.height / 2 - (mid[1] - this.pinchMid[1]) / zoom;
    }
    this.pinchDist = d;
    this.pinchMid = mid;
    this.drag.moved = true;
  }

  constructor(art: Map<string, ArtSource>, ctrl: Controller) {
    super('iso');
    this.art = art;
    this.ctrl = ctrl;
    this.gameRef = ctrl.game;
  }

  preload() {
    this.load.json('iso', `${BASE}sprites/iso/iso.json`);
    this.load.once('filecomplete-json-iso', () => {
      const m = this.cache.json.get('iso') as IsoManifest;
      const sheet = (key: string, s: SheetMeta) => this.load.spritesheet(key, `${BASE}sprites/iso/${s.file}`, { frameWidth: s.w, frameHeight: s.h });
      for (const [id, t] of Object.entries(m.towers)) { sheet(`iso-tower:${id}`, t.base); if (t.turret) sheet(`iso-turret:${id}`, t.turret); }
      for (const [k, c] of Object.entries(m.creeps)) sheet(`iso-creep:${k}`, c);
      for (const [k, a] of Object.entries(m.ammo)) sheet(`iso-ammo:${k}`, a);
      for (const [k, f] of Object.entries(m.portals ?? {})) this.load.image(`iso-portal:${k}`, `${BASE}sprites/iso/${f}`);
      for (const [k, f] of Object.entries(m.paint ?? {})) this.load.image(k, `${BASE}sprites/iso/${f}`);
      for (const [k, mp] of Object.entries(m.maps)) this.load.image(`iso-map:${k}`, `${BASE}sprites/iso/${LOW && mp.half ? mp.half : mp.file}`);
    });
  }

  create() {
    this.iso = this.cache.json.get('iso') as IsoManifest;
    if (import.meta.env.DEV) (window as unknown as { __scene: unknown }).__scene = this;
    for (const [key, src] of this.art) {
      if (this.textures.exists(key)) continue;
      if (src instanceof HTMLCanvasElement) this.textures.addCanvas(key, src);
      else this.textures.addImage(key, src);
    }
    this.mapImg = this.add.image(0, 0, '__DEFAULT').setDepth(0);
    this.pathG = this.add.graphics().setDepth(2);
    this.portals = ['spawn', 'exit'].map((k) => this.textures.exists(`iso-portal:${k}`) ? this.add.image(0, 0, `iso-portal:${k}`).setDepth(3) : this.add.image(0, 0, `portal:${k}`).setDepth(3).setBlendMode(Phaser.BlendModes.ADD));
    this.hpG = this.add.graphics().setDepth(5000);
    this.boltG = this.add.graphics().setDepth(4000).setBlendMode(Phaser.BlendModes.ADD);
    this.overlayG = this.add.graphics().setDepth(1);
    this.ghostBase = this.add.image(0, 0, '__DEFAULT').setAlpha(0.6).setVisible(false);
    this.ghostTurret = this.add.image(0, 0, '__DEFAULT').setAlpha(0.6).setVisible(false);
    this.buildLegFrames();
    this.syncMap(this.ctrl.game);
    this.scale.on('resize', () => this.fit(this.autoFit));
    this.setupInput();
    if (import.meta.env.DEV && new URLSearchParams(location.search).has('fit')) this.fit(true);
  }

  // Walls are baked into the map image, so towers and creeps standing behind a wall row would draw over it.
  // Cut each exposed wall row out of the map along its painted top edge and draw it above whatever stands behind.
  private buildWallFronts(g: Game, s: number) {
    for (const w of this.wallFronts) w.destroy();
    this.wallFronts = [];
    const key = `iso-map:${MAP}`;
    const src = this.textures.get(key).getSourceImage() as HTMLImageElement | HTMLCanvasElement;
    const cv = document.createElement('canvas');
    cv.width = src.width;
    cv.height = src.height;
    const cx = cv.getContext('2d', { willReadFrequently: true })!;
    cx.drawImage(src, 0, 0);
    const q = Q / s, qs = (Q * SIN) / s, hz = HZ / s;
    for (let r = 1; r < g.rows; r++) {
      for (let c = 0; c < g.cols; ) {
        const open = (x: number) => !g.walkable[r * g.cols + x] && g.walkable[(r - 1) * g.cols + x];
        if (!open(c)) { c++; continue; }
        const c0 = c;
        while (c < g.cols && open(c)) c++;
        const x0 = Math.round(this.ox / s + c0 * q), w = Math.round((c - c0) * q);
        const back = this.oy / s + r * qs;
        const y0 = Math.max(0, Math.round(back - 1.3 * hz)), y1 = Math.round(back + qs), h = y1 - y0;
        const img = cx.getImageData(x0, y0, w, h);
        const d = img.data;
        const px = (x: number, y: number) => (y * w + x) * 4;
        const edge = new Float32Array(w);
        for (let x = 0; x < w; x++) {
          let gr = 0, gg = 0, gb = 0, n = 0;
          for (let y = 0; y < Math.round(0.25 * hz); y++) { const i = px(x, y); gr += d[i]; gg += d[i + 1]; gb += d[i + 2]; n++; }
          gr /= n; gg /= n; gb /= n;
          const grass = (y: number) => { const i = px(x, y); return Math.abs(d[i] - gr) + Math.abs(d[i + 1] - gg) + Math.abs(d[i + 2] - gb) < 60; };
          let y = Math.round(back - y0 + 0.2 * qs), run = 0;
          for (; y > 0; y--) { run = grass(y) ? run + 1 : 0; if (run >= 3) { y += 3; break; } }
          edge[x] = y;
        }
        const sm = Float32Array.from(edge, (_, x) => { const v = []; for (let k = -3; k <= 3; k++) v.push(edge[Math.min(w - 1, Math.max(0, x + k))]); return v.sort((m, n) => m - n)[3]; });
        for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) d[px(x, y) + 3] = Math.round(255 * Math.min(1, Math.max(0, y - sm[x] + 1) / 2));
        const tk = `wallfront:${MAP}:${r}:${c0}`;
        if (this.textures.exists(tk)) this.textures.remove(tk);
        const tc = this.textures.createCanvas(tk, w, h)!;
        tc.putData(img, 0, 0);
        tc.refresh();
        this.wallFronts.push(this.add.image(x0 * s, y0 * s, tk).setOrigin(0, 0).setScale(s).setDepth(100 + r + 1));
      }
    }
  }

  private p(x: number, y: number): [number, number] {
    const cx = x / this.ctrl.game.cell;
    const cy = y / this.ctrl.game.cell;
    return [this.ox + cx * Q, this.oy + cy * Q * SIN];
  }

  private depthAt(x: number, y: number) { return 100 + (y + x * 0.01) / this.ctrl.game.cell; }

  private syncMap(g: Game) {
    const key = `${MAP}:${g.cols}x${g.rows}`;
    if (key === this.routeKey) return;
    this.routeKey = key;
    const meta = this.iso.maps[MAP];
    const s = (Q / this.iso.ppu.map[MAP]) * (LOW && meta.half ? 2 : 1);
    const k = Q / this.iso.ppu.map[MAP];
    this.mapW = meta.w * k;
    this.mapH = meta.h * k;
    this.ox = meta.ax * k;
    this.oy = meta.ay * k;
    this.mapImg.setTexture(`iso-map:${MAP}`).setOrigin(0, 0).setPosition(0, 0).setScale(s);
    this.buildWallFronts(g, s);
    const wps = g.waypoints;
    [wps[0], wps[wps.length - 1]].forEach((r, i) => {
      const [x, y] = this.p(r.x + r.w / 2, r.y + r.h / 2);
      const p = this.portals[i];
      if (p.texture.key.startsWith('iso-portal')) p.setPosition(x, y + Q * 0.2).setDisplaySize(Q * 3.6, (Q * 3.6 * p.height) / p.width);
      else p.setPosition(x, y).setDisplaySize(Q * 3.2, Q * 3.2 * SIN);
      p.setData('s', p.scaleX);
    });
    this.pathKey = '';
    this.fit(true);
  }

  private fit(reset: boolean) {
    const cam = this.cameras.main;
    this.minZoom = Math.min(cam.width / this.mapW, cam.height / this.mapH) * 0.98;
    if (reset || cam.zoom < this.minZoom) cam.setZoom(this.minZoom);
    const vw = cam.width / cam.zoom;
    const vh = cam.height / cam.zoom;
    cam.setBounds(Math.min(0, (this.mapW - vw) / 2), Math.min(0, (this.mapH - vh) / 2), Math.max(this.mapW, vw), Math.max(this.mapH, vh));
    if (reset) cam.centerOn(this.mapW / 2, this.mapH / 2);
  }

  private cellAtScreen(px: number, py: number) {
    const w = this.cameras.main.getWorldPoint(px, py);
    return { cx: Math.floor((w.x - this.ox) / Q), cy: Math.floor((w.y - this.oy) / (Q * SIN)) };
  }

  private setupInput() {
    const cam = this.cameras.main;
    this.input.mouse?.disableContextMenu();
    this.cursors = this.input.keyboard?.createCursorKeys();
    this.input.keyboard?.on('keydown-F', () => { this.autoFit = true; this.fit(true); });
    this.input.addPointer(1);
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => {
      if (this.pinchActive()) { this.drag.moved = true; return; }
      if (p.rightButtonDown()) { const { cx, cy } = this.cellAtScreen(p.x, p.y); this.ctrl.pointerDown(cx, cy, 2, false); return; }
      this.drag = { active: true, moved: false, x: p.x, y: p.y };
    });
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      if (this.pinchActive()) { this.pinch(); return; }
      const { cx, cy } = this.cellAtScreen(p.x, p.y);
      if (!p.wasTouch || this.ctrl.placing) this.ctrl.pointerMove(cx, cy);
      if (!this.drag.active || !p.isDown) return;
      if (!this.drag.moved && Math.hypot(p.x - this.drag.x, p.y - this.drag.y) > 6 && (!this.ctrl.placing || p.middleButtonDown())) this.drag.moved = true;
      if (this.drag.moved) {
        cam.scrollX -= (p.x - p.prevPosition.x) / cam.zoom;
        cam.scrollY -= (p.y - p.prevPosition.y) / cam.zoom;
      }
    });
    this.input.on('pointerup', (p: Phaser.Input.Pointer) => {
      this.pinchDist = 0;
      if (this.drag.active && !this.drag.moved && p.button === 0) {
        const { cx, cy } = this.cellAtScreen(p.x, p.y);
        if (p.wasTouch && this.ctrl.placing) this.ctrl.touchPlace(cx, cy);
        else this.ctrl.pointerDown(cx, cy, 0, (p.event as MouseEvent).shiftKey);
      } else if (p.wasTouch && this.ctrl.placing && this.drag.active) {
        const { cx, cy } = this.cellAtScreen(p.x, p.y);
        this.ctrl.pointerMove(cx, cy);
      }
      this.drag.active = false;
    });
    this.input.on('gameout', () => this.ctrl.pointerLeave());
    this.input.on('wheel', (p: Phaser.Input.Pointer, _o: unknown, _dx: number, dy: number) => {
      const before = cam.getWorldPoint(p.x, p.y);
      const zoom = Phaser.Math.Clamp(cam.zoom * (dy > 0 ? 0.88 : 1.14), this.minZoom, MAX_ZOOM);
      cam.setZoom(zoom);
      this.autoFit = false;
      this.fit(false);
      cam.scrollX = before.x - (p.x - cam.width / 2) / zoom - cam.width / 2;
      cam.scrollY = before.y - (p.y - cam.height / 2) / zoom - cam.height / 2;
    });
  }

  update(time: number, delta: number) {
    const dt = Math.min(0.1, delta / 1000);
    this.ctrl.tick(dt);
    const g = this.ctrl.game;
    if (g !== this.gameRef) this.resetViews(g);
    this.syncMap(g);
    const cam = this.cameras.main;
    if (this.cursors) {
      const v = (700 * dt) / cam.zoom;
      if (this.cursors.left.isDown) cam.scrollX -= v;
      if (this.cursors.right.isDown) cam.scrollX += v;
      if (this.cursors.up.isDown) cam.scrollY -= v;
      if (this.cursors.down.isDown) cam.scrollY += v;
    }
    this.portals.forEach((p, i) => {
      if (!p.texture.key.startsWith('iso-portal')) { p.setAngle((time / 1000) * (i ? -60 : 80)); return; }
      const s = p.getData('s') as number, k = 1 + Math.sin(time / 420 + i * 2) * 0.03;
      p.setScale(s * k);
    });
    this.drawPath(g, dt);
    this.syncTowers(g, dt, time);
    this.syncCreeps(g, time);
    this.syncProjectiles(g);
    this.handleEffects(g);
    this.drawBolts(dt);
    this.drawOverlay(g, time);
  }

  private resetViews(g: Game) {
    this.gameRef = g;
    for (const v of this.towers.values()) { v.base.destroy(); v.turret?.destroy(); v.glow?.destroy(); v.shadow?.destroy(); }
    for (const v of this.creeps.values()) { v.img.destroy(); v.legs?.forEach((l) => l.destroy()); v.shadow?.destroy(); }
    for (const v of this.projectiles.values()) v.img.destroy();
    this.towers.clear();
    this.creeps.clear();
    this.projectiles.clear();
    this.bolts = [];
    this.pathKey = '';
  }

  private drawPath(g: Game, dt: number) {
    const pg = this.pathG;
    pg.clear();
    if (!this.ctrl.showPath) return;
    const key = `${this.routeKey}:${g.version}`;
    if (key !== this.pathKey) { this.pathKey = key; this.pathPts = g.previewPath().map(([x, y]) => this.p(x, y)); }
    const step = Q * 1.1;
    this.dash = (this.dash + dt * Q * 1.4) % step;
    let carry = step - this.dash;
    const chev = (x: number, y: number, ux: number, uy: number) => {
      const s = Q * 0.22, px = -uy, py = ux;
      const pts = [x - ux * s + px * s, y - uy * s + py * s, x + ux * s * 0.4, y + uy * s * 0.4, x - ux * s - px * s, y - uy * s - py * s];
      pg.lineStyle(Q * 0.14, 0x1a2a10, 0.28).beginPath().moveTo(pts[0], pts[1]).lineTo(pts[2], pts[3]).lineTo(pts[4], pts[5]).strokePath();
      pg.lineStyle(Q * 0.07, 0xfff6dc, 0.85).beginPath().moveTo(pts[0], pts[1]).lineTo(pts[2], pts[3]).lineTo(pts[4], pts[5]).strokePath();
    };
    for (let i = 1; i < this.pathPts.length; i++) {
      const [x1, y1] = this.pathPts[i - 1];
      const [x2, y2] = this.pathPts[i];
      const len = Math.hypot(x2 - x1, y2 - y1);
      if (len === 0) continue;
      const ux = (x2 - x1) / len, uy = (y2 - y1) / len;
      let d = carry;
      while (d < len) { chev(x1 + ux * d, y1 + uy * d, ux, uy); d += step; }
      carry = d - len;
    }
  }
  private place(img: Phaser.GameObjects.Image, meta: SheetMeta, x: number, y: number, scale: number) {
    img.setOrigin(meta.ax / meta.w, meta.ay / meta.h).setPosition(x, y).setScale(scale);
  }

  private towerScreen(t: Tower): [number, number] {
    const c = this.ctrl.game.cell;
    return this.p((t.cx + t.def.size / 2) * c, (t.cy + t.def.size / 2) * c);
  }

  private dressTower(view: TowerView, t: Tower) {
    const meta = this.iso.towers[t.def.id];
    const [x, y] = this.towerScreen(t);
    const s = Q / this.iso.ppu.tower;
    const depth = this.depthAt((t.cx + t.def.size) * this.ctrl.game.cell, (t.cy + t.def.size) * this.ctrl.game.cell);
    view.base.setTexture(`iso-tower:${t.def.id}`, 0);
    this.place(view.base, meta.base, x, y, s);
    view.base.setDepth(depth);
    const sw = t.def.size * Q * 1.3;
    view.shadow ??= this.add.image(x, y, 'fx:shadow').setDepth(2.5).setAlpha(0.85);
    view.shadow.setPosition(x + sw * 0.08, y + sw * SIN * 0.12).setDisplaySize(sw, sw * SIN * 0.95);
    if (meta.turret) {
      view.turret ??= this.add.image(x, y, `iso-turret:${t.def.id}`, 0);
      view.turret.setTexture(`iso-turret:${t.def.id}`, 0);
      this.place(view.turret, meta.turret, x, y, s);
      view.turret.setDepth(depth + 0.01);
    } else { view.turret?.destroy(); view.turret = undefined; }
    const fam = familyOf(t.def.id);
    const glow = fam.family === 'super' ? (fam.tier >= 4 ? GLOW.super : undefined) : GLOW[fam.family];
    if (glow !== undefined) {
      view.glow ??= this.add.image(x, y, 'fx:dot').setBlendMode(Phaser.BlendModes.ADD);
      view.glow.setTint(glow).setPosition(x, y - meta.base.ay * s * 0.75).setDisplaySize(Q * t.def.size * 1.1, Q * t.def.size * 1.1).setDepth(depth + 0.02);
    } else { view.glow?.destroy(); view.glow = undefined; }
    view.defId = t.def.id;
  }

  private syncTowers(g: Game, dt: number, time: number) {
    const live = new Set<number>();
    for (const t of g.towers) {
      live.add(t.id);
      let view = this.towers.get(t.id);
      if (!view) {
        view = { base: this.add.image(0, 0, `iso-tower:${t.def.id}`, 0), defId: '', rot: t.aim };
        this.dressTower(view, t);
        this.towers.set(t.id, view);
        const targets = [view.base, view.turret].filter(Boolean) as Phaser.GameObjects.Image[];
        const sy = view.base.scaleY;
        targets.forEach((o) => o.setScale(o.scaleX * 1.25, sy * 0.25));
        this.tweens.add({ targets, scaleX: view.base.scaleX / 1.25, scaleY: sy, duration: 420, ease: 'Back.easeOut' });
        const [x, y] = this.towerScreen(t);
        this.burst(this.textures.exists('fx:puff') ? 'fx:puff' : 'fx:dot', 0xe8dcc0, x, y, 10);
        this.ring(x, y, Q * t.def.size * 0.9, 0xfff0c0);
      } else if (view.defId !== t.def.id) {
        this.dressTower(view, t);
        const [x, y] = this.towerScreen(t);
        const targets = [view.base, view.turret].filter(Boolean) as Phaser.GameObjects.Image[];
        const s = view.base.scaleX;
        targets.forEach((o) => o.setScale(s * 1.18));
        this.tweens.add({ targets, scale: s, duration: 380, ease: 'Back.easeOut' });
        this.burst('fx:spark', 0xffd34d, x, y - Q, 22);
        this.floatText(x, y - Q * 2, 'UPGRADE', '#ffd34d');
      }
      if (view.turret) {
        if (AIMS[familyOf(t.def.id).family] === 'aim') view.rot = t.aim;
        const n = this.iso.towers[t.def.id].turret!.cols;
        const idx = ((Math.round((view.rot / (Math.PI * 2)) * n) % n) + n) % n;
        view.turret.setFrame(idx);
      }
      if (view.glow) view.glow.setAlpha(0.18 + 0.1 * Math.sin(time / 300 + t.id));
    }
    void dt;
    for (const [id, v] of this.towers) {
      if (live.has(id)) continue;
      this.burst('fx:dot', 0xffd34d, v.base.x, v.base.y, 16);
      for (const o of [v.base, v.turret, v.glow, v.shadow]) if (o) this.tweens.add({ targets: o, alpha: 0, scaleY: o.scaleY * 0.2, duration: 220, onComplete: () => o.destroy() });
      this.towers.delete(id);
    }
  }

  private syncCreeps(g: Game, time: number) {
    const live = new Set<number>();
    const hp = this.hpG;
    hp.clear();
    for (const c of g.creeps) {
      live.add(c.id);
      const look = this.iso.creepLook[c.wave.id];
      const meta = this.iso.creeps[look.model];
      let v = this.creeps.get(c.id);
      if (!v) v = this.makeCreep(c, look.model, meta);
      const [x, y] = this.p(c.x, c.y);
      const dx = c.x - v.px;
      const dy = c.y - v.py;
      const moved = Math.hypot(dx, dy);
      if (moved > 0.5) v.dir = ((Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) % 8) + 8) % 8;
      v.dist += moved / g.cell;
      v.px = c.x;
      v.py = c.y;
      const stunned = g.time < c.stunUntil;
      const snared = g.time < c.snaredUntil;
      const slowed = g.time < c.slowUntil;
      const frames = meta.cols;
      const speedMul = slowed ? 0.5 : stunned || snared ? 0 : 1;
      // Painted walk cycles (`stride` = cells walked per full cycle) step with distance, so feet don't slide.
      const col = frames <= 1 ? 0 : meta.stride ? Math.floor((v.dist / meta.stride) * frames + v.phase) % frames
        : Math.floor(((time / 1000) * (meta.fps ?? 8) * speedMul + v.phase)) % frames;
      const hips = v.legs && this.hips.get(look.model);
      if (hips) v.img.setFrame(`b${v.dir}`);
      else v.img.setFrame(v.dir * frames + col);
      const s = (Q / this.iso.ppu.creep) * look.scale * 1.6;
      // Painted walkers have one pose per direction; the gait is procedural and driven by distance walked, so it
      // never slides: a step every ~0.45 cells with a hop, a side-to-side waddle about the feet and a landing squash.
      const step = (v.dist / 0.45 + v.phase) * Math.PI;
      const g8 = meta.gait;
      const hop = g8 === 'walk' ? Math.abs(Math.sin(step)) : g8 === 'roll' ? Math.abs(Math.sin(step * 1.5)) * 0.35 : g8 === 'hover' ? 0.5 + 0.5 * Math.sin(time / 420 + v.phase) : 0;
      // Flyers: one painted pose per direction; the flap is a quick wing-span stretch, plus a slow bob and bank.
      const flap = g8 === 'fly' ? Math.sin(time / 95 + v.phase * 3) : 0;
      const lift = g8 === 'fly' ? (0.5 + 0.5 * Math.sin(time / 380 + v.phase)) * Q * 0.12 : hop * Q * (g8 === 'hover' ? 0.06 : hips ? 0.045 : 0.1) * Math.min(1.4, look.scale);
      const squash = g8 === 'walk' ? 1 - (hips ? 0.035 : 0.07) * (1 - hop) : 1;
      const tilt = g8 === 'walk' ? Math.sin(step) * (hips ? 0.045 : 0.09) : g8 === 'roll' ? Math.sin(step * 0.75) * 0.05 : 0;
      const px = x + (stunned ? Math.sin(time / 30) * 1.5 : 0);
      const depth = this.depthAt(c.x, c.y) + (c.air ? 50 : 0.5);
      const fx = 1 + flap * 0.09, fy = 1 - flap * 0.035;
      const bank = g8 === 'fly' ? Math.sin(time / 700 + v.phase) * 0.06 : 0;
      v.img.setPosition(px, y - lift).setScale(s * (2 - squash) * fx, s * squash * fy).setRotation(tilt + bank).setDepth(depth);
      if (hips && v.legs) {
        // Legs step alternately: each lower leg is pinned at the cut (drawn behind the body) and the stepping one
        // shortens so its foot lifts off the ground while the other stays planted. No rotation, so no seams open.
        const hip = hips[v.dir];
        const legH = meta.h - hip;
        v.img.setOrigin(meta.ax / meta.w, meta.ay / hip);
        const sl = Math.max(0, Math.sin(step)), sr = Math.max(0, -Math.sin(step));
        const [lg, rg] = v.legs;
        const sy = s * squash;
        const d = (meta.ay - hip) * sy;
        const hx = px + d * Math.sin(tilt), hy = y - lift - d * Math.cos(tilt);
        const top = LEG_OVERLAP / (legH + LEG_OVERLAP);
        lg.setFrame(`l${v.dir}`).setOrigin(1, top);
        rg.setFrame(`r${v.dir}`).setOrigin(0, top);
        for (const [leg, up] of [[lg, sl], [rg, sr]] as const) leg.setPosition(hx, hy).setScale(s * (2 - squash), sy * (1 - 0.38 * up)).setRotation(tilt).setDepth(depth - 0.001);
      } else v.img.setOrigin(meta.ax / meta.w, meta.ay / meta.h);
      const sw = Q * 0.95 * look.scale * (c.air ? 0.8 : 1) * (1 - hop * 0.12);
      v.shadow?.setPosition(x, y + (c.air ? Q * 0.5 : Q * 0.05)).setDisplaySize(sw, sw * SIN * 0.7).setAlpha(c.air ? 0.35 : 0.6);
      if (c.hp < v.hp) { v.flash = time + 70; }
      v.hp = c.hp;
      for (const part of [v.img, ...(v.legs ?? [])]) {
        if (time < v.flash) part.setTintMode(Phaser.TintModes.FILL).setTint(0xffffff);
        else part.setTintMode(Phaser.TintModes.MULTIPLY).setTint(stunned ? 0xffff80 : snared ? 0xa0ff80 : slowed ? 0x9fdcff : hex(look.tint));
      }
      if (c.hp < c.maxHp) {
        const w = Q * 1.1 * Math.min(1.6, look.scale);
        const top = y - meta.ay * s * 0.62 - 4;
        hp.fillStyle(0x000000, 0.7).fillRect(x - w / 2 - 1, top - 1, w + 2, 5);
        const f = c.hp / c.maxHp;
        hp.fillStyle(f > 0.5 ? 0x4cff4c : f > 0.25 ? 0xffd040 : 0xff4040, 1).fillRect(x - w / 2, top, w * f, 3);
      }
    }
    for (const [id, v] of this.creeps) {
      if (live.has(id)) continue;
      for (const part of [v.img, ...(v.legs ?? [])]) this.tweens.add({ targets: part, alpha: 0, scaleX: part.scaleX * 1.4, scaleY: part.scaleY * 0.3, duration: 240, onComplete: () => part.destroy() });
      v.shadow?.destroy();
      this.creeps.delete(id);
    }
  }

  // Walkers are painted as one pose per direction. Cut each pose at the hips into a body and a left/right leg
  // (split at the foot anchor) so the legs can step alternately; the cut is LEG_CUT of the way down the painted figure.
  private buildLegFrames() {
    for (const [model, m] of Object.entries(this.iso.creeps)) {
      if (m.gait !== 'walk') continue;
      const tex = this.textures.get(`iso-creep:${model}`);
      const src = tex.getSourceImage() as HTMLImageElement;
      const cv = document.createElement('canvas');
      cv.width = src.width;
      cv.height = src.height;
      const cx = cv.getContext('2d', { willReadFrequently: true })!;
      cx.drawImage(src, 0, 0);
      const d = cx.getImageData(0, 0, cv.width, cv.height).data;
      const hips: number[] = [];
      for (let r = 0; r < m.rows; r++) {
        let top = m.h, bottom = 0;
        for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) if (d[((r * m.h + y) * cv.width + x) * 4 + 3] > 40) { top = Math.min(top, y); bottom = Math.max(bottom, y); }
        const hip = Math.max(1, Math.min(m.h - 2, Math.round(top + (bottom - top) * LEG_CUT)));
        hips.push(hip);
        tex.add(`b${r}`, 0, 0, r * m.h, m.w, hip);
        // Leg pieces start LEG_OVERLAP px above the cut (they draw behind the body) so no seam shows at the hip.
        tex.add(`l${r}`, 0, 0, r * m.h + hip - LEG_OVERLAP, Math.round(m.ax), m.h - hip + LEG_OVERLAP);
        tex.add(`r${r}`, 0, Math.round(m.ax), r * m.h + hip - LEG_OVERLAP, m.w - Math.round(m.ax), m.h - hip + LEG_OVERLAP);
      }
      this.hips.set(model, hips);
    }
  }

  private makeCreep(c: Creep, model: string, meta: SheetMeta): CreepView {
    const img = this.add.sprite(0, 0, `iso-creep:${model}`, 0);
    const shadow = this.add.image(0, 0, 'fx:shadow').setDepth(2.6);
    const legs = this.hips.has(model) && meta.gait === 'walk'
      ? [this.add.image(0, 0, `iso-creep:${model}`, 'l0'), this.add.image(0, 0, `iso-creep:${model}`, 'r0')] as [Phaser.GameObjects.Image, Phaser.GameObjects.Image]
      : undefined;
    const v: CreepView = { img, legs, shadow, dir: 0, px: c.x, py: c.y, hp: c.hp, flash: 0, phase: Math.random() * 8, dist: 0 };
    this.creeps.set(c.id, v);
    return v;
  }

  private syncProjectiles(g: Game) {
    const live = new Set<number>();
    for (const pr of g.projectiles) {
      live.add(pr.id);
      const kind = PROJECTILES[familyOf(pr.source).family];
      let v = this.projectiles.get(pr.id);
      const painted = !!this.iso.paint?.[`proj:${kind}`];
      if (!v && painted) {
        const img = this.add.image(0, 0, `proj:${kind}`);
        if (kind === 'orb') img.setTint(hex(TOWERS[pr.source].color));
        img.setScale((Q * (PAINTED_SIZE[kind] ?? 0.6)) / Math.max(img.width, img.height));
        v = { img, kind };
        this.projectiles.set(pr.id, v);
      }
      if (!v) {
        const ammo = AMMO[kind];
        const img = ammo ? this.add.image(0, 0, `iso-ammo:${ammo.key}`, 0) : this.add.image(0, 0, `proj:${kind}`).setBlendMode(Phaser.BlendModes.ADD);
        if (ammo?.tint) img.setTint(ammo.tint);
        if (!ammo && kind === 'orb') img.setTint(hex(TOWERS[pr.source].color));
        if (ammo) { const meta = this.iso.ammo[ammo.key]; img.setOrigin(meta.ax / meta.w, meta.ay / meta.h).setScale((Q / this.iso.ppu.ammo) * 0.8); }
        else img.setDisplaySize(Q * 1.2, Q * 1.2);
        v = { img, kind };
        this.projectiles.set(pr.id, v);
      }
      const remaining = Math.hypot(pr.tx - pr.x, pr.ty - pr.y);
      const t = pr.traveled / Math.max(1, pr.traveled + remaining);
      const lob = kind === 'rock' || kind === 'shell';
      const startH = 1.6;
      const endH = 0.4;
      const h = startH + (endH - startH) * t + (lob ? Math.sin(t * Math.PI) * Math.max(2.2, ((pr.traveled + remaining) / g.cell) * 0.9) : 0);
      const [x, y] = this.p(pr.x, pr.y);
      v.img.setPosition(x, y - h * HZ).setDepth(this.depthAt(pr.x, pr.y) + 60);
      const ammo = painted ? undefined : AMMO[kind];
      if (painted && lob) v.img.setRotation(t * Math.PI * 3);
      else if (ammo?.dirs) {
        const n = this.iso.ammo[ammo.key].cols;
        const a = Math.atan2(pr.ty - pr.y, pr.tx - pr.x);
        v.img.setFrame(((Math.round((a / (Math.PI * 2)) * n) % n) + n) % n);
      } else if (!ammo) {
        const [tx2, ty2] = this.p(pr.tx, pr.ty);
        v.img.setRotation(Math.atan2(ty2 - y, tx2 - x));
      }
    }
    for (const [id, v] of this.projectiles) {
      if (live.has(id)) continue;
      v.img.destroy();
      this.projectiles.delete(id);
    }
  }

  private handleEffects(g: Game) {
    for (const e of g.effects) {
      if (this.seen.has(e)) continue;
      this.seen.add(e);
      const [x1, y1] = this.p(e.x1, e.y1);
      const color = hex(e.color);
      if (e.kind === 'shot') {
        const [x2, y2] = this.p(e.x2, e.y2);
        this.instantShot(e, x1, y1 - HZ * 1.4, x2, y2 - HZ * 0.4);
      } else if (e.kind === 'hit') {
        this.burst('fx:spark', color, x1, y1 - HZ * 0.4, e.crit ? 14 : 5);
        if (e.crit) this.floatText(x1, y1 - Q, 'CRIT!', '#ff6060');
      } else if (e.kind === 'splash') {
        const fam = e.source ? familyOf(e.source).family : 'ground';
        const c = fam === 'fire' ? 0xff8030 : fam === 'frost' ? 0xbff0ff : 0xffd8a0;
        this.ring(x1, y1, (e.radius / g.cell) * Q, c);
        this.burst('fx:dot', c, x1, y1, fam === 'fire' ? 18 : 10);
        if ((fam === 'ground' || fam === 'shrapnel') && this.textures.exists('fx:puff')) this.burst('fx:puff', 0xd8ccb0, x1, y1, 5);
      } else if (e.kind === 'death') {
        this.burst('fx:spark', 0xffd040, x1, y1 - Q * 0.5, 10);
        this.coinPop(x1, y1 - Q * 0.6);
        const wave = WAVES.find((w) => w.id === e.source);
        this.floatText(x1, y1 - Q * 1.2, `+${wave ? g.bountyFor(wave) : 0}g`, '#ffd34d');
      } else if (e.kind === 'leak') {
        this.burst('fx:dot', 0xff3030, x1, y1, 30);
        this.ring(x1, y1, Q * 4, 0xff3030);
      }
    }
  }

  private instantShot(e: Effect, x1: number, y1: number, x2: number, y2: number) {
    const kind = e.source ? PROJECTILES[familyOf(e.source).family] : 'arrow';
    const pts: [number, number][] = [[x1, y1]];
    const n = kind === 'lightning' ? 7 : 1;
    for (let i = 1; i < n; i++) {
      const t = i / n;
      pts.push([x1 + (x2 - x1) * t + (Math.random() - 0.5) * 14, y1 + (y2 - y1) * t + (Math.random() - 0.5) * 14]);
    }
    pts.push([x2, y2]);
    this.bolts.push({ pts, color: kind === 'beam' ? 0x60ffff : kind === 'lightning' ? 0xa0c0ff : hex(e.color), ttl: 0.16, max: 0.16, width: kind === 'beam' ? 3 : 2 });
  }

  private drawBolts(dt: number) {
    const bg = this.boltG;
    bg.clear();
    for (const b of this.bolts) {
      b.ttl -= dt;
      const a = Math.max(0, b.ttl / b.max);
      const pts = b.pts.map(([x, y]) => new Phaser.Math.Vector2(x, y));
      bg.lineStyle(b.width * 3, b.color, a * 0.3).strokePoints(pts);
      bg.lineStyle(b.width, 0xffffff, a).strokePoints(pts);
    }
    this.bolts = this.bolts.filter((b) => b.ttl > 0);
  }

  private diamond(_o: Phaser.GameObjects.Graphics, cx: number, cy: number, w: number, h: number) {
    const c = this.ctrl.game.cell;
    const pts = [this.p(cx * c, cy * c), this.p((cx + w) * c, cy * c), this.p((cx + w) * c, (cy + h) * c), this.p(cx * c, (cy + h) * c)].map(([x, y]) => new Phaser.Math.Vector2(x, y));
    return pts;
  }

  private drawOverlay(g: Game, time: number) {
    const o = this.overlayG;
    o.clear();
    const sel = this.ctrl.selected;
    if (sel) {
      const [x, y] = this.towerScreen(sel);
      const pts = this.diamond(o, sel.cx, sel.cy, sel.def.size, sel.def.size);
      o.lineStyle(2, 0xffffff, 0.6 + 0.4 * Math.sin(time / 200)).strokePoints(pts, true);
      if (sel.def.range) {
        const r = ((sel.def.range + (sel.def.size * g.cell) / 2) / g.cell) * Q;
        this.rangeRing(o, x, y, r, 0xffffff, 0.07, [[Q * 0.12, 0x10200a, 0.18], [Q * 0.05, 0xfff6dc, 0.7]]);
      }
    }
    const ghost = this.ctrl.ghost();
    this.ghostBase.setVisible(!!ghost);
    this.ghostTurret.setVisible(false);
    if (!ghost) return;
    const tint = ghost.ok ? 0x80ff90 : 0xff6060;
    const R = 8;
    const gcx = ghost.x + ghost.def.size / 2;
    const gcy = ghost.y + ghost.def.size / 2;
    for (let cy = Math.floor(gcy - R); cy <= gcy + R; cy++) for (let cx = Math.floor(gcx - R); cx <= gcx + R; cx++) {
      if (cx < 0 || cy < 0 || cx >= g.cols || cy >= g.rows) continue;
      const d = Math.hypot(cx + 0.5 - gcx, cy + 0.5 - gcy);
      if (d > R) continue;
      const i = cy * g.cols + cx;
      const a = (1 - d / R) * 0.5;
      const pts = this.diamond(o, cx, cy, 1, 1);
      if (g.buildable[i] && !g.occupied[i]) o.lineStyle(1, 0xffffff, a * 0.5).strokePoints(pts, true);
      else if (g.walkable[i] && !g.occupied[i]) o.fillStyle(0xff6060, a * 0.3).fillPoints(pts, true);
    }
    const foot = this.diamond(o, ghost.x, ghost.y, ghost.def.size, ghost.def.size);
    o.fillStyle(tint, 0.3).fillPoints(foot, true);
    const meta = this.iso.towers[ghost.def.id];
    const c = g.cell;
    const [x, y] = this.p((ghost.x + ghost.def.size / 2) * c, (ghost.y + ghost.def.size / 2) * c);
    this.ghostBase.setTexture(`iso-tower:${ghost.def.id}`, 0).setTint(tint).setDepth(this.depthAt((ghost.x + ghost.def.size) * c, (ghost.y + ghost.def.size) * c) + 0.05);
    this.place(this.ghostBase, meta.base, x, y, Q / this.iso.ppu.tower);
    if (ghost.def.range) {
      const r = ((ghost.def.range + (ghost.def.size * c) / 2) / c) * Q;
      this.rangeRing(o, x, y, r, tint, 0.08, [[Q * 0.05, tint, 0.75]]);
    }
  }

  // Range ellipse clipped to the map rectangle so it never spills over the page or panel.
  private rangeRing(o: Phaser.GameObjects.Graphics, x: number, y: number, r: number, fill: number, fillA: number, strokes: [number, number, number][]) {
    const g = this.ctrl.game;
    const x0 = this.ox, y0 = this.oy, x1 = this.ox + g.cols * Q, y1 = this.oy + g.rows * Q * SIN;
    const raw: Phaser.Math.Vector2[] = [];
    for (let k = 0; k <= 128; k++) { const a = (k / 128) * Math.PI * 2; raw.push(new Phaser.Math.Vector2(x + Math.cos(a) * r, y + Math.sin(a) * r * SIN)); }
    const inside = (v: Phaser.Math.Vector2) => v.x >= x0 && v.x <= x1 && v.y >= y0 && v.y <= y1;
    o.fillStyle(fill, fillA).fillPoints(raw.map((v) => new Phaser.Math.Vector2(Phaser.Math.Clamp(v.x, x0, x1), Phaser.Math.Clamp(v.y, y0, y1))), true);
    for (const [w, c, a] of strokes) {
      o.lineStyle(w, c, a);
      let run: Phaser.Math.Vector2[] = [];
      for (const v of raw) {
        if (inside(v)) { run.push(v); continue; }
        if (run.length > 1) o.strokePoints(run);
        run = [];
      }
      if (run.length > 1) o.strokePoints(run);
    }
  }

  private emitter(texture: string, tint: number) {
    const key = `${texture}:${tint}`;
    let em = this.emitters.get(key);
    if (!em) {
      // Particle sizes are tuned for the 16px procedural textures; painted ones are larger.
      const k = 16 / this.textures.get(texture).getSourceImage().width;
      const puff = texture === 'fx:puff';
      em = this.add.particles(0, 0, texture, puff ? {
        lifespan: { min: 450, max: 900 }, speed: { min: 12, max: 55 }, scale: { start: 0.7 * k, end: 1.5 * k }, alpha: { start: 0.75, end: 0 },
        rotate: { min: 0, max: 360 }, gravityY: -25, tint, emitting: false,
      } : {
        lifespan: { min: 250, max: 650 }, speed: { min: 30, max: 140 }, scale: { start: 0.9 * k, end: 0 }, alpha: { start: 1, end: 0 },
        rotate: { min: 0, max: 360 }, gravityY: 120, tint, blendMode: 'ADD', emitting: false,
      }).setDepth(4500);
      this.emitters.set(key, em);
    }
    return em;
  }

  private burst(texture: string, tint: number, x: number, y: number, count: number) {
    this.emitter(texture, tint).explode(LOW ? Math.ceil(count / 2) : count, x, y);
  }

  private ring(x: number, y: number, radius: number, tint: number) {
    const ring = this.add.image(x, y, 'fx:ring').setDepth(4400).setTint(tint).setBlendMode(Phaser.BlendModes.ADD).setDisplaySize(4, 4 * SIN);
    this.tweens.add({ targets: ring, scaleX: (radius * 2) / ring.width, scaleY: (radius * 2 * SIN) / ring.height, alpha: 0, duration: 340, ease: 'Cubic.easeOut', onComplete: () => ring.destroy() });
  }

  private coinPop(x: number, y: number) {
    const coin = this.textures.exists('fx:coin')
      ? this.add.image(x, y, 'fx:coin').setDisplaySize(Q * 0.45, Q * 0.45).setDepth(4600)
      : this.add.image(x, y, 'fx:dot').setTint(0xffd34d).setDisplaySize(Q * 0.5, Q * 0.5).setDepth(4600);
    this.tweens.add({ targets: coin, y: y - Q * 1.4, duration: 320, ease: 'Quad.easeOut', yoyo: false, onComplete: () => this.tweens.add({ targets: coin, alpha: 0, scale: coin.scale * 0.4, duration: 220, onComplete: () => coin.destroy() }) });
  }

  private floatText(x: number, y: number, text: string, color: string) {
    const label = this.add.text(x, y, text, { fontFamily: 'system-ui', fontSize: '12px', color, fontStyle: 'bold', stroke: '#000', strokeThickness: 3 }).setOrigin(0.5).setDepth(6000).setResolution(3);
    label.setScale(0.6);
    this.tweens.add({ targets: label, scale: 1, duration: 140, ease: 'Back.easeOut' });
    this.tweens.add({ targets: label, y: y - 22, alpha: 0, delay: 250, duration: 650, ease: 'Quad.easeOut', onComplete: () => label.destroy() });
  }
}

async function isoIcons(art: Map<string, ArtSource>) {
  try {
    const m = (await (await fetch(BASE + 'sprites/iso/iso.json')).json()) as IsoManifest;
    const load = (file: string) => new Promise<HTMLImageElement>((ok, fail) => { const i = new Image(); i.onload = () => ok(i); i.onerror = fail; i.src = BASE + 'sprites/iso/' + file; });
    await Promise.all(Object.entries(m.towers).map(async ([id, t]) => {
      const c = document.createElement('canvas');
      c.width = t.base.w;
      c.height = t.base.h;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(await load(t.base.file), 0, 0);
      if (t.turret) ctx.drawImage(await load(t.turret.file), (t.turret.w * 4) % (t.turret.w * t.turret.cols), 0, t.turret.w, t.turret.h, 0, 0, t.turret.w, t.turret.h);
      art.set('icon:' + id, c);
    }));
  } catch (err) {
    console.warn('Iso icons unavailable', err);
  }
}

async function boot() {
  const ctrl = new Controller();
  const art = await loadArt();
  await isoIcons(art);
  mountPanel(ctrl, document.getElementById('panel')!, document.getElementById('overlay')!, art);
  applyDemo(ctrl);
  const stage = document.getElementById('stage')!;
  new Phaser.Game({
    type: Phaser.AUTO,
    parent: stage,
    backgroundColor: '#0c0e12',
    scale: { mode: Phaser.Scale.RESIZE, width: stage.clientWidth, height: stage.clientHeight },
    scene: new IsoScene(art, ctrl),
    audio: { noAudio: true },
  });
}

boot();

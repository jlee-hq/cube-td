import '../ui/style.css';
import * as Phaser from 'phaser';
import { Controller } from '../ui/controller';
import { mountPanel } from '../ui/panel';
import { applyDemo } from '../ui/demo';
import { loadArt, type ArtSource } from '../art/registry';
import { AIMS, PROJECTILES, familyOf, type ProjectileKind } from '../art/procedural';
import { TOWERS, WAVES } from '../core/data';
import type { Creep, Effect, Game, Tower } from '../core/sim';

const Q = 32;
const SIN = Math.sin((55 * Math.PI) / 180);
const HZ = Math.cos((55 * Math.PI) / 180) * Q;
const MAX_ZOOM = 2.5;
const BASE = import.meta.env.BASE_URL;
const LOW = window.matchMedia('(pointer: coarse)').matches || Math.min(screen.width, screen.height) < 700;

interface SheetMeta { half?: string; file: string; w: number; h: number; ax: number; ay: number; cols: number; rows: number; fps?: number }
interface IsoManifest {
  ppu: { tower: number; creep: number; ammo: number; map: Record<string, number> };
  towers: Record<string, { base: SheetMeta; turret?: SheetMeta }>;
  creeps: Record<string, SheetMeta>;
  ammo: Record<string, SheetMeta>;
  maps: Record<string, SheetMeta>;
  creepLook: Record<string, { model: string; tint: string; scale: number }>;
}

const hex = (css: string) => parseInt(css.slice(1), 16);
const AMMO: Partial<Record<ProjectileKind, { key: string; tint?: number; dirs: boolean }>> = {
  arrow: { key: 'weapon-ammo-arrow', dirs: true },
  bolt: { key: 'weapon-ammo-arrow', tint: 0x9fe8ff, dirs: true },
  bullet: { key: 'weapon-ammo-bullet', dirs: true },
  rock: { key: 'weapon-ammo-boulder', dirs: false },
  shell: { key: 'weapon-ammo-cannonball', dirs: false },
};
const GLOW: Partial<Record<string, number>> = { fire: 0xff7030, frost: 0x80e0ff, cube: 0x40ffff, storm: 0x7090ff, death: 0xa060ff, pulse: 0x40ffb0, snare: 0xa0ff60, super: 0xc070ff };

interface TowerView { base: Phaser.GameObjects.Image; turret?: Phaser.GameObjects.Image; glow?: Phaser.GameObjects.Image; defId: string; rot: number }
interface CreepView { img: Phaser.GameObjects.Sprite; shadow?: Phaser.GameObjects.Image; dir: number; px: number; py: number; hp: number; flash: number; phase: number }
interface ProjView { img: Phaser.GameObjects.Image; kind: ProjectileKind }
interface Bolt { pts: [number, number][]; color: number; ttl: number; max: number; width: number }

class IsoScene extends Phaser.Scene {
  private art: Map<string, ArtSource>;
  private ctrl: Controller;
  private iso!: IsoManifest;
  private mapImg!: Phaser.GameObjects.Image;
  private pathG!: Phaser.GameObjects.Graphics;
  private overlayG!: Phaser.GameObjects.Graphics;
  private hpG!: Phaser.GameObjects.Graphics;
  private boltG!: Phaser.GameObjects.Graphics;
  private ghostBase!: Phaser.GameObjects.Image;
  private ghostTurret!: Phaser.GameObjects.Image;
  private portals: Phaser.GameObjects.Image[] = [];
  private towers = new Map<number, TowerView>();
  private creeps = new Map<number, CreepView>();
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
    this.portals = ['portal:spawn', 'portal:exit'].map((k) => this.add.image(0, 0, k).setDepth(3).setBlendMode(Phaser.BlendModes.ADD));
    this.hpG = this.add.graphics().setDepth(5000);
    this.boltG = this.add.graphics().setDepth(4000).setBlendMode(Phaser.BlendModes.ADD);
    this.overlayG = this.add.graphics().setDepth(1);
    this.ghostBase = this.add.image(0, 0, '__DEFAULT').setAlpha(0.6).setVisible(false);
    this.ghostTurret = this.add.image(0, 0, '__DEFAULT').setAlpha(0.6).setVisible(false);
    this.syncMap(this.ctrl.game);
    this.scale.on('resize', () => this.fit(false));
    this.setupInput();
    if (import.meta.env.DEV && new URLSearchParams(location.search).has('fit')) this.fit(true);
  }

  private p(x: number, y: number): [number, number] {
    const cx = x / this.ctrl.game.cell;
    const cy = y / this.ctrl.game.cell;
    return [this.ox + cx * Q, this.oy + cy * Q * SIN];
  }

  private depthAt(x: number, y: number) { return 100 + (y + x * 0.01) / this.ctrl.game.cell; }

  private syncMap(g: Game) {
    const key = `${g.mode}:${g.cols}x${g.rows}`;
    if (key === this.routeKey) return;
    this.routeKey = key;
    const meta = this.iso.maps[g.mode];
    const s = (Q / this.iso.ppu.map[g.mode]) * (LOW && meta.half ? 2 : 1);
    const k = Q / this.iso.ppu.map[g.mode];
    this.mapW = meta.w * k;
    this.mapH = meta.h * k;
    this.ox = meta.ax * k;
    this.oy = meta.ay * k;
    this.mapImg.setTexture(`iso-map:${g.mode}`).setOrigin(0, 0).setPosition(0, 0).setScale(s);
    const wps = g.waypoints;
    [wps[0], wps[wps.length - 1]].forEach((r, i) => {
      const [x, y] = this.p(r.x + r.w / 2, r.y + r.h / 2);
      this.portals[i].setPosition(x, y).setDisplaySize(Q * 3.2, Q * 3.2 * SIN);
    });
    this.pathKey = '';
    this.fit(true);
  }

  private fit(reset: boolean) {
    const cam = this.cameras.main;
    this.minZoom = Math.min(cam.width / this.mapW, cam.height / this.mapH) * 0.98;
    const cover = Math.min(Math.max(cam.width / this.mapW, cam.height / this.mapH), this.minZoom * 2);
    if (reset) cam.setZoom(LOW ? Math.max(this.minZoom, cover) : this.minZoom);
    else if (cam.zoom < this.minZoom) cam.setZoom(this.minZoom);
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
    this.input.keyboard?.on('keydown-F', () => this.fit(true));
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
    this.portals.forEach((p, i) => p.setRotation(0).setAngle((time / 1000) * (i ? -60 : 80)));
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
    for (const v of this.towers.values()) { v.base.destroy(); v.turret?.destroy(); v.glow?.destroy(); }
    for (const v of this.creeps.values()) { v.img.destroy(); v.shadow?.destroy(); }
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
    this.dash = (this.dash + dt * 18) % 14;
    pg.lineStyle(2, 0xffe680, 0.7);
    let carry = -this.dash;
    for (let i = 1; i < this.pathPts.length; i++) {
      const [x1, y1] = this.pathPts[i - 1];
      const [x2, y2] = this.pathPts[i];
      const len = Math.hypot(x2 - x1, y2 - y1);
      let d = carry;
      while (d < len) {
        const a = Math.max(0, d), b = Math.min(len, d + 7);
        if (b > a) pg.lineBetween(x1 + ((x2 - x1) * a) / len, y1 + ((y2 - y1) * a) / len, x1 + ((x2 - x1) * b) / len, y1 + ((y2 - y1) * b) / len);
        d += 14;
      }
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
        this.burst('fx:dot', 0xd8c8a0, x, y, 14);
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
      for (const o of [v.base, v.turret, v.glow]) if (o) this.tweens.add({ targets: o, alpha: 0, scaleY: o.scaleY * 0.2, duration: 220, onComplete: () => o.destroy() });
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
      if (Math.hypot(dx, dy) > 0.5) v.dir = ((Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) % 8) + 8) % 8;
      v.px = c.x;
      v.py = c.y;
      const stunned = g.time < c.stunUntil;
      const snared = g.time < c.snaredUntil;
      const slowed = g.time < c.slowUntil;
      const frames = meta.cols;
      const speedMul = slowed ? 0.5 : stunned || snared ? 0 : 1;
      const col = frames > 1 ? Math.floor(((time / 1000) * (meta.fps ?? 8) * speedMul + v.phase)) % frames : 0;
      v.img.setFrame(v.dir * frames + col);
      const s = (Q / this.iso.ppu.creep) * look.scale * 1.6;
      v.img.setOrigin(meta.ax / meta.w, meta.ay / meta.h).setPosition(x + (stunned ? Math.sin(time / 30) * 1.5 : 0), y).setScale(s).setDepth(this.depthAt(c.x, c.y) + (c.air ? 50 : 0.5));
      if (c.hp < v.hp) { v.flash = time + 70; }
      v.hp = c.hp;
      if (time < v.flash) v.img.setTintMode(Phaser.TintModes.FILL).setTint(0xffffff);
      else {
        v.img.setTintMode(Phaser.TintModes.MULTIPLY);
        v.img.setTint(stunned ? 0xffff80 : snared ? 0xa0ff80 : slowed ? 0x9fdcff : hex(look.tint));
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
      this.tweens.add({ targets: v.img, alpha: 0, scaleX: v.img.scaleX * 1.4, scaleY: v.img.scaleY * 0.3, duration: 240, onComplete: () => v.img.destroy() });
      this.creeps.delete(id);
    }
  }

  private makeCreep(c: Creep, model: string, _meta: SheetMeta): CreepView {
    const img = this.add.sprite(0, 0, `iso-creep:${model}`, 0);
    const v: CreepView = { img, dir: 0, px: c.x, py: c.y, hp: c.hp, flash: 0, phase: Math.random() * 8 };
    this.creeps.set(c.id, v);
    return v;
  }

  private syncProjectiles(g: Game) {
    const live = new Set<number>();
    for (const pr of g.projectiles) {
      live.add(pr.id);
      const kind = PROJECTILES[familyOf(pr.source).family];
      let v = this.projectiles.get(pr.id);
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
      const ammo = AMMO[kind];
      if (ammo?.dirs) {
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
        if (fam === 'ground' || fam === 'shrapnel') this.cameras.main.shake(70, 0.0015);
      } else if (e.kind === 'death') {
        this.burst('fx:spark', 0xffd040, x1, y1 - Q * 0.5, 10);
        this.coinPop(x1, y1 - Q * 0.6);
        const wave = WAVES.find((w) => w.id === e.source);
        this.floatText(x1, y1 - Q * 1.2, `+${wave ? g.bountyFor(wave) : 0}g`, '#ffd34d');
      } else if (e.kind === 'leak') {
        this.burst('fx:dot', 0xff3030, x1, y1, 30);
        this.ring(x1, y1, Q * 4, 0xff3030);
        this.cameras.main.shake(300, 0.008);
        this.cameras.main.flash(250, 120, 0, 0);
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
        o.fillStyle(0x8fb3ff, 0.1).fillEllipse(x, y, r * 2, r * 2 * SIN);
        o.lineStyle(2, 0x8fb3ff, 0.9).strokeEllipse(x, y, r * 2, r * 2 * SIN);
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
      o.fillStyle(tint, 0.07).fillEllipse(x, y, r * 2, r * 2 * SIN);
      o.lineStyle(1.5, tint, 0.8).strokeEllipse(x, y, r * 2, r * 2 * SIN);
    }
  }

  private emitter(texture: string, tint: number) {
    const key = `${texture}:${tint}`;
    let em = this.emitters.get(key);
    if (!em) {
      em = this.add.particles(0, 0, texture, {
        lifespan: { min: 250, max: 650 }, speed: { min: 30, max: 140 }, scale: { start: 0.9, end: 0 }, alpha: { start: 1, end: 0 },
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
    this.tweens.add({ targets: ring, scaleX: (radius * 2) / 64, scaleY: (radius * 2 * SIN) / 64, alpha: 0, duration: 340, ease: 'Cubic.easeOut', onComplete: () => ring.destroy() });
  }

  private coinPop(x: number, y: number) {
    const coin = this.add.image(x, y, 'fx:dot').setTint(0xffd34d).setDisplaySize(Q * 0.5, Q * 0.5).setDepth(4600);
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

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { TOWERS, WAVES, type TowerDef } from '../core/data';
import { familyOf, type Family } from '../art/procedural';
import { terrain } from '../art/terrain';
import { Game } from '../core/sim';

export const ISO = { az: 0, el: (55 * Math.PI) / 180 };
const KENNEY = '/art-src/kenney-td/';
const MONSTERS = '/art-src/quaternius-monsters/';

const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.setClearColor(0x000000, 0);

const camDir = new THREE.Vector3(Math.cos(ISO.el) * Math.sin(ISO.az), Math.sin(ISO.el), Math.cos(ISO.el) * Math.cos(ISO.az));

function makeScene(shadowRadius: number) {
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xfff6e8, 0x6a7a58, 1.6));
  const sun = new THREE.DirectionalLight(0xfff2dc, 2.6);
  sun.position.set(-4, 9, -2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const s = shadowRadius;
  Object.assign(sun.shadow.camera, { left: -s, right: s, top: s, bottom: -s, near: 0.1, far: 60 });
  sun.shadow.bias = -0.0005;
  sun.shadow.radius = 4;
  scene.add(sun, sun.target);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(s * 4, s * 4), new THREE.ShadowMaterial({ opacity: 0.32 }));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);
  return { scene, sun };
}

interface Frame { left: number; right: number; top: number; bottom: number }

function frameFor(min: THREE.Vector3, max: THREE.Vector3, camera: THREE.OrthographicCamera): Frame {
  camera.position.copy(camDir).multiplyScalar(400);
  camera.up.set(0, 1, 0);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const inv = camera.matrixWorldInverse;
  const f: Frame = { left: Infinity, right: -Infinity, top: -Infinity, bottom: Infinity };
  for (const x of [min.x, max.x]) for (const y of [min.y, max.y]) for (const z of [min.z, max.z]) {
    const v = new THREE.Vector3(x, y, z).applyMatrix4(inv);
    f.left = Math.min(f.left, v.x); f.right = Math.max(f.right, v.x);
    f.top = Math.max(f.top, v.y); f.bottom = Math.min(f.bottom, v.y);
  }
  return f;
}

interface Sheet { url: string; w: number; h: number; ax: number; ay: number; cols: number; rows: number }

function renderSheet(scene: THREE.Scene, bounds: [THREE.Vector3, THREE.Vector3], ppu: number, rows: number, cols: number, pose: (row: number, col: number) => void): Sheet {
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 2000);
  const f = frameFor(bounds[0], bounds[1], camera);
  Object.assign(camera, f);
  camera.updateProjectionMatrix();
  const w = Math.ceil((f.right - f.left) * ppu);
  const h = Math.ceil((f.top - f.bottom) * ppu);
  renderer.setSize(w, h, false);
  const sheet = document.createElement('canvas');
  sheet.width = w * cols;
  sheet.height = h * rows;
  const ctx = sheet.getContext('2d')!;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    pose(r, c);
    renderer.render(scene, camera);
    ctx.drawImage(renderer.domElement, c * w, r * h);
  }
  return { url: sheet.toDataURL('image/png'), w, h, ax: -f.left * ppu, ay: f.top * ppu, cols, rows };
}

const gltf = new GLTFLoader();
const cache = new Map<string, THREE.Object3D>();
async function kenney(name: string): Promise<THREE.Object3D> {
  if (!cache.has(name)) cache.set(name, (await gltf.loadAsync(`${KENNEY}${name}.glb`)).scene);
  return cache.get(name)!.clone(true);
}

const shadowed = (o: THREE.Object3D) => { o.traverse((m) => { if ((m as THREE.Mesh).isMesh) { m.castShadow = true; m.receiveShadow = true; } }); return o; };

function tint(o: THREE.Object3D, color: string, amount: number) {
  const c = new THREE.Color(color);
  o.traverse((m) => {
    const mesh = m as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).map((mat) => {
      const cl = (mat as THREE.MeshStandardMaterial).clone();
      cl.color = new THREE.Color(1, 1, 1).lerp(c, amount);
      return cl;
    });
    mesh.material = Array.isArray(mesh.material) ? mats : mats[0];
  });
}

interface TowerPlan { shape: 'square' | 'round'; pieces: string[]; weapon?: string; crown?: string; tint?: [string, number]; weaponTint?: [string, number] }

function plan(def: TowerDef): TowerPlan {
  const { family, tier } = familyOf(def.id);
  const v = (t: number) => ['a', 'b', 'c'][Math.min(2, t)];
  const stack = (shape: 'square' | 'round', t: number) => {
    const p = [`tower-${shape}-bottom-a`];
    for (let i = 0; i < Math.min(2, Math.floor(t / 2)); i++) p.push(`tower-${shape}-middle-${v(t)}`);
    p.push(`tower-${shape}-top-${v(t)}`);
    return p;
  };
  const fam: Record<Family, () => TowerPlan> = {
    defense: () => ({ shape: 'square', pieces: stack('square', tier), weapon: 'weapon-ballista' }),
    ground: () => ({ shape: 'round', pieces: stack('round', tier), weapon: tier >= 3 ? 'weapon-cannon' : 'weapon-catapult' }),
    aa: () => ({ shape: 'square', pieces: stack('square', tier + 1), weapon: 'weapon-turret', weaponTint: ['#7fd4ff', 0.45] }),
    super: () => ({ shape: 'round', pieces: stack('round', Math.floor(tier / 2)), crown: 'tower-round-crystals', tint: ['#c9a2ff', 0.35 + tier * 0.04] }),
    snare: () => ({ shape: 'square', pieces: stack('square', 1), weapon: 'weapon-turret', tint: ['#9fe070', 0.4] }),
    frost: () => ({ shape: 'round', pieces: stack('round', 1), crown: 'tower-round-crystals', tint: ['#a8ecff', 0.55] }),
    facility: () => ({ shape: 'square', pieces: ['wood-structure-high'] }),
    minigun: () => ({ shape: 'square', pieces: stack('square', 2), weapon: 'weapon-turret', weaponTint: ['#ffe08a', 0.35] }),
    shrapnel: () => ({ shape: 'round', pieces: stack('round', 2), weapon: 'weapon-cannon', weaponTint: ['#9aa0aa', 0.5] }),
    death: () => ({ shape: 'square', pieces: [...stack('square', 2), 'tower-square-roof-c'], tint: ['#7a4fb0', 0.55] }),
    storm: () => ({ shape: 'round', pieces: [...stack('round', 2)], crown: 'tower-round-crystals', tint: ['#7f9cff', 0.5] }),
    pulse: () => ({ shape: 'round', pieces: stack('round', 1), crown: 'tower-round-crystals', tint: ['#5cf0c0', 0.5] }),
    fire: () => ({ shape: 'round', pieces: stack('round', 2), weapon: 'weapon-cannon', tint: ['#ff8a5a', 0.4], weaponTint: ['#ff6030', 0.45] }),
    cube: () => ({ shape: 'square', pieces: stack('square', 2), crown: 'tower-round-crystals', tint: ['#40e0e0', 0.55] }),
  };
  return fam[family]();
}

async function buildTower(def: TowerDef) {
  const p = plan(def);
  const base = new THREE.Group();
  let y = 0;
  for (const name of [...p.pieces, ...(p.crown ? [p.crown] : [])]) {
    const piece = await kenney(name);
    piece.position.y = y;
    base.add(piece);
    y += new THREE.Box3().setFromObject(piece).getSize(new THREE.Vector3()).y * 0.98;
  }
  if (p.tint) tint(base, ...p.tint);
  let weapon: THREE.Object3D | undefined;
  if (p.weapon) {
    weapon = await kenney(p.weapon);
    if (p.weaponTint) tint(weapon, ...p.weaponTint);
    weapon.position.y = y - 0.02;
  }
  const scale = def.size * 1.0;
  base.scale.setScalar(scale);
  shadowed(base);
  const pivot = new THREE.Group();
  if (weapon) { pivot.add(shadowed(weapon)); pivot.scale.setScalar(scale); }
  return { base, pivot, height: (y + (weapon ? 0.6 : 0)) * scale, scale };
}

export async function renderTower(def: TowerDef, ppu: number) {
  const { base, pivot, height, scale } = await buildTower(def);
  const r = def.size * 0.5 + 0.3;
  const bounds: [THREE.Vector3, THREE.Vector3] = [new THREE.Vector3(-r, 0, -r), new THREE.Vector3(r + 1, height + 0.2, r)];
  const { scene } = makeScene(def.size * 2 + 2);
  scene.add(base);
  const baseSheet = renderSheet(scene, bounds, ppu, 1, 1, () => {});
  scene.remove(base);
  let turret: Sheet | undefined;
  if (pivot.children.length) {
    const ghost = base.clone(true);
    ghost.traverse((m) => { const mesh = m as THREE.Mesh; if (mesh.isMesh) { mesh.material = new THREE.MeshBasicMaterial({ colorWrite: false }); mesh.castShadow = false; } });
    scene.children.filter((c) => (c as THREE.Mesh).isMesh).forEach((c) => scene.remove(c));
    scene.add(ghost, pivot);
    const DIRS = 16;
    turret = renderSheet(scene, bounds, ppu, 1, DIRS, (_r, c) => {
      const a = (c / DIRS) * Math.PI * 2;
      pivot.rotation.y = Math.atan2(Math.cos(a), Math.sin(a));
    });
  }
  void scale;
  return { base: baseSheet, turret };
}

interface CreepModel { file: string; kind: 'fbx' | 'glb'; clip?: string; scale: number; lift: number; yaw: number }
export const CREEP_MODELS: Record<string, CreepModel> = {
  skeleton: { file: 'Skeleton.fbx', kind: 'fbx', clip: 'Skeleton_Running', scale: 0.0019, lift: 0, yaw: 0 },
  slime: { file: 'Slime.fbx', kind: 'fbx', clip: 'Slime_Walk', scale: 0.0034, lift: 0, yaw: 0 },
  bat: { file: 'Bat.fbx', kind: 'fbx', clip: 'Bat_Flying', scale: 0.0022, lift: 0.5, yaw: 0 },
  dragon: { file: 'Dragon.fbx', kind: 'fbx', clip: 'Dragon_Flying', scale: 0.0019, lift: 0.5, yaw: 0 },
  ufo: { file: 'enemy-ufo-a', kind: 'glb', scale: 0.8, lift: 0.45, yaw: 0 },
  ufoB: { file: 'enemy-ufo-c', kind: 'glb', scale: 0.8, lift: 0.3, yaw: 0 },
};

export const CREEP_LOOK: Record<string, { model: keyof typeof CREEP_MODELS; tint: string; scale: number }> = Object.fromEntries(WAVES.map((w, i) => {
  const boss = i === 14 || i === 29;
  const scale = (0.85 + (0.45 * i) / 29) * (boss ? 1.3 : 1);
  const humanoid = ['hC26', 'hC27', 'hC28', 'hC30', 'hC31', 'lvl7', 'lvl9', 'lv11', 'lv14', 'lv15', 'lv19', 'lv22', 'lv23'];
  const beast = ['lv10', 'lv13', 'lv18', 'lv25', 'lv27', 'lv29', 'uC32', 'lv26'];
  const model: keyof typeof CREEP_MODELS = w.id === 'lv30' ? 'ufo' : w.id === 'lv21' ? 'ufoB' : humanoid.includes(w.id) ? 'skeleton' : beast.includes(w.id) ? 'slime'
    : ['nC51', 'lvl8', 'lv12', 'lv20'].includes(w.id) ? 'bat' : 'dragon';
  const palette = ['#ffffff', '#cfe8b0', '#d8d8e0', '#f0b8e0', '#a8c8ff', '#9ab0ff', '#a8e090', '#b0b0c0', '#c090ff', '#e0a070', '#a0e070', '#90b8e0', '#e8d0a0', '#e0a0ff', '#e8f0e0', '#a0e0ff', '#d0e0b0', '#c08860', '#b08050', '#c890ff', '#c0ffff', '#80d0a0', '#a0c080', '#80e080', '#e0b080', '#ff9090', '#f0f8ff', '#e0b880', '#f0d080', '#ffffff'];
  return [w.id, { model, tint: palette[i % palette.length], scale }];
}));

const fbx = new FBXLoader();
export async function renderCreep(key: keyof typeof CREEP_MODELS, ppu: number) {
  const m = CREEP_MODELS[key];
  const obj = m.kind === 'fbx' ? await fbx.loadAsync(`${MONSTERS}${m.file}`) : await kenney(m.file);
  const holder = new THREE.Group();
  obj.scale.setScalar(m.scale);
  obj.position.y = m.lift;
  holder.add(shadowed(obj));
  const mixer = new THREE.AnimationMixer(obj);
  const clip = m.clip ? obj.animations.find((a) => a.name.includes(m.clip!)) : undefined;
  const action = clip ? mixer.clipAction(clip) : undefined;
  action?.play();
  const box = new THREE.Box3().setFromObject(holder);
  const r = Math.max(box.max.x, -box.min.x, box.max.z, -box.min.z) * 1.15 + 0.1;
  const bounds: [THREE.Vector3, THREE.Vector3] = [new THREE.Vector3(-r, 0, -r), new THREE.Vector3(r + 0.6, box.max.y * 1.15 + 0.1, r)];
  const { scene } = makeScene(3);
  scene.add(holder);
  const DIRS = 8;
  const FRAMES = clip ? 8 : 1;
  const sheet = renderSheet(scene, bounds, ppu, DIRS, FRAMES, (row, col) => {
    const a = (row / DIRS) * Math.PI * 2;
    holder.rotation.y = Math.atan2(Math.cos(a), Math.sin(a)) + m.yaw;
    if (clip) mixer.setTime((col / FRAMES) * clip.duration);
    if (!clip) obj.position.y = m.lift;
  });
  return { ...sheet, fps: clip ? FRAMES / clip.duration : 0 };
}

export async function renderAmmo(name: string, ppu: number, dirs: number) {
  const obj = shadowed(await kenney(name));
  obj.scale.setScalar(1.4);
  const holder = new THREE.Group();
  holder.add(obj);
  const { scene } = makeScene(2);
  scene.children.filter((c) => (c as THREE.Mesh).isMesh).forEach((c) => scene.remove(c));
  scene.add(holder);
  const b = new THREE.Box3().setFromObject(holder);
  const r = Math.max(b.max.x, -b.min.x, b.max.z, -b.min.z, b.max.y, -b.min.y) + 0.05;
  return renderSheet(scene, [new THREE.Vector3(-r, -r, -r), new THREE.Vector3(r, r, r)], ppu, 1, dirs, (_r, c) => {
    const a = (c / dirs) * Math.PI * 2;
    holder.rotation.y = Math.atan2(Math.cos(a), Math.sin(a));
  });
}

export async function renderMap(mode: 'solo' | 'original', ppu: number) {
  const g = new Game({ mode });
  const W = g.cols, H = g.rows;
  const { scene, sun } = makeScene(Math.max(W, H));
  const groundTex = new THREE.CanvasTexture(terrain(g, Math.max(8, Math.round(4096 / Math.max(W, H))), { walls: false }));
  groundTex.colorSpace = THREE.SRGBColorSpace;
  groundTex.anisotropy = 8;
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(W, H), new THREE.MeshStandardMaterial({ map: groundTex, roughness: 1 }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(W / 2, 0, H / 2);
  ground.receiveShadow = true;
  scene.add(ground);
  sun.position.set(W / 2 - 14, 30, H / 2 - 8);
  sun.target.position.set(W / 2, 0, H / 2);
  const s = Math.max(W, H) * 0.8;
  Object.assign(sun.shadow.camera, { left: -s, right: s, top: s, bottom: -s, far: 120 });
  sun.shadow.mapSize.set(4096, 4096);
  sun.shadow.camera.updateProjectionMatrix();

  const wallH = 0.75;
  const geo = new THREE.BoxGeometry(1, wallH, 1);
  const cells: number[] = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (!g.walkable[y * W + x]) cells.push(y * W + x);
  const stone = new THREE.MeshStandardMaterial({ color: 0x8e8778, roughness: 0.9 });
  const walls = new THREE.InstancedMesh(geo, stone, cells.length);
  const m = new THREE.Matrix4();
  const col = new THREE.Color();
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  cells.forEach((i, k) => {
    const x = i % W, y = Math.floor(i / W);
    const h = 0.92 + rnd() * 0.16;
    m.compose(new THREE.Vector3(x + 0.5, (wallH * h) / 2, y + 0.5), new THREE.Quaternion(), new THREE.Vector3(1, h, 1));
    walls.setMatrixAt(k, m);
    walls.setColorAt(k, col.setHSL(0.09 + rnd() * 0.03, 0.12, 0.5 + rnd() * 0.08));
  });
  walls.castShadow = true;
  walls.receiveShadow = true;
  scene.add(walls);
  const capGeo = new THREE.BoxGeometry(1.02, 0.08, 1.02);
  const cap = new THREE.InstancedMesh(capGeo, new THREE.MeshStandardMaterial({ color: 0xb8ae98, roughness: 0.8 }), cells.length);
  cells.forEach((i, k) => {
    const x = i % W, y = Math.floor(i / W);
    walls.getMatrixAt(k, m);
    const p = new THREE.Vector3().setFromMatrixPosition(m);
    const sc = new THREE.Vector3().setFromMatrixScale(m);
    m.compose(new THREE.Vector3(x + 0.5, p.y * 2 + 0.02, y + 0.5), new THREE.Quaternion(), new THREE.Vector3(1, 1, 1));
    void sc;
    cap.setMatrixAt(k, m);
  });
  cap.castShadow = true;
  cap.receiveShadow = true;
  scene.add(cap);

  const border = (x: number, y: number) => x === 0 || y === 0 || x === W - 1 || y === H - 1;
  const decorations = ['detail-tree', 'detail-tree-large', 'detail-rocks', 'detail-tree'];
  for (const i of cells) {
    const x = i % W, y = Math.floor(i / W);
    if (!border(x, y) && rnd() > 0.06) continue;
    if (rnd() > (border(x, y) ? 0.55 : 1)) continue;
    const d = await kenney(decorations[Math.floor(rnd() * decorations.length)]);
    d.position.set(x + 0.5 + (rnd() - 0.5) * 0.3, wallH + 0.04, y + 0.5 + (rnd() - 0.5) * 0.3);
    d.rotation.y = rnd() * Math.PI * 2;
    d.scale.setScalar(1.1 + rnd() * 0.6);
    scene.add(shadowed(d));
  }

  scene.children.filter((c) => c instanceof THREE.Mesh && (c.material as THREE.Material).type === 'ShadowMaterial').forEach((c) => scene.remove(c));
  scene.translateX(0);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 2000);
  const target = new THREE.Vector3(0, 0, 0);
  const f = frameFor(new THREE.Vector3(0, 0, 0), new THREE.Vector3(W, wallH + 1.2, H), camera);
  void target;
  Object.assign(camera, f);
  camera.updateProjectionMatrix();
  const w = Math.ceil((f.right - f.left) * ppu);
  const h = Math.ceil((f.top - f.bottom) * ppu);
  renderer.setSize(w, h, false);
  renderer.render(scene, camera);
  return { url: renderer.domElement.toDataURL('image/png'), w, h, ax: -f.left * ppu, ay: f.top * ppu };
}

export async function renderAll(ppu: { tower: number; creep: number; ammo: number; map: Record<string, number> }) {
  const out: Record<string, unknown> = { ppu, towers: {}, creeps: {}, ammo: {}, maps: {}, creepLook: CREEP_LOOK };
  for (const def of Object.values(TOWERS)) (out.towers as Record<string, unknown>)[def.id] = await renderTower(def, ppu.tower);
  for (const key of Object.keys(CREEP_MODELS) as (keyof typeof CREEP_MODELS)[]) (out.creeps as Record<string, unknown>)[key] = await renderCreep(key, ppu.creep);
  for (const [name, dirs] of [['weapon-ammo-arrow', 16], ['weapon-ammo-boulder', 1], ['weapon-ammo-cannonball', 1], ['weapon-ammo-bullet', 16]] as const) (out.ammo as Record<string, unknown>)[name] = await renderAmmo(name, ppu.ammo, dirs);
  for (const [mode, p] of Object.entries(ppu.map)) (out.maps as Record<string, unknown>)[mode] = await renderMap(mode as 'solo' | 'original', p);
  return out;
}

(window as unknown as { renderAll: typeof renderAll }).renderAll = renderAll;

export async function exportSpec(ppu: { tower: number; creep: number; ammo: number; map: Record<string, number> }) {
  const spec: Record<string, unknown> = { az: (ISO.az * 180) / Math.PI, el: (ISO.el * 180) / Math.PI, ppu, towers: [], creeps: [], ammo: [], maps: [], creepLook: CREEP_LOOK };
  const parts = (root: THREE.Object3D, rootScale: number) => root.children.map((c) => ({ file: `kenney-td/${c.userData.file}.glb`, y: c.position.y * rootScale, scale: rootScale, tint: c.userData.tint ?? null }));
  for (const def of Object.values(TOWERS)) {
    const p = plan(def);
    const scale = def.size * 1.0;
    const base: { file: string; y: number; scale: number; tint: [string, number] | null }[] = [];
    let y = 0;
    for (const name of [...p.pieces, ...(p.crown ? [p.crown] : [])]) {
      const piece = await kenney(name);
      base.push({ file: `kenney-td/${name}.glb`, y: y * scale, scale, tint: p.tint ?? null });
      y += new THREE.Box3().setFromObject(piece).getSize(new THREE.Vector3()).y * 0.98;
    }
    const weapon = p.weapon ? { file: `kenney-td/${p.weapon}.glb`, y: (y - 0.02) * scale, scale, tint: p.weaponTint ?? null } : null;
    const height = (y + (weapon ? 0.6 : 0)) * scale;
    const r = def.size * 0.5 + 0.3;
    (spec.towers as unknown[]).push({ id: def.id, base, weapon, bounds: [[-r, 0, -r], [r + 1, height + 0.2, r]], dirs: 16 });
  }
  void parts;
  for (const [key, m] of Object.entries(CREEP_MODELS)) {
    const obj = m.kind === 'fbx' ? await fbx.loadAsync(`${MONSTERS}${m.file}`) : await kenney(m.file);
    obj.scale.setScalar(m.scale);
    const box = new THREE.Box3().setFromObject(obj);
    const r = Math.max(box.max.x, -box.min.x, box.max.z, -box.min.z) * 1.15 + 0.1;
    const clip = m.clip ? obj.animations.find((a) => a.name.includes(m.clip!)) : undefined;
    (spec.creeps as unknown[]).push({ key, file: m.kind === 'fbx' ? `quaternius-monsters/${m.file}` : `kenney-td/${m.file}.glb`, kind: m.kind, clip: m.clip ?? null, height: box.max.y - box.min.y, lift: m.lift, bounds: [[-r, 0, -r], [r + 0.6, (box.max.y - box.min.y + m.lift) * 1.15 + 0.1, r]], dirs: 8, frames: clip ? 8 : 1, fps: clip ? 8 / clip.duration : 0 });
  }
  for (const [name, dirs] of [['weapon-ammo-arrow', 16], ['weapon-ammo-boulder', 1], ['weapon-ammo-cannonball', 1], ['weapon-ammo-bullet', 16]] as const) {
    const obj = await kenney(name);
    obj.scale.setScalar(1.4);
    const b = new THREE.Box3().setFromObject(obj);
    const r = Math.max(b.max.x, -b.min.x, b.max.z, -b.min.z, b.max.y, -b.min.y) + 0.05;
    (spec.ammo as unknown[]).push({ name, file: `kenney-td/${name}.glb`, scale: 1.4, bounds: [[-r, -r, -r], [r, r, r]], dirs });
  }
  for (const mode of Object.keys(ppu.map) as ('solo' | 'original')[]) {
    const g = new Game({ mode });
    const W = g.cols, H = g.rows;
    const tex = terrain(g, Math.max(8, Math.round(4096 / Math.max(W, H))), { walls: false }).toDataURL('image/png');
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
    const walls: number[][] = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (!g.walkable[y * W + x]) walls.push([x, y, +(0.75 * (0.92 + rnd() * 0.16)).toFixed(3), +(0.5 + rnd() * 0.08).toFixed(3)]);
    const deco: unknown[] = [];
    const names = ['detail-tree', 'detail-tree-large', 'detail-rocks', 'detail-tree'];
    for (const [x, y] of walls) {
      const border = x === 0 || y === 0 || x === W - 1 || y === H - 1;
      if (!border && rnd() > 0.06) continue;
      if (rnd() > (border ? 0.55 : 1)) continue;
      deco.push({ file: `kenney-td/${names[Math.floor(rnd() * names.length)]}.glb`, x: x + 0.5 + (rnd() - 0.5) * 0.3, y: y + 0.5 + (rnd() - 0.5) * 0.3, z: 0.79, rot: rnd() * Math.PI * 2, scale: 1.1 + rnd() * 0.6 });
    }
    (spec.maps as unknown[]).push({ mode, W, H, ground: tex, walls, deco, bounds: [[0, 0, 0], [W, 1.95, H]] });
  }
  return spec;
}

(window as unknown as { exportSpec: typeof exportSpec }).exportSpec = exportSpec;

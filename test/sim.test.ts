import { describe, expect, it } from 'vitest';
import { Game } from '../src/core/sim';
import { TOWERS, WAVES } from '../src/core/data';
import { runBot } from '../src/core/bot';

const run = (g: Game, seconds: number) => { for (let i = 0; i < seconds * 10; i++) g.update(0.1); };

describe('Game', () => {
  it('has a valid path through all waypoints', () => {
    const g = new Game({ seed: 1 });
    expect(g.fields.length).toBe(g.waypoints.length);
  });

  it('rejects a placement that would seal the lane', () => {
    const g = new Game({ seed: 1 });
    g.start('easy');
    g.gold = 1000;
    for (const [x, y] of [[7, 9], [9, 9], [11, 9], [20, 9]]) expect(g.place('oC33', x, y).ok).toBe(true);
    expect(g.place('oC33', 21, 11)).toEqual({ ok: false, reason: 'blocks' });
  });

  it('refunds point value on sell and charges upgrade cost', () => {
    const g = new Game({ seed: 1 });
    g.start('easy');
    expect(g.place('oC33', 8, 5).ok).toBe(true);
    const t = g.towers[0];
    expect(g.gold).toBe(18);
    expect(g.upgrade(t.id)).toBe(true);
    expect(g.gold).toBe(14);
    expect(g.sell(t.id)).toBe(true);
    expect(g.gold).toBe(20);
  });

  it('leaks the first creep with no defence and loses on 1 life', () => {
    const g = new Game({ seed: 1 });
    g.start('easy');
    g.lives = 1;
    run(g, 200);
    expect(g.phase).toBe('lost');
    expect(g.leaks).toBe(1);
  });

  it('clears level 1 with a few towers and pays bounty + round bonus', () => {
    const g = new Game({ seed: 1 });
    g.start('easy');
    for (const [x, y] of [[8, 5], [10, 5], [12, 5], [14, 5]]) expect(g.place('oC33', x, y).ok).toBe(true);
    for (let i = 0; i < 1500 && g.phase !== 'break'; i++) g.update(0.1);
    expect(g.kills).toBe(10);
    expect(g.phase).toBe('break');
    expect(g.gold).toBe(20 - 8 + 10 * g.bountyFor(WAVES[0]) + 5);
  });

  it('applies difficulty hp tables with bug fixes on and original caps off', () => {
    const raw = { hpByLevel: [] };
    const fixed = new Game({ seed: 1, rules: raw });
    fixed.start('usg');
    const orig = new Game({ seed: 1, bugfixes: false, rules: raw });
    orig.start('usg');
    expect(fixed.creepHpFor(WAVES[0])).toBe(600);
    expect(orig.creepHpFor(WAVES[0])).toBe(400);
    const n = new Game({ bugfixes: false, rules: raw }); n.start('normal');
    expect(n.creepHpFor(WAVES[12])).toBe(15000);
  });

  it('every upgrade chain resolves to known towers', () => {
    for (const t of Object.values(TOWERS)) if (t.upgradesTo) expect(TOWERS[t.upgradesTo]).toBeDefined();
  });

  it('a well-funded maze can win all 30 levels', () => {
    const g = new Game({ seed: 2 });
    g.start('easy');
    g.gold = 1e7;
    expect(g.place('hC09', 1, 5).ok).toBe(true);
    expect(g.buyCopter('super')).toBe(true);
    let built = 0;
    for (let y = 1; y < 35; y += 2) for (let x = 1; x < 23; x += 2) {
      if (built < 60 && g.place('h000', x, y).ok) built++;
    }
    for (const t of g.towers) while (g.upgrade(t.id));
    expect(built).toBe(60);
    expect(g.towers.filter((t) => t.def.id === 'h007').length).toBe(built);
    while (!g.over && g.time < 4000) run(g, 10);
    expect(g.phase).toBe('won');
  }, 120_000);

  it('pathLengthIf reports longer paths for maze walls and null for blocking spots', () => {
    const g = new Game({ seed: 1 });
    g.start('easy');
    g.gold = 1000;
    const base = g.pathLength();
    for (const [x, y] of [[7, 9], [9, 9], [11, 9], [20, 9]]) g.place('oC33', x, y);
    expect(g.pathLengthIf('oC33', 21, 11)).toBeNull();
    expect(g.pathLength()).toBeGreaterThanOrEqual(base);
  });

  it('bot only spends earned gold and survives the early game on Easy', () => {
    const r = runBot(Game, 'easy', { strategy: 'defense' }, 1);
    expect(r.goldLeft).toBeGreaterThanOrEqual(0);
    expect(r.level).toBeGreaterThanOrEqual(8);
  }, 60_000);

  it('applies the solo rule set', () => {
    const solo = new Game({ seed: 1 });
    solo.start('easy');
    expect(solo.gold).toBe(20);
    expect(solo.lives).toBe(3);
    expect(solo.bountyFor(WAVES[2])).toBe(5);
    expect(solo.creepHpFor(WAVES[3])).toBe(708);
    expect(solo.armorFor(WAVES[20])).toBe(5);
    solo.level = 10;
    expect(solo.roundBonus()).toBe(35);
  });

  it('uses the tall 24x36 map and routes through the central cube', () => {
    const solo = new Game({ seed: 1 });
    expect([solo.cols, solo.rows]).toEqual([24, 36]);
    expect(Number.isFinite(solo.pathLength())).toBe(true);
    const inCube = solo.previewPath().map(([x, y]) => x > 6 * 64 && x < 18 * 64 && y > 15 * 64 && y < 23 * 64);
    const entries = inCube.filter((v, i) => v && !inCube[i - 1]).length;
    expect(entries).toBeGreaterThanOrEqual(1);
  });

  it('send next wave skips timers, pays the early-call bonus, and overlaps once spawning is done', () => {
    const g = new Game({ seed: 1 });
    g.start('easy');
    const gold = g.gold;
    expect(g.earlyCallReward()).toBe(2);
    expect(g.sendNext()).toBe(true);
    expect(g.gold).toBe(gold + 2);
    run(g, 1);
    expect(g.phase).toBe('wave');
    expect(g.canSendNext()).toBe(false);
    expect(g.sendNext()).toBe(false);
    g.lives = 99;
    run(g, 52);
    expect(g.spawned).toBe(10);
    const before = g.gold;
    expect(g.sendNext()).toBe(true);
    expect(g.level).toBe(1);
    expect(g.spawned).toBe(0);
    expect(g.gold).toBe(before + 5);
  });

  it('damage lands when the projectile arrives, not when the tower fires', () => {
    const g = new Game({ seed: 1 });
    g.start('easy');
    g.gold = 100;
    g.lives = 99;
    expect(g.place('oC33', 8, 5).ok).toBe(true);
    let fired = false;
    for (let i = 0; i < 2000 && !fired; i++) {
      g.update(1 / 30);
      fired = g.projectiles.length > 0;
    }
    expect(fired).toBe(true);
    const p = g.projectiles[0];
    const target = g.creeps.find((c) => c.id === p.targetId)!;
    const hp = target.hp;
    expect(hp).toBe(target.maxHp);
    g.update(1 / 30);
    if (g.projectiles.some((q) => q.id === p.id)) expect(target.hp).toBe(hp);
    for (let i = 0; i < 120 && g.projectiles.some((q) => q.id === p.id); i++) g.update(1 / 30);
    expect(g.projectiles.some((q) => q.id === p.id)).toBe(false);
    expect(target.hp).toBeLessThan(hp);
  });

  it('ground-tower cannonballs fly to a fixed spot and splash there instead of homing', () => {
    const g = new Game({ seed: 1 });
    g.start('easy');
    g.gold = 100;
    g.lives = 99;
    expect(g.place('oC35', 8, 5).ok).toBe(true);
    let p = g.projectiles[0];
    for (let i = 0; i < 2000 && !p; i++) { g.update(1 / 30); p = g.projectiles[0]; }
    expect(p).toBeDefined();
    expect(p.targetId).toBe(0);
    const [tx, ty] = [p.tx, p.ty];
    while (g.projectiles.includes(p)) {
      g.update(1 / 30);
      expect([p.tx, p.ty]).toEqual([tx, ty]);
    }
    const hit = g.effects.find((e) => e.kind === 'hit' && e.source === 'oC35');
    expect(hit && [hit.x1, hit.y1]).toEqual([tx, ty]);
  });
});


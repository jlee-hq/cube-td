import type { Controller } from './controller';
import { SHOWCASE_BUILDS, SHOWCASE_FACILITY } from '../core/showcase';

export function applyDemo(ctrl: Controller) {
  if (!import.meta.env.DEV || !new URLSearchParams(location.search).has('demo')) return;
  const g = ctrl.game;
  g.start('easy');
  g.gold = 100000;
  g.level = 14;
  g.place('hC09', ...SHOWCASE_FACILITY);
  g.buyCopter('super');
  g.buyCopter('advanced');
  const builds = SHOWCASE_BUILDS;
  g.lives = 99;
  const walk = new URLSearchParams(location.search).get('demo') === 'walk';
  for (const [id, x, y, ups] of walk ? builds.filter(([id]) => ['oC33', 'oC35', 'oC45', 'oC48', 'oC02'].includes(id)) : builds) {
    if (!g.place(id, x, y).ok) continue;
    const t = g.towers[g.towers.length - 1];
    for (let i = 0; i < ups; i++) g.upgrade(t.id);
  }
  g.phaseTimer = 0;
  for (let i = 0; i < 450; i++) g.update(0.1);
  ctrl.selectedId = g.towers.find((t) => t.def.id === 'oC49')?.id ?? 0;
  ctrl.changed();
  window.dispatchEvent(new Event('pointerdown'));
}

import assert from 'node:assert/strict';
import { frameOrigin, frameTransform, viewport } from '../src/render/viewport.ts';

const v = viewport(1000, 800, 1, 4096);
const base = { x: 200, y: -50, zoom: 2 };
assert.deepEqual(v, { w: 1000, h: 800, px: 120, py: 96 });
assert.equal(frameTransform(v, base, base), 'translate3d(-120px,-96px,0) scale(1)');
assert.equal(frameTransform(v, base, { ...base, x: 320, y: -146 }), 'translate3d(0px,-192px,0) scale(1)');
for (const delta of [{ x: 321 }, { x: 79 }, { y: 47 }, { y: -147 }, { zoom: 2.5 }, { zoom: 1.6 }]) {
  assert.equal(frameTransform(v, base, { ...base, ...delta }), null);
}
// Масштаб допустим, но зум вокруг левого верхнего угла оставил бы щель справа.
assert.equal(frameTransform(viewport(2000, 800, 2, 4096), base, { x: 180, y: -45, zoom: 1.8 }), null);
assert.equal(viewport(2048, 1200, 2, 4096).px, 0);
assert.ok(frameTransform(v, base, { x: 170, y: -95, zoom: 2.2 }));
// При движении влево и вниз запас увеличивается именно с тех сторон, откуда появится содержимое.
const moved = { ...base, x: 60, y: 60 };
const origin = frameOrigin(v, base, moved);
assert.deepEqual(origin, { x: 24, y: 172 });
assert.equal(frameTransform(v, moved, moved, origin), 'translate3d(-24px,-172px,0) scale(1)');
assert.ok(frameTransform(v, moved, { ...moved, x: -156, y: 232 }, origin));
assert.equal(frameTransform(v, moved, { ...moved, x: -157 }, origin), null);
assert.equal(frameTransform(v, moved, { ...moved, y: 233 }, origin), null);
assert.equal(frameTransform(v, moved, { ...moved, x: 85 }, origin), null);
assert.deepEqual(frameOrigin(v, null, moved), { x: v.px, y: v.py });
assert.deepEqual(frameOrigin(v, base, { ...moved, zoom: 2.1 }), { x: v.px, y: v.py });
assert.ok(frameTransform(v, base, { x: 140, y: -140, zoom: 2.4 }));
console.log('Границы кадра при панорамировании и зуме проверены.');

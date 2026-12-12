import assert from 'node:assert/strict';
import { frameTransform, viewport } from '../src/render/viewport.ts';

const v = viewport(1000, 800, 1, 4096);
const base = { x: 200, y: -50, zoom: 2 };
assert.deepEqual(v, { w: 1000, h: 800, px: 120, py: 96 });
assert.equal(frameTransform(v, base, base), 'translate3d(-120px,-96px,0) scale(1)');
assert.equal(frameTransform(v, base, { ...base, x: 320, y: -146 }), 'translate3d(0px,-192px,0) scale(1)');
for (const delta of [{ x: 321 }, { x: 79 }, { y: 47 }, { y: -147 }, { zoom: 2.4 }, { zoom: 1.7 }]) {
  assert.equal(frameTransform(v, base, { ...base, ...delta }), null);
}
// Масштаб допустим, но зум вокруг левого верхнего угла оставил бы щель справа.
assert.equal(frameTransform(viewport(2000, 800, 2, 4096), base, { x: 180, y: -45, zoom: 1.8 }), null);
assert.equal(viewport(2048, 1200, 2, 4096).px, 0);
assert.ok(frameTransform(v, base, { x: 170, y: -95, zoom: 2.2 }));
console.log('Границы кадра при панорамировании и зуме проверены.');

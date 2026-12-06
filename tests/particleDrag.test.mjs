import test from 'node:test';
import assert from 'node:assert/strict';
import { createParticleDrag } from '../src/lib/particleDrag.mjs';

test('grab point follows immediately, distant particles lag within a cohesive limit and settle', () => {
    const drag = createParticleDrag();
    drag.begin(-80, 0); drag.move(100, 30);
    assert.equal(drag.weight(-80, 0), 0);
    assert.ok(drag.weight(100, 0) > .8);
    assert.ok(Math.hypot(drag.x, drag.y) <= 24.00001);
    assert.ok(drag.x < 0 && drag.y < 0, 'Lag opposes the actual drag displacement');
    drag.end();
    for (let i = 0; i < 14; i++) drag.step(1/60);
    assert.ok(Math.hypot(drag.x, drag.y) < .3, 'Nearly settled within 234ms');
    for (let i = 0; i < 30; i++) drag.step(1/60);
    assert.equal(drag.x, 0); assert.equal(drag.y, 0);
});
test('drag state is isolated, frame-rate independent, and resets without stale motion', () => {
    const a = createParticleDrag(), b = createParticleDrag(), idle = createParticleDrag();
    for (const d of [a,b]) { d.begin(0,0);d.move(6,-2);d.end(); }
    for (let i=0;i<6;i++)a.step(1/60);
    for (let i=0;i<3;i++)b.step(1/30);
    assert.ok(Math.abs(a.x-b.x)<1e-8);
    assert.equal(idle.x,0);
    a.reset();a.move(20,20);assert.equal(a.x,0);
});

test('normal-sized mascot has visibly different response at the grab point and distant edge', () => {
    const drag = createParticleDrag();drag.begin(0,0);
    for(let i=0;i<6;i++){drag.move(8,0);drag.step(1/60);}
    const near=Math.abs(drag.x*drag.weight(0,0))*156/300;
    const far=Math.abs(drag.x*drag.weight(115,0))*156/300;
    assert.equal(near,0);
    assert.ok(far>=6 && far<=13,`Visible distant-edge lag at 156px: ${far}px`);
    assert.equal(drag.animating,true);drag.end();
    for(let i=0;i<60;i++)drag.step(1/60);
    assert.equal(drag.animating,false);
});

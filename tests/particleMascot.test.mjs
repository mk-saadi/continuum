import test from 'node:test';
import assert from 'node:assert/strict';
import {createParticleMascot, MASCOT_STATES, stepMascotBlend, mascotLightDirection} from '../src/lib/particleMascot.mjs';

function target() {
    const listeners = new Map();
    return {
        addEventListener(type, fn) { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(fn); },
        removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
        dispatch(type, event = {}) { for (const fn of listeners.get(type) || []) fn(event); },
        listenerCount() { return [...listeners.values()].reduce((n, set) => n + set.size, 0); }
    };
}

test('canvas lifecycle, independent instances, complete density, preferences and reduced-motion sleep', () => {
    const originals = Object.fromEntries(['window','document','requestAnimationFrame','cancelAnimationFrame','ResizeObserver','IntersectionObserver','OffscreenCanvas'].map(key => [key, globalThis[key]]));
    const callbacks = new Map(); let serial = 0, clock = performance.now(), fills = 0, clears = 0, blits = 0;
    const intersections = [];
    let geometry;
    const root = {...target(), style:{setProperty() { throw Error('Renderer must not recolor application root'); }}};
    const document = {...target(), hidden:false, documentElement:root};
    const window = {...target(), devicePixelRatio:2};
    globalThis.window = window; globalThis.document = document;
    globalThis.requestAnimationFrame = fn => { callbacks.set(++serial, fn); return serial; };
    globalThis.cancelAnimationFrame = id => callbacks.delete(id);
    globalThis.ResizeObserver = class { observe() {} disconnect() {} };
    globalThis.IntersectionObserver = class {
        constructor(callback) { intersections.push(callback); }
        observe() {} disconnect() {}
    };
    const canvas = () => ({dataset:{}, style:{setProperty() {}}, width:0, height:0,
        getBoundingClientRect:()=>({width:128,height:128,left:0,top:0}),
        getContext:()=>new Proxy({}, {get:(_, key)=>(...args)=>{
            for (const arg of args) if (typeof arg === 'number') assert.ok(Number.isFinite(arg), key);
            if (key === 'arc' && geometry) geometry.push(args.slice(0,3));
            if (key === 'fill') fills++;
            if (key === 'clearRect') { clears++; if (geometry) geometry.length=0; }
            if (key === 'drawImage') blits++;
        }})});
    function tick(n=1) { for (let i=0;i<n;i++) { clock+=1000/60; const pending=[...callbacks.values()]; callbacks.clear(); for(const fn of pending)fn(clock); } }
    const a=canvas(), b=canvas(); let first, second;
    try {
        first=createParticleMascot(a,{reduced:true});
        globalThis.OffscreenCanvas = class { getContext() { return canvas().getContext(); } };
        second=createParticleMascot(b,{state:'terminal',reduced:true});
        tick(120);
        assert.equal(callbacks.size,0);
        assert.equal(a.width,256);
        assert.equal(a.dataset.state,'idle');assert.equal(b.dataset.state,'terminal');
        for (const shape of ['circle','pill','squircle','robot','cloud','cat','bear','ghost','frog','star','crystal']) {
            for (const count of [200,600,900,2400]) {
                first.update({shape,particleCount:count,particleStyle:'mixed',eyeSize:150,shade:'soft',reduced:true});
                tick();
                assert.ok(Math.abs(Number(a.dataset.particles)-count)<count*.08,`${shape}: ${count}`);
                assert.equal(a.dataset.eyeSize,'150');assert.equal(a.dataset.shade,'soft');
                assert.equal(b.dataset.state,'terminal');
            }
        }
        for (const state of Object.keys(MASCOT_STATES)) {
            first.update({state,reduced:true,particleStyle:'asterisk'});tick(100);
            assert.equal(a.dataset.state,state);assert.equal(callbacks.size,0);
        }
        for (const state of ['files','file-process','subagents','crew']) {
            function capture(depth) {
                first.update({state, depth, reduced:true, particleStyle:'dot'});
                tick(100);
                geometry = [];
                first.update({state, depth, reduced:true, particleStyle:'dot'});
                tick();
                return geometry.slice();
            }
            const flat=capture(0), curved=capture(100);
            assert.ok(flat.length>10 && flat.every(([, ,radius])=>radius===3.8),state);
            assert.equal(curved.length,flat.length,state);
            assert.ok(curved.some(([, ,radius])=>radius>4),state+' projects the center toward the viewer');
            assert.ok(curved.some(([x])=>Math.abs((x-150)/8.6-Math.round((x-150)/8.6))>.1),state+' bends the grid');
            geometry=undefined;
        }
        first.update({reduced:false});tick();assert.ok(callbacks.size>0);
        const previousClears = clears;
        tick(120);
        assert.ok(clears-previousClears<=62, 'Rendering is capped at 30 frames per second');
        first.beginDrag(0,0); const dragClears=clears;
        for(let i=0;i<60;i++){first.moveDrag(4,0);tick();}
        assert.ok(clears-dragClears>=55,'Drag animation updates near 60fps');
        first.endDrag();tick(120);
        const settledClears=clears;tick(60);
        assert.ok(clears-settledClears<=32,'Settled renderer returns to 30fps');

        intersections[0]([{isIntersecting:false}]);
        assert.equal(callbacks.size,0,'Offscreen preview stops scheduling');
        window.dispatch('pointermove',{clientX:50,clientY:50});
        assert.equal(callbacks.size,0,'Pointer movement cannot restart an offscreen renderer');
        intersections[0]([{isIntersecting:true}]);
        assert.ok(callbacks.size>0,'Visible preview resumes');
        document.hidden=true;document.dispatch('visibilitychange');assert.equal(callbacks.size,0);
        document.hidden=false;document.dispatch('visibilitychange');assert.ok(callbacks.size>0);
        first.update({state:'idle',reduced:true,shade:'bright'});tick(120);assert.equal(callbacks.size,0);
        assert.ok(fills>0);
        assert.ok(blits>0, 'Cached particle sprites are drawn');
        first.dispose();second.dispose();
        assert.equal(window.listenerCount()+document.listenerCount()+root.listenerCount(),0);
        assert.equal(callbacks.size,0);
    } finally {
        first?.dispose();second?.dispose();
        for (const [key,value] of Object.entries(originals)) { if(value===undefined)delete globalThis[key];else globalThis[key]=value; }
    }
});

test('expression blend eases in, stays frame-rate independent, and retains momentum on interruption', () => {
    const soft = {value:0,velocity:0};
    stepMascotBlend(soft,1,1/30);
    assert.ok(soft.value>0&&soft.value<.06,'First frame moves gently');
    for(let i=0;i<29;i++)stepMascotBlend(soft,1,1/30);
    assert.ok(soft.value>.999&&soft.value<1,'Settles without overshooting');
    const coarse={value:0,velocity:0},fine={value:0,velocity:0};
    for(let i=0;i<15;i++)stepMascotBlend(coarse,1,1/30);
    for(let i=0;i<30;i++)stepMascotBlend(fine,1,1/60);
    assert.ok(Math.abs(coarse.value-fine.value)<1e-10);
    const before={...coarse};
    stepMascotBlend(coarse,0,0);
    assert.deepEqual(coarse,before,'Changing target preserves current value and velocity');
    stepMascotBlend(coarse,0,1/30);
    assert.ok(Math.abs(coarse.value-before.value)<.08,'Interrupted transition stays continuous');
    for(let i=0;i<60;i++)stepMascotBlend(coarse,0,1/30);
    assert.ok(Math.abs(coarse.value)<.0001);
});


test('distant cursor highlights roughly half the curved body in every direction', () => {
    for (let angle = 0; angle < Math.PI * 2; angle += Math.PI / 4) {
        const light = mascotLightDirection(Math.cos(angle), Math.sin(angle));
        let lit = 0, total = 0;
        for (let y = -112; y <= 112; y += 4) for (let x = -112; x <= 112; x += 4) {
            if (x * x + y * y > 116 ** 2) continue;
            const u = x / (120 * 1.12), v = y / (120 * 1.12);
            const nx = Math.sin(u * 1.2), ny = Math.sin(v * 1.2);
            const nz = Math.max(.08, Math.cos(u * 1.2) * Math.cos(v * 1.2));
            const lambert = (nx * light.x + ny * light.y + nz * light.z) /
                (Math.hypot(nx, ny, nz) * Math.hypot(light.x, light.y, light.z));
            if (lambert * .96 - .46 > 0) lit++;
            total++;
        }
        const coverage = lit / total;
        assert.ok(coverage >= .45 && coverage <= .55, `Angle ${angle}: ${coverage}`);
    }
    assert.equal(mascotLightDirection(0, 0).z, .8, 'Centered/resting light remains unchanged');
});

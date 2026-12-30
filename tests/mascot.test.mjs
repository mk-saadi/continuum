import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeMascotSettings as browserSettings } from '../src/lib/mascotSettings.mjs';
import settings from '../src/lib/mascotSettings.cjs';
import { point, normalized, mascotInsets, facing, mayMirror } from '../src/lib/mascotGeometry.mjs';
import { chooseActivity, mascotEvent, selectMascotSession, getMascotActivity, mascotAttention, mascotComposing, mascotModel, LONG_WORK_MS, shouldSleep } from '../src/lib/mascotActivity.mjs';
import { MASCOT_STATES } from '../src/lib/particleMascot.mjs';
test('defaults and invalid persisted values are normalized', () => {
    const s = settings.normalizeMascotSettings({ size: 999, hue: -10, enabled: 'yes', position: { x: -1, y: Infinity }, sleep: 3, animation: 'invalid' });
    assert.equal(s.size, 240);
    assert.equal(s.shape, 'cat');
    const defaults = browserSettings();
    assert.equal(defaults.size, 156);
    assert.equal(defaults.particleCount, 500);
    assert.equal(defaults.positionMode, 'composer');
    assert.equal(browserSettings({position:{x:.2,y:.3}}).positionMode, 'custom');
    assert.equal(browserSettings({shape:'circle'}).shape, 'circle');
    assert.equal(s.hue, 0);
    assert.equal(s.enabled, true);
    assert.equal(s.sleep, 5);
    assert.deepEqual(s.position, { x: 0, y: 1 });
    assert.equal(s.animation, 'system');
    assert.deepEqual(settings.normalizeMascotSettings(JSON.parse(JSON.stringify(settings.DEFAULT_MASCOT_SETTINGS))), settings.DEFAULT_MASCOT_SETTINGS);
});
test('clamping survives resize and size changes; facing dead zone and text exceptions', () => {
    for (const viewport of [{ width: 1200, height: 800 }, { width: 400, height: 350 }, { width: 90, height: 90 }])
        for (const size of [80, 128, 240]) {
            const p = point(normalized({ x: 9999, y: -9999 }, viewport, size), viewport, size);
            assert.ok(p.x >= 0 && p.x <= viewport.width);
            assert.ok(p.y >= 0 && p.y <= viewport.height);
        }
    assert.equal(facing(490, 1000, 'left'), 'left');
    assert.equal(facing(490, 1000, 'right'), 'right');
    assert.equal(facing(100, 1000), 'right');
    assert.equal(mayMirror('terminal'), false);
    assert.equal(mayMirror('error-nan'), false);
    assert.equal(mayMirror('happy'), true);
});
test('priority, request identity, foreground conversation and cancellation', async () => {
    selectMascotSession('a');
    mascotEvent('a', 'r1', { type: 'begin' });
    mascotEvent('b', 'r2', { type: 'begin' });
    mascotEvent('b', 'r2', { type: 'end', outcome: 'completed' });
    assert.equal(getMascotActivity().state, 'thinking');
    mascotEvent('a', 'r1', { type: 'tool', id: 1, toolName: 'execute_command', status: 'running' });
    assert.equal(getMascotActivity().state, 'terminal');
    mascotAttention('a', true);
    assert.equal(getMascotActivity().state, 'confused');
    mascotAttention('a', false);
    mascotEvent('a', 'old', { type: 'end', outcome: 'interrupted' });
    assert.equal(getMascotActivity().state, 'terminal');
    mascotEvent('a', 'r1', { type: 'end', outcome: 'cancelled' });
    assert.equal(getMascotActivity().state, 'idle');
    mascotEvent('a', 'r3', { type: 'begin' });
    mascotEvent('a', 'r3', { type: 'tool', id: 2, toolName: 'x', status: 'error' });
    assert.equal(getMascotActivity().state, 'error-nan');
    mascotEvent('a', 'r3', { type: 'text' });
    await new Promise(resolve=>setTimeout(resolve,170));
    assert.equal(getMascotActivity().state, 'thinking');
    mascotEvent('a', 'r3', { type: 'end', outcome: 'completed' });
    assert.equal(getMascotActivity().state, 'happy');
    assert.equal(chooseActivity({ active: true, tools: new Map([[1, { toolName: 'spawn_sub_agent', status: 'running' }]]) }).state, 'subagents');
});
test('inactivity sleep only when idle; wake and pending attention block sleep', () => { assert.equal(shouldSleep({ busy: false, state: 'idle' }, 300000, 5), true); for (const state of ['confused', 'terminal', 'thinking', 'error-xx'])
    assert.equal(shouldSleep({ busy: true, state }, 999999, 1), false); assert.equal(shouldSleep({ busy: false, state: 'idle' }, 1, 5), false); assert.equal(shouldSleep({ busy: false, state: 'idle' }, 999999, 0), false); });
test('settings store serializes patches and exposes save failures without losing saved values', async () => {
    const { initializeMascotSettings, updateMascotSettings, getMascotSettings } = await import('../src/lib/mascotStore.mjs');
    let saved = { mascot: settings.DEFAULT_MASCOT_SETTINGS }, fail = false;
    globalThis.window = { api: { getAppSettings: async () => saved, saveAppSettings: async (patch) => { if (fail)
                throw Error('Disk unavailable'); saved = { ...saved, ...patch }; } } };
    await initializeMascotSettings();
    await Promise.all([updateMascotSettings({ size: 180 }), updateMascotSettings({ hue: 45 })]);
    assert.equal(saved.mascot.size, 180);
    assert.equal(saved.mascot.hue, 45);
    fail = true;
    await updateMascotSettings({ size: 200 });
    assert.equal(getMascotSettings().settings.size, 180);
    assert.equal(getMascotSettings().error, 'Disk unavailable');
    delete globalThis.window;
});

test('browser ESM and main-process CommonJS settings entry points stay aligned', async () => {
    const browser = await import('../src/lib/mascotSettings.mjs');
    assert.deepEqual(browser.DEFAULT_MASCOT_SETTINGS, settings.DEFAULT_MASCOT_SETTINGS);
    for (const input of [undefined, null, {}, [], {size:240,colorMode:'theme',enabled:false},
        {size:NaN,hue:Infinity,position:{x:-1,y:2},animation:'invalid',sleep:3},
        {automaticFacing:false,facing:'right',animation:'reduced',sleep:0,locked:true}]) {
        assert.deepEqual(browser.normalizeMascotSettings(input), settings.normalizeMascotSettings(input));
    }
});

test('particle preferences normalize old settings and reject invalid new values', () => {
    const old = settings.normalizeMascotSettings({ size: 180, position: {x: .2, y: .3} });
    assert.equal(old.particleCount, 500);
    assert.equal(old.eyeSize, 100);
    assert.equal(old.shape, 'cat');
    assert.equal(old.shade, 'original');
    assert.equal(old.colorMode, 'expression');
    assert.equal(settings.normalizeMascotSettings({colorMode:'theme'}).colorMode,'theme');
    assert.equal(settings.normalizeMascotSettings({colorMode:'unknown'}).colorMode,'expression');
    assert.equal(old.size, 180);
    const bad = settings.normalizeMascotSettings({particleCount: Infinity, eyeSize: -5, shape: '__proto__', particleStyle: 'unknown', shade: 'unknown'});
    assert.equal(bad.particleCount, 500);
    assert.equal(bad.eyeSize, 60);
    assert.equal(bad.shape, 'cat');
    assert.equal(bad.particleStyle, 'dot');
    assert.equal(bad.shade, 'original');
    for (const state of ['idle','thinking','thinking-scan','working','analytical','files','file-process','crew','subagents','terminal','confused','error-nan','happy','error-xx','sleepy']) {
        assert.ok(MASCOT_STATES[state], state);
    }
    assert.ok(!Object.keys(MASCOT_STATES).some(state => state.includes('spiral')));
});

test('activity meanings distinguish prompt processing, reasoning, tools, and delegation', () => {
    const base = {active:true, tools:new Map(), phase:'thinking'};
    assert.equal(chooseActivity(base).state, 'thinking');
    assert.equal(chooseActivity({...base, phase:'thinking-scan'}).state, 'thinking-scan');
    for (const toolName of ['read_file','search_web','search_workspace','retrieve_context','write_file']) {
        assert.equal(chooseActivity({...base, tools:new Map([[1,{toolName,status:'running'}]])}).state,'working');
    }
    assert.equal(chooseActivity({...base,indexing:true}).state,'working');
    assert.equal(chooseActivity({...base,tools:new Map([[1,{toolName:'exec_command',status:'running'}]])}).state,'terminal');
    for (const toolName of ['spawn_sub_agent','delegate_task','wait_for_agents']) {
        assert.equal(chooseActivity({...base,tools:new Map([[1,{toolName,status:'running'}]])}).state,'subagents');
    }
});

test('focused nonempty draft listens only in its selected session; task and attention retain priority', () => {
    selectMascotSession('draft-a');
    mascotComposing('draft-a',true);
    assert.equal(getMascotActivity().state,'listening');
    assert.equal(getMascotActivity().busy,false);
    selectMascotSession('draft-b');assert.equal(getMascotActivity().state,'idle');
    selectMascotSession('draft-a');assert.equal(getMascotActivity().state,'listening');
    mascotComposing('draft-a',false);assert.equal(getMascotActivity().state,'idle');
    mascotComposing('draft-a',true);
    mascotEvent('draft-a','work',{type:'begin'});
    assert.equal(getMascotActivity().state,'thinking');
    mascotComposing('draft-a',true);assert.equal(getMascotActivity().state,'thinking');
    mascotAttention('draft-a',true);assert.equal(getMascotActivity().state,'confused');
    mascotAttention('draft-a',false);
    mascotEvent('draft-a','work',{type:'end',outcome:'cancelled'});
    assert.equal(getMascotActivity().state,'listening');
    mascotComposing('draft-a',false);assert.equal(getMascotActivity().state,'idle');
});

test('long successful work celebrates only above 30 minutes, with frozen top-level duration', () => {
    const realNow=Date.now;let now=100000;Date.now=()=>now;
    try {
        for (const [suffix,elapsed,expected] of [['short',1000,'happy'],['boundary',LONG_WORK_MS,'happy'],['long',LONG_WORK_MS+1,'excited']]) {
            const session='duration-'+suffix;selectMascotSession(session);
            mascotEvent(session,'run',{type:'begin'});
            mascotEvent(session,'run',{type:'task-outcome',outcome:'completed',subagentId:'child'});
            assert.equal(getMascotActivity().state,'thinking','Child completion must not celebrate');
            now+=elapsed;
            mascotEvent(session,'run',{type:'task-outcome',outcome:'completed'});
            assert.equal(getMascotActivity().state,expected);
            now+=LONG_WORK_MS*2;
            mascotEvent(session,'run',{type:'end',outcome:'completed'});
            assert.equal(getMascotActivity().state,expected,'Duplicate end must not extend duration');
        }
        selectMascotSession('long-failure');mascotEvent('long-failure','r',{type:'begin'});now+=LONG_WORK_MS+1;
        mascotEvent('long-failure','r',{type:'end',outcome:'interrupted'});
        assert.equal(getMascotActivity().state,'error-xx');
    } finally {Date.now=realNow;}
});

test('reasoning and text events switch phases without treating output as tool work', async () => {
    selectMascotSession('phases');mascotEvent('phases','run',{type:'begin'});
    mascotEvent('phases','run',{type:'thinking',thinking:'Reasoning'});
    assert.equal(getMascotActivity().state,'thinking-scan');
    mascotEvent('phases','run',{type:'text',delta:'Reply'});
    await new Promise(resolve=>setTimeout(resolve,170));
    assert.equal(getMascotActivity().state,'thinking');
    mascotEvent('phases','run',{type:'tool_start',id:'search',functionName:'search_web'});
    assert.equal(getMascotActivity().state,'working');
    mascotEvent('phases','run',{type:'tool',id:'search',functionName:'search_web',status:'completed'});
    mascotEvent('phases','run',{type:'end',outcome:'cancelled'});
});

test('selected local model readiness controls resting state and survives request resets', () => {
    selectMascotSession('local-model');
    mascotModel('local-model',{type:'local',selected:true,loaded:false});
    assert.equal(getMascotActivity().state,'sleepy');
    mascotModel('local-model',{type:'local',selected:true,loaded:true});
    assert.equal(getMascotActivity().state,'idle');
    mascotModel('local-model',{type:'local',selected:true,loaded:false});
    mascotComposing('local-model',true);assert.equal(getMascotActivity().state,'listening');
    mascotComposing('local-model',false);assert.equal(getMascotActivity().state,'sleepy');
    mascotEvent('local-model','request',{type:'begin'});assert.equal(getMascotActivity().state,'thinking');
    mascotEvent('local-model','request',{type:'end',outcome:'cancelled'});assert.equal(getMascotActivity().state,'sleepy');
    mascotModel('cloud-model',{type:'cloud',selected:true,loaded:false});
    assert.equal(getMascotActivity().state,'sleepy','Background cloud chat does not change selected local chat');
    selectMascotSession('cloud-model');assert.equal(getMascotActivity().state,'idle');
    mascotModel('cloud-model',{type:'cloud',selected:true,loaded:true});assert.equal(getMascotActivity().state,'idle');
    mascotModel('cloud-model',{type:'local',selected:false,loaded:false});assert.equal(getMascotActivity().state,'idle');
});

test('drag bounds reach all viewport edges without reserving old mascot margins', () => {
    const viewport={width:1000,height:700};
    assert.deepEqual(point({x:0,y:0},viewport,200),{x:0,y:0});
    assert.deepEqual(point({x:1,y:1},viewport,200),{x:800,y:500});
    for (const shape of ['circle','pill','squircle','robot','cloud']) {
        const inset=mascotInsets(200,shape);
        const top=point({x:0,y:0},viewport,200,inset);
        const bottom=point({x:1,y:1},viewport,200,inset);
        assert.ok(Math.abs(top.y+inset.top)<1e-8);
        assert.ok(Math.abs(bottom.y+200-inset.bottom-700)<1e-8);
        assert.deepEqual(normalized(top,viewport,200,inset),{x:0,y:0});
        assert.deepEqual(normalized(bottom,viewport,200,inset),{x:1,y:1});
    }
});

test('imported shapes and depth normalize identically for renderer and persistence', () => {
    for (const shape of ['cat','bear','ghost','frog','star','crystal']) {
        for (const depth of [-10,0,65,100,120,NaN]) {
            const value = {shape, depth};
            const normalized = browserSettings(value);
            assert.deepEqual(normalized, settings.normalizeMascotSettings(value));
            assert.equal(normalized.shape, shape);
            assert.ok(normalized.depth >= 0 && normalized.depth <= 100);
        }
    }
});

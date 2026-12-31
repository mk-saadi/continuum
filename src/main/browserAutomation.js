'use strict';
const { randomUUID } = require('node:crypto');
const { world } = require('./browserPage');
const fail = (code, message) => Object.assign(new Error(message), { code });
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
// Background DOM bookkeeping is not a change of capture coordinates.
function sameFrame(a, b) {
  return ['documentId', 'width', 'height', 'scrollX', 'scrollY'].every(key => a[key] === b[key]);
}
function sameClickState(a, b) { return !a.limited && !b.limited && sameFrame(a, b) && a.layout === b.layout; }
const KEYS = { Enter: ['Enter', 13], Tab: ['Tab', 9], Escape: ['Escape', 27], Backspace: ['Backspace', 8], Delete: ['Delete', 46], ArrowLeft: ['ArrowLeft', 37], ArrowUp: ['ArrowUp', 38], ArrowRight: ['ArrowRight', 39], ArrowDown: ['ArrowDown', 40], Home: ['Home', 36], End: ['End', 35], PageUp: ['PageUp', 33], PageDown: ['PageDown', 34], Space: ['Space', 32] };
async function cdp(tab, method, params = {}) {
  const debug = tab.view.webContents.debugger;
  if (!debug.isAttached()) { debug.attach('1.3'); await debug.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true }); }
  return debug.sendCommand(method, params);
}
async function viewport(tab, width, height, scale = 1) {
  const key = `${width}:${height}:${scale}`;
  if (tab.metricsKey === key) return;
  tab.appliedLayout = null;
  await cdp(tab, 'Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false, scale });
  tab.metricsKey = key; tab.metricsScale = scale;
}
async function presentation(tab) {
  if (!tab.presented || !tab.viewport) return;
  const layoutKey = () => JSON.stringify([tab.view.getBounds().width, tab.view.getBounds().height, tab.viewport, tab.zoom, tab.autoHeight, tab.presented]);
  if (tab.layoutPromise) { await tab.layoutPromise; return presentation(tab); }
  const requested = layoutKey();
  if (tab.appliedLayout === requested) return;
  tab.layoutPromise = (async () => {
    const room = tab.view.getBounds();
    let width = Math.max(tab.autoHeight || tab.zoom !== 1 ? room.width : 0, Math.round(tab.viewport.width / (tab.zoom || 1)));
    let scale = tab.autoHeight || tab.zoom !== 1 ? Math.min(1, room.width / width) : Math.min(1, room.width / width, room.height / tab.viewport.height);
    let height = tab.autoHeight || tab.zoom !== 1 ? Math.round(room.height / scale) : tab.viewport.height;
    await viewport(tab, width, height, scale);
    if (!tab.viewport) return;
    if (tab.autoHeight || tab.zoom !== 1) {
      for (let i = 0; i < 3; i++) {
        await wait(35);
        const needs = await world(tab.view.webContents, 'document.documentElement.scrollWidth');
        if (needs <= width + 2) break;
        width = Math.min(7680, needs); scale = Math.min(1, room.width / width); height = Math.round(room.height / scale);
        await viewport(tab, width, height, scale);
      }
    }
    tab.appliedLayout = requested;
  })().finally(() => { tab.layoutPromise = null; });
  await tab.layoutPromise;
  if (layoutKey() !== requested) return presentation(tab);
}
// Fit minimum-width desktop layouts into the native surface. Explicit metrics
// avoid Chromium retaining the old emulated layout after clearing an override.
async function fitPage(tab) {
  // Finish any older fixed-viewport write before installing fit metrics.
  if (tab.layoutPromise) await tab.layoutPromise;
  if (tab.viewport) return;
  if (tab.fitPromise) { await tab.fitPromise; if (tab.fitRoom !== tab.view.getBounds().width || tab.fitHeight !== tab.view.getBounds().height) return fitPage(tab); return; }
  const wc = tab.view.webContents;
  const work = async () => {
    const room = tab.view.getBounds();
    if (!room.width || wc.isDestroyed()) return;
    if (tab.fitRoom !== room.width || tab.fitHeight !== room.height) {
      wc.setZoomFactor(1);
      tab.fitWidth = Math.max(room.width, Math.round(room.width / (tab.zoom || 1))); tab.fitRoom = room.width; tab.fitHeight = room.height;
    }
    for (let attempt = 0; attempt < 4; attempt++) {
      if (tab.viewport || wc.isDestroyed()) return;
      tab.fitScale = room.width / tab.fitWidth;
      await viewport(tab, tab.fitWidth, Math.round(room.height / tab.fitScale), tab.fitScale);
      await wait(35);
      const [needs, inner] = await world(wc, '[document.documentElement.scrollWidth, innerWidth]');
      if (needs <= inner + 2) break;
      tab.fitWidth = Math.min(7680, needs);
    }
  };
  tab.fitPromise = work().finally(() => { tab.fitPromise = null; });
  return tab.fitPromise;
}
// Only expose landmark and heading names. AX values may contain private form data.
function accessibilityOutline(nodes,query,offset) {
  const roles = new Set(['heading','main','navigation','article','complementary','banner','contentinfo','region','form','table','list','dialog','search','tree','grid','toolbar']);
  const byId = new Map(nodes.map(node=>[node.nodeId,node]));
  const stack = nodes.length ? [[nodes[0],0]] : [];
  const lines = [];
  let matched=0, length=0, next=null;
  while (stack.length) {
    const [node,depth] = stack.pop();
    if (!node) continue;
    const role=node.role?.value;
    const include=!node.ignored && roles.has(role);
    for (let i=(node.childIds?.length || 0)-1;i>=0;i--) stack.push([byId.get(node.childIds[i]),depth+Number(include)]);
    if (!include) continue;
    const label=(role+' '+(node.name?.value || '')).replace(/\s+/g,' ').trim();
    const index=label.toLowerCase().indexOf(query.toLowerCase());
    if (index<0 || matched++<offset) continue;
    const line='  '.repeat(Math.min(depth,8))+label.slice(Math.max(0,index-100),index+320);
    if (lines.length>=150 || length+line.length+1>8000) { next=matched-1; break; }
    lines.push(line); length+=line.length+1;
  }
  return {text:lines.join('\n'),next_offset:next,truncated:next!==null,scan_limited:false};
}
async function perform(tab, args, check, publish) {
  const wc = tab.view.webContents;
  await presentation(tab); await fitPage(tab); check();
  const read = async expression => { check(); const value = await world(wc, expression); check(); return value; };
  const send = async (name, params) => { check(); const value = await cdp(tab, name, params); check(); return value; };
  if (tab.scope && require('./tools/browserTool').mutating.includes(args.operation)) {
    // No native file chooser, including indirect clicks on labels or scripts.
    await send('Page.setInterceptFileChooserDialog', {enabled:true,cancel:true});
  }
  async function observe() {
    const {query='', scope='page', offset=0, mode='auto', section=''} = args;
    const state = await read(`__continuumBrowser.snapshot(${[query,scope,offset,mode,section].map(v=>JSON.stringify(v)).join(',')})`);
    // Request Chromium semantics only for an explicit page outline. DOM inspection
    // handles scoped outlines because AX nodes lack reliable viewport bounds.
    if (mode==='structure' && !section && scope==='page') {
      try {
        const {nodes} = await send('Accessibility.getFullAXTree', {depth:24});
        const outline = accessibilityOutline(nodes,query,offset);
        if (outline.text || offset) Object.assign(state,outline);
      } catch { check(); } // DOM outline remains available when CDP is unavailable.
    }
    return state;
  }
  const inspect = async () => {
    const deadline = Date.now()+(args.wait_ms || 0);
    let state = await observe();
    while (args.wait_ms && !state.text && Date.now()<deadline) {
      await wait(Math.min(250,deadline-Date.now()));
      state = await observe();
    }
    const previous = tab.inspection;
    tab.inspection = { id: randomUUID(), ...state };
    const action = !['inspect','screenshot','viewport'].includes(args.operation);
    const comparable = action && previous && previous.defaultView;
    tab.inspection.defaultView = !args.query && !args.section && !args.offset && (!args.mode || args.mode==='auto') && state.scope==='page';
    return { success: true, tab_id: tab.id, url: tab.url, title: tab.title, snapshot_id: tab.inspection.id,
      viewport: { width: state.width, height: state.height }, loading: wc.isLoading(), text: state.text, truncated: state.truncated, scope: state.scope, offset: state.offset, next_offset: state.next_offset, scan_limited: state.scan_limited, untrusted: true,
      ...(args.wait_ms ? {timed_out:!state.text} : {}),
      ...(comparable && tab.inspection.defaultView ? {observation_changed:previous.documentId!==state.documentId || previous.text!==state.text || !sameFrame(previous,state)} : {}) };
  };
  if (args.operation === 'inspect') return inspect();
  if (args.operation === 'screenshot') {
    const observation = args.mode || args.query || args.section || args.wait_ms || args.scope || args.offset ? await inspect() : null;
    const before = await read('__continuumBrowser.stamp()');
    const epoch = tab.epoch;
    let data;
    if (!tab.presented && (!tab.fitScale || tab.fitScale === 1)) {
      check();
      const image = await wc.capturePage({ x: 0, y: 0, width: before.width, height: before.height }, { stayHidden: true, stayAwake: true }); check();
      if (image.isEmpty()) throw fail('EMPTY_SCREENSHOT', 'Page did not draw. Retry after layout settles.');
      data = image.toPNG().toString('base64');
    } else {
      const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, fromSurface: true,
        clip: { x: before.scrollX, y: before.scrollY, width: before.width, height: before.height, scale: 1 } });
      data = shot.data;
    }
    const after = await read('__continuumBrowser.stamp()');
    // A screenshot is still useful evidence on a dynamic page. Only withhold
    // coordinate-click authority if geometry/document identity changed.
    const coordinateClickable = epoch === tab.epoch && sameClickState(before, after);
    tab.shot = coordinateClickable ? { id: randomUUID(), stamp: after, epoch } : null;
    const header = Buffer.from(data.slice(0,32),'base64');
    const image_size = {width:header.readUInt32BE(16),height:header.readUInt32BE(20)};
    return { ...observation, success: true, tab_id: tab.id, image_size, screenshot_id: tab.shot?.id ?? null, coordinate_clickable: coordinateClickable,
      ...(!coordinateClickable ? { message: 'Screenshot captured but click geometry could not be verified. Use a fresh element inspection to interact; this image remains available for visual inspection.' } : {}),
      viewport: { width: before.width, height: before.height },
      ...require('./browserScreenshotFiles').save(data, args.purpose),
      screenshot_retention: args.purpose === 'user' ? 'persistent' : 'app_session',
      coordinate_system: 'Map image pixels proportionally to viewport CSS pixels. Use screenshot_id for coordinate clicks.',
      image: { type: 'image_url', image_url: { url: `data:image/png;base64,${data}` } } };
  }
  if (args.operation === 'viewport') {
    check(); tab.autoHeight = false; tab.zoom = 1;
    if (args.fit === true) { tab.viewport = null; tab.metricsKey = null; tab.fitRoom = null; await send('Emulation.clearDeviceMetricsOverride'); }
    else { tab.fitScale = null; wc.setZoomFactor(1); tab.viewport = { width: args.width, height: args.height }; await viewport(tab, args.width, args.height); check(); }
    tab.epoch++; tab.shot = null; tab.inspection = null; publish(tab);
    await wait(80); await fitPage(tab); check(); return inspect();
  }
  if (['back', 'forward', 'reload'].includes(args.operation)) {
    check();
    if (args.operation === 'reload') wc.reload();
    else if (args.operation === 'back' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
    else if (args.operation === 'forward' && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
    else throw new Error('No history entry in that direction.');
  } else if (args.operation === 'click') {
    let point;
    if (args.ref !== undefined) {
      if (!tab.inspection || args.snapshot_id !== tab.inspection.id) throw fail('STALE_ELEMENT', 'Pass snapshot_id and ref from the latest inspection.');
      point = await read(`__continuumBrowser.target(${JSON.stringify(args.ref)}, ${JSON.stringify(tab.inspection.documentId)})`);
    } else {
      const stamp = await read('__continuumBrowser.stamp()');
      if (!tab.shot || tab.shot.id !== args.screenshot_id || tab.shot.epoch !== tab.epoch || !sameClickState(stamp, tab.shot.stamp)) throw fail('STALE_SCREENSHOT', 'Click geometry or viewport changed. Inspect the target element or capture a fresh screenshot before clicking coordinates.');
      if (args.x < 0 || args.y < 0 || args.x >= stamp.width || args.y >= stamp.height) throw new Error('Coordinates must be inside the captured viewport.');
      point = { x: args.x, y: args.y };
    }
    await read(`__continuumBrowser.pointer(${point.x}, ${point.y}, true)`);
    const inputPoint = { x: point.x * (tab.metricsScale || 1), y: point.y * (tab.metricsScale || 1) };
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...inputPoint, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...inputPoint, button: 'left', clickCount: 1 });
  } else if (['type', 'select'].includes(args.operation)) {
    if (!tab.inspection || args.snapshot_id !== tab.inspection.id) throw fail('STALE_ELEMENT', 'Pass snapshot_id and ref from the latest inspection.');
    if (args.operation === 'type') {
      await read(`__continuumBrowser.focus(${JSON.stringify(args.ref)}, ${JSON.stringify(tab.inspection.documentId)})`);
      await send('Input.insertText', { text: args.text });
    } else await read(`__continuumBrowser.choose(${JSON.stringify(args.ref)}, ${JSON.stringify(tab.inspection.documentId)}, ${JSON.stringify(args.option)})`);
  } else if (args.operation === 'press') {
    const [key, code] = KEYS[args.key] || [];
    if (!key) throw new Error('Unsupported key. Use a supported key name.');
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: args.key === 'Space' ? ' ' : key, code: key, windowsVirtualKeyCode: code, ...(key === 'Enter' ? { text: '\r' } : {}) });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: args.key === 'Space' ? ' ' : key, code: key, windowsVirtualKeyCode: code });
  } else if (args.operation === 'scroll') await read(`__continuumBrowser.scroll(${JSON.stringify(args.amount ?? 0.8)})`);
  else throw new Error('Unknown browser operation.');
  tab.shot = null;
  // Return the post-action observation in this tool call, avoiding another
  // model inference just to request inspect. Dynamic pages have a bounded wait.
  try {
    const until = Date.now() + 5000;
    while (wc.isLoading() && Date.now() < until) { await wait(50); check(); }
    await read('__continuumBrowser.quiet(120, 650)');
    await fitPage(tab); check();
    return { ...await inspect(), action_completed: true, action: args.operation };
  } catch (error) {
    check();
    return { success: true, action_completed: true, tab_id: tab.id, url: tab.url, observation_error: error.message,
      message: 'Input was dispatched but page observation is unavailable. Inspect the page before any retry; do not repeat the action blindly.' };
  }
}
module.exports = { perform, viewport, fitPage, presentation, KEYS, sameFrame, sameClickState };

import { renderProgress } from '../../lib/mascotHud.mjs';
import { mascotTheme } from '../../lib/mascotSphere.mjs';
import { mascotMode } from './mascotMode.js';
import { createParticleMascot } from '../../lib/particleMascot.mjs';
'use strict';
const $ = id => document.getElementById(id);
const bridge = window.companion;
let toolbar;
function updateToolbar() {
  if (config.compact) {
    toolbar?.dispose();
    toolbar = null;
    return;
  }
  if (toolbar) return controls();
  import('./picker.jsx').then(({createToolbar}) => {
    if (config.compact) return;
    toolbar ??= createToolbar($('toolbar'),$('recovery'),action,()=> $('pick').click(),send);
    controls();
  });
}
let mascot, lastExpression, tracking = false;
function trackDesktop(enabled) {
  if (tracking === enabled) return;
  tracking = enabled;
  mascot?.setDesktopTracking(enabled);
  bridge.trackCursor(enabled);
}
bridge.onCursor(({x,y}) => mascot?.trackCursor(x,y));
let appearance = {};
window.addEventListener('pagehide', () => mascot?.dispose(), {once:true});
function updateMascot() {
  if ($('welcome').hidden || document.hidden) {
    trackDesktop(false);
    mascot?.dispose(); mascot = null; lastExpression = null; return;
  }
  const expression = config.compact ? mode.expression() : state.activity?.startsWith('Waiting') ? 'confused'
    : state.activity === 'Thinking…' ? 'thinking'
    : state.activity === 'Processing prompt…' ? 'thinking-scan'
    : state.activity ? 'working' : 'idle';
  const reduced = appearance.animation === 'reduced'
    || (appearance.animation !== 'full' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  mascot ??= createParticleMascot($('mascot'));
  trackDesktop(!!config.compact && !reduced);
  if (expression === lastExpression) return;
  lastExpression = expression;
  mascot.update({...appearance,state:expression,reduced});
}
document.addEventListener('visibilitychange',updateMascot);
let conflict = false;
let config = {}, state = {}, revision, pending, dirty = false, sendAfter, lastRequests;
const action = (type,value,extra) => bridge.action({ key:config.key,type,value,...extra });
const error = text => { $('error').textContent = text; };
const el = (tag,text,cls) => {
  const item = document.createElement(tag);
  if (text != null) item.textContent = text;
  if (cls) item.className = cls;
  return item;
};
function button(text, handler) {
  const b = el('button',text);
  b.onclick = handler;
  return b;
}
for (const b of document.querySelectorAll('[data-icon]')) setIcon(b);
function setIcon(b) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
  const path = document.createElementNS(svg.namespaceURI,'path');
  svg.setAttribute('viewBox','0 0 24 24');
  path.setAttribute('d', b.dataset.icon);
  svg.append(path); b.replaceChildren(svg);
  b.setAttribute('aria-label',b.title);
}
const mode=mascotMode($('mascot'),action,updateMascot,()=>config,()=>({color:mascot?.faceRgb,glassPalette:appearance.glassPalette,reduced:appearance.animation==='reduced'}));
let grab;
$('mascot').onpointerdown = e => {
  if (!config.compact || e.button !== 0) return;
  grab = {x:e.screenX, y:e.screenY, left:e.clientX, top:e.clientY};
  if (appearance.glassSphere) {
    grab.scale = 300 / e.target.clientWidth;
    grab.lastX = e.screenX; grab.lastY = e.screenY;
    mascot?.beginDrag(e.clientX*grab.scale-150,e.clientY*grab.scale-150);
  }
  e.target.setPointerCapture(e.pointerId);
};
$('mascot').onpointermove = e => {
  if (!grab || !config.compact) return;
  if (Math.hypot(e.screenX-grab.x,e.screenY-grab.y)>4) grab.moved = true;
  if (grab.moved && grab.scale) {
    mascot?.moveDrag((e.screenX-grab.lastX)*grab.scale,(e.screenY-grab.lastY)*grab.scale);
    grab.lastX = e.screenX; grab.lastY = e.screenY;
  }
  if (grab.moved) action('move',{x:e.screenX-grab.left,y:e.screenY-grab.top});
};
$('mascot').onpointerup = () => {
  if (grab?.scale) mascot?.endDrag();
  if (grab && !grab.moved) mode.toggle();
  else if (grab) mode.paint();
  grab = null;
};
$('mascot').onpointercancel = () => { if (grab?.scale) mascot?.endDrag(); grab = null; };
$('mascot').ondblclick = () => {
  if (config.compact) action('compact');
};
$('mascot').onkeydown = e => {
  if (!config.compact || e.repeat) return;
  if (e.key===' ') { e.preventDefault(); mode.toggle(); }
  if (e.key==='Enter') action('compact');
};
for (const id of ['pin','compact','close','reveal']) $(id).onclick = () => action(id);
for (const value of ['casual','workspace']) $(value).onclick = () => action('new',value);
for (const [id,menu] of [['plus','newMenu']]) {
  $(id).onclick = () => { $(menu).hidden = !$(menu).hidden; };
  document.addEventListener('click',e => {
    if (!$(id).contains(e.target) && !$(menu).contains(e.target)) $(menu).hidden = true;
  });
}
document.addEventListener('keydown',e => {
  if (e.key === 'Escape') $('newMenu').hidden = true;
});
window.addEventListener('continuum:open-browser', event => action('browser', event.detail.url));
async function attach(list) {
  const key = config.key;
  try {
    const files = Array.from(list);
    if (!files.length || (!config.compact && state.streaming)) return;
    if (files.length > 10 || files.some(f=>f.size>20971520) || files.reduce((n,f)=>n+f.size,0)>52428800)
      throw new Error('Choose up to 10 files, 20 MB each and 50 MB total.');
    if (config.compact) mode.process(true);
    const data = await Promise.all(files.map(async f => ({name:f.name,type:f.type,bytes:await f.arrayBuffer()})));
    if (key === config.key) action('files',data,{drop:config.compact});
  } catch (e) {
    if (key!==config.key) return;
    mode.process(false);
    if (config.compact) mode.speak(e.message); else error(e.message);
  }
}
$('pick').onchange = e => { attach(e.target.files); e.target.value = ''; };
document.ondragover = e => {
  e.preventDefault();
  if (config.compact) { mode.drag(true);e.dataTransfer.dropEffect='copy'; }
};
document.ondragleave = e => { if (!e.relatedTarget) mode.drag(false); };
document.ondrop = e => {
  e.preventDefault();
  const data=e.dataTransfer;
  if (!config.compact) return attach(data.files);
  mode.drag(false);
  if ([...data.items].some(item=>item.webkitGetAsEntry?.()?.isDirectory)) {
    if (data.items.length!==1) mode.speak('Drop one folder at a time.');
    return;
  }
  if (data.files.length) {
    if (mode.busy) return mode.speak('Wait for the current work to finish.');
    return attach(data.files);
  }
  const text=data.getData('text/plain') || data.getData('text/uri-list').split('\n').find(line=>!line.startsWith('#'));
  if (!text?.trim()) return;
  if (/^https?:\/\/\S+$/i.test(text.trim())) action('urlDrop',text.trim());
  else action('insert',text);
};
$('text').onpaste = e => {
  if (e.clipboardData.files.length) { e.preventDefault(); attach(e.clipboardData.files); }
};
function flush() {
  if (pending !== undefined || revision == null) return;
  if (dirty) {
    dirty = false;
    pending = $('text').value;
    action('draft',pending,{revision});
  } else if (sendAfter) {
    action('send',null,{revision,...sendAfter});
    sendAfter = null;
  }
}
$('text').oninput = () => { conflict = false; dirty = true; sendAfter = null; error(''); flush(); controls(); };
$('text').onkeydown = e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('send')?.click(); }
};
function send() {
  error('');
  sendAfter = {streaming:state.streaming,run:state.run};
  flush();
}
function controls() {
  const disabled = conflict || !state.available || state.busy || (state.streaming && !state.run) || revision == null ||
    (!$('text').value.trim() && (state.streaming || !state.files?.length));
  toolbar?.update(state, !!config.privacy, !!disabled);
  $('text').disabled = revision == null;
  $('text').hidden = !!config.privacy;
  $('text').placeholder = state.streaming ? (state.run ? 'Steer running agent…' : 'Starting run…') : 'Message…';
}
function renderRequests() {
  const next = JSON.stringify([state.approvals,state.questions]);
  if (next === lastRequests) return;
  lastRequests = next;
  const node = $('requests');
  node.replaceChildren();
  for (const a of state.approvals ?? []) {
    const review = el('details');
    review.append(el('summary','Review action · ' + (a.worker?.name || 'Main agent') + ' · ' + a.name),
      el('div',a.reason),el('pre',JSON.stringify(a.args,null,2)));
    if (a.state !== 'reviewing') {
      for (const choice of ['allow','deny']) {
        if (choice === 'allow' && a.casualTerminal) {
          review.append(button('Review permissions in Continuum',()=> action('reveal'))); continue;
        }
        review.append(button(choice === 'allow' ? 'Allow once' : 'Deny', () => action('decision',{id:a.approvalId,choice})));
      }
    } else review.append(el('small','Automatic review in progress'));
    node.append(review);
  }
  for (const q of state.questions ?? []) {
    const input = el('input');
    input.placeholder = 'Your answer';
    const answer = text => { if (text.trim()) action('answer',{id:q.questionId,text}); };
    node.append(el('div',q.question), ...q.options.map(opt=>button(opt,()=>answer(opt))), input, button('Answer',()=>answer(input.value)));
    input.onkeydown = e => { if (e.key === 'Enter') answer(input.value); };
  }
}
const scroll = $('scroll');
let stick = true, lastPosition = 0;
const mountedReplies = new WeakMap();
const replies = $('history');
function follow() {
  if (stick) lastPosition = scroll.scrollTop = scroll.scrollHeight - scroll.clientHeight;
  $('bottom').hidden = stick;
}
scroll.onscroll = () => {
  if (scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 40) stick = true;
  else if (scroll.scrollTop < lastPosition) stick = false;
  lastPosition = scroll.scrollTop;
  $('bottom').hidden = stick;
};
$('bottom').onclick = () => { stick = true; follow(); };
const layout = new ResizeObserver(follow);
layout.observe(replies);
const runStatus = $('runStatus');
layout.observe(runStatus);
layout.observe(scroll);
function transcript(keep = 0) {
  const messages = state.messages || [];
  $('welcome').hidden = messages.length > 0 && !config.compact;
  if (config.compact || config.privacy) keep = 0;
  if (runStatus.parentNode !== scroll) scroll.append(runStatus);
  while (replies.children.length > keep) {
    const child = replies.lastElementChild;
    mountedReplies.get(child)?.dispose?.();
    child.remove();
  }
  if (config.compact) return;
  if (config.privacy) { replies.append(button('Show conversation',()=>action('privacy'))); return; }
  for (const m of messages.slice(keep)) {
    const article = el('article');
    if (m.role === 'user') {
      article.append(el('div',[m.content,...(m.attachments ?? [])].filter(Boolean).join('\n'),'user'));
    } else {
      const content = el('div');
      article.append(content);
      // Keep the latest snapshot even while the Markdown bundle is loading.
      const entry = {message:m};
      mountedReplies.set(article,entry);
      import('./reply.jsx').then(({mountReply}) => {
        if (article.isConnected) Object.assign(entry,mountReply(content,entry.message));
      });
    }
    if (!m.streaming) {
      const meta = el('small',null,'meta '+m.role+'-time');
      const text = m.content || m.attachments?.join('\n');
      if (text) {
        const label = m.role === 'user' ? 'Copy prompt' : 'Copy response';
        const restoreCopy = () => {
          copy.title = label;
          copy.setAttribute('aria-label', label);
          copy.replaceChildren($('copyIcon').content.cloneNode(true));
        };
        const copy = button('',async () => {
          copy.disabled = true;
          try {
            await navigator.clipboard.writeText(text);
            copy.title = 'Copied';
            copy.dataset.icon = 'M4 12l5 5L20 6';
          } catch { copy.title = 'Copy failed'; copy.dataset.icon = 'M6 6l12 12M18 6L6 18'; }
          setIcon(copy);
          setTimeout(() => {
            copy.disabled = false; restoreCopy();
          },1200);
        });
        restoreCopy();
        meta.append(copy);
      }
      const stamp = typeof m.time === 'string' && /^\d{4}-\d\d-\d\d[ T][\d:.]+$/.test(m.time)
        ? m.time.replace(' ','T')+'Z' : m.time;
      const date = new Date(stamp);
      if (stamp && !isNaN(date)) {
        const time = el('time',date.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}));
        time.dateTime = date.toISOString();
        time.title = date.toLocaleString();
        meta.append(time);
      }
      article.append(meta);
    }
    if (m.streaming && m === messages.at(-1) && m.role === 'assistant') article.append(runStatus);
    replies.append(article);
  }
  follow();
}
let progressKey, stopProgress;
function updateProgress() {
  const progress = !config.compact && !config.privacy && state.progress;
  const key = progress && JSON.stringify(progress);
  if (key === progressKey) return;
  progressKey = key;
  stopProgress?.();
  const host = $('runProgress');
  host.replaceChildren();
  stopProgress = progress ? renderProgress(host,progress) : null;
}
function render(keep = 0, redraw = true) {
  document.body.classList.toggle('compact',!!config.compact);
  document.body.dataset.chatMode = state.workspace ? 'workspace' : 'casual';
  if (redraw) transcript(keep);
  updateProgress();
  updateMascot();
  updateToolbar();
  if (config.compact) return;
  document.body.classList.toggle('working',!!state.streaming);
  document.body.classList.toggle('attention',!!(state.questions?.length || state.approvals?.length));
  $('pin').setAttribute('aria-pressed',String(config.pin));
  $('workspace').hidden = !state.workspace;
  $('title').textContent = config.privacy ? 'Private' : [state.workspace || 'Casual', state.title || 'New chat'].filter(Boolean).join(' · ');
  $('title').title = $('title').textContent;
  const workers = !config.privacy && !state.recovery && state.workers;
  $('activity').textContent = state.recovery || (workers && state.delegating) ? '' : state.activity ?? 'Connecting…';
  $('workers').textContent = workers || '';
  $('notice').textContent = config.privacy ? '' : state.notice || (state.quote ? 'Included selection · '+state.quote : '');
  for (const id of ['requests','queue','files']) $(id).hidden = !!config.privacy;
  $('queue').replaceChildren(...(state.queue ?? []).map(item => {
    const row = el('div',item.state+' · '+item.content);
    if (item.state === 'queued') row.append(button('Withdraw',()=>action('withdraw',item.id)));
    return row;
  }));
  $('files').replaceChildren(...(state.files ?? []).map((name,i)=>button(name+' ×',()=>action('remove',i))));
  renderRequests();
}
bridge.onBinding(next => {
  if (next.key !== config.key) {
    state = {}; conflict = false; revision = pending = sendAfter = undefined; dirty = false;
    $('text').value = ''; error(''); $('newMenu').hidden = true;
    lastRequests = null; stick = true;
  }
  const redraw = next.key !== config.key || next.privacy !== config.privacy || next.compact !== config.compact;
  if (next.compact !== config.compact || next.key !== config.key) mode.reset();
  const privacyChanged = next.privacy !== config.privacy;
  config = next;
  if (privacyChanged && config.compact) mode.privacyChanged();
  render(0,redraw);
});
bridge.onUpdate(update => {
  if (update.key !== config.key) return;
  if (update.status) return mode.receive(update.status);
  if (update.dropped && config.compact) {
    mode.process(false);
    if (config.privacy) mode.speak('Added to your private draft.');
    else action('compact');
    return;
  }
  if (update.error && config.compact) { mode.process(false);mode.speak(update.error);return; }
  if (update.mascot) {
    $('mascot').style.setProperty('--mascot-size', update.mascot.size+'px');
    appearance = update.mascot; lastExpression = null;
    const root = document.documentElement;
    root.dataset.appearance = update.style === 'skeu' ? 'skeu' : 'flat';
    root.dataset.theme = update.theme || 'dark';
    root.dataset.themeMode = update.mode || 'dark';
    root.style.colorScheme = root.dataset.themeMode;
    for (const name of Array.from(root.style)) {
      if (name.startsWith('--') && !update.palette?.[name.slice(2)]) root.style.removeProperty(name);
    }
    for (const [name, value] of Object.entries(update.palette || {})) root.style.setProperty('--'+name, value);
    Object.assign(appearance, mascotTheme(appearance.colorMode, appearance.glassMode));
    updateMascot(); mode.paint(); return;
  }
  if (update.error) {
    return error(update.error);
  }
  if (update.draft) {
    const {text,revision:rev} = update.draft;
    if (rev < revision) return;
    revision = rev;
    if (conflict || update.conflict || (pending !== undefined && text !== pending)) {
      conflict = true; sendAfter = pending = undefined; dirty = false;
      error('Draft changed in Continuum. Your local edit is still here. Edit to sync.');
      controls(); return;
    }
    pending = undefined;
    if (!dirty && $('text').value !== text) $('text').value = text;
    flush(); controls(); return;
  }
  if (update.controls) Object.assign(state,update.controls);
  if (update.models) {
    state.models = update.models;
    state.cloudProviders = update.cloudProviders;
    state.cloudFavorites = update.cloudFavorites;
  }
  if (update.append && state.messages?.at(-1)?.streaming) {
    state.messages.at(-1).content += update.append;
    mountedReplies.get(replies.lastElementChild)?.update?.(state.messages.at(-1));
    if (!update.controls && !update.models) return;
  }
  if (update.messages) {
    state.messages = (state.messages || []).slice(0,update.keep).concat(update.messages);
    const live = mountedReplies.get(replies.lastElementChild);
    if (live?.message.streaming && !config.compact && !config.privacy && update.messages.length === 1 &&
        update.messages[0].streaming && replies.children.length === update.keep + 1) {
      live.message = update.messages[0];
      live.update?.(live.message);
      if (!update.controls && !update.models) return;
      return render(0,false);
    }
  }
  render(update.keep, !!update.messages);
});

import { createParticleMascot } from '../../lib/particleMascot.mjs';
'use strict';
const $ = id => document.getElementById(id);
const bridge = window.companion;
let picker;
function updatePicker() {
  if (config.compact || !state.models) {
    picker?.dispose();
    picker = null;
    return;
  }
  import('./picker.jsx').then(({createPicker}) => {
    if (config.compact || !state.models) return;
    picker ??= createPicker($('models'),action);
    picker.update(state);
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
  const expression = config.compact ? state.expression || 'idle' : state.activity?.startsWith('Waiting') ? 'confused'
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
  if (grab && !grab.moved) action('compact');
  grab = null;
};
$('mascot').onpointercancel = () => { if (grab?.scale) mascot?.endDrag(); grab = null; };
$('mascot').onkeydown = e => {
  if (config.compact && ['Enter',' '].includes(e.key)) action('compact');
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
$('stop').onclick = () => action('stop',null,{run:state.run});
$('attach').onclick = () => $('pick').click();
async function attach(list) {
  const key = config.key;
  try {
    const files = Array.from(list);
    if (!files.length || state.streaming) return;
    if (files.length > 10 || files.some(f=>f.size>20971520) || files.reduce((n,f)=>n+f.size,0)>52428800)
      return error('Choose up to 10 files, 20 MB each and 50 MB total.');
    const data = await Promise.all(files.map(async f => ({name:f.name,type:f.type,bytes:await f.arrayBuffer()})));
    if (key === config.key) action('files',data);
  } catch (e) { error(e.message); }
}
$('pick').onchange = e => { attach(e.target.files); e.target.value = ''; };
document.ondragover = e => e.preventDefault();
document.ondrop = e => { e.preventDefault(); attach(e.dataTransfer.files); };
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
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('send').click(); }
};
$('send').onclick = () => {
  error('');
  sendAfter = {streaming:state.streaming,run:state.run};
  flush();
};
function controls() {
  const busy = state.busy || state.streaming;
  $('send').disabled = conflict || !state.available || state.busy || (state.streaming && !state.run) || revision == null ||
    (!$('text').value.trim() && (state.streaming || !state.files?.length));
  $('send').title = state.streaming ? 'Steer running agent' : 'Send';
  $('send').setAttribute('aria-label',$('send').title);
  $('text').disabled = revision == null;
  $('text').hidden = !!config.privacy;
  $('send').hidden = !!config.privacy;
  $('attach').hidden = !!config.privacy;
  $('text').placeholder = state.streaming ? (state.run ? 'Steer running agent…' : 'Starting run…') : 'Message…';
  $('stop').hidden = !state.streaming;
  $('attach').disabled = !!busy;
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
const releases = new WeakMap();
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
layout.observe(scroll);
function transcript(keep = 0) {
  const messages = state.messages || [];
  $('welcome').hidden = messages.length > 0 && !config.compact;
  if (config.compact || config.privacy) keep = 0;
  while (replies.children.length > keep) {
    const child = replies.lastElementChild;
    releases.get(child)?.();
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
      if (m.streaming) {
        const author = el('div',null,'author');
        if (m.avatar) { const img = el('img'); img.src = m.avatar; img.alt = ''; author.append(img); }
        author.append(el('strong',m.name));
        content.append(author,el('div',m.content,'live'));
      } else {
        content.textContent = m.content;
        import('./reply.jsx').then(({mountReply}) => {
          if (article.isConnected) releases.set(article,mountReply(content,m));
        });
      }
    }
    if (!m.streaming) {
      const meta = el('small',null,'meta '+m.role+'-time');
      const text = m.content || m.attachments?.join('\n');
      if (text) {
        const label = m.role === 'user' ? 'Copy prompt' : 'Copy response';
        const icon = 'M8 8h12v13H8z M5 16H3V3h12v2';
        const copy = button('',async () => {
          copy.disabled = true;
          try {
            await navigator.clipboard.writeText(text);
            copy.title = 'Copied';
            copy.dataset.icon = 'M4 12l5 5L20 6';
          } catch { copy.title = 'Copy failed'; copy.dataset.icon = 'M6 6l12 12M18 6L6 18'; }
          setIcon(copy);
          setTimeout(() => {
            copy.disabled = false; copy.title = label; copy.dataset.icon = icon; setIcon(copy);
          },1200);
        });
        copy.title = label; copy.dataset.icon = icon; setIcon(copy);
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
    replies.append(article);
  }
  follow();
}
function render(keep = 0, redraw = true) {
  document.body.classList.toggle('compact',!!config.compact);
  if (redraw) transcript(keep);
  updateMascot();
  updatePicker();
  if (config.compact) return;
  document.body.classList.toggle('working',!!state.streaming);
  document.body.classList.toggle('attention',!!(state.questions?.length || state.approvals?.length));
  $('pin').setAttribute('aria-pressed',String(config.pin));
  $('workspace').hidden = !state.workspace;
  $('title').textContent = config.privacy ? 'Private' : [state.workspace || 'Casual', state.title || 'New chat'].filter(Boolean).join(' · ');
  $('title').title = $('title').textContent;
  $('activity').textContent = state.activity ?? 'Connecting…';
  $('notice').textContent = config.privacy ? '' : state.notice || (state.quote ? 'Included selection · '+state.quote : '');
  for (const id of ['requests','queue','files']) $(id).hidden = !!config.privacy;
  $('queue').replaceChildren(...(state.queue ?? []).map(item => {
    const row = el('div',item.state+' · '+item.content);
    if (item.state === 'queued') row.append(button('Withdraw',()=>action('withdraw',item.id)));
    return row;
  }));
  $('files').replaceChildren(...(state.files ?? []).map((name,i)=>button(name+' ×',()=>action('remove',i))));
  renderRequests(); controls();
}
bridge.onBinding(next => {
  if (next.key !== config.key) {
    state = {}; conflict = false; revision = pending = sendAfter = undefined; dirty = false;
    $('text').value = ''; error(''); $('newMenu').hidden = true;
    lastRequests = null; stick = true;
  }
  const redraw = next.key !== config.key || next.privacy !== config.privacy || next.compact !== config.compact;
  if (next.compact !== config.compact) delete state.expression;
  config = next;
  render(0,redraw);
});
bridge.onUpdate(update => {
  if (update.key !== config.key) return;
  if (update.mascot) {
    $('mascot').style.setProperty('--mascot-size', update.mascot.size+'px');
    appearance = update.mascot; lastExpression = null;
    document.documentElement.dataset.appearance = update.style === 'skeu' ? 'skeu' : 'flat';
    if (appearance.colorMode === 'theme') {
      const paint = document.createElement('canvas').getContext('2d');
      paint.fillStyle = update.accent || '#dbb878';
      paint.fillRect(0,0,1,1);
      appearance.color = Array.from(paint.getImageData(0,0,1,1).data).slice(0,3);
    }
    updateMascot(); return;
  }
  if ('expression' in update) { state.expression = update.expression; updateMascot(); return; }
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
      controls(); $('send').disabled = true; return;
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
    const live = replies.lastElementChild?.querySelector('.live');
    if (live) live.append(update.append);
    if (!update.controls && !update.models) return;
  }
  if (update.messages) {
    state.messages = (state.messages || []).slice(0,update.keep).concat(update.messages);
    const live = replies.lastElementChild?.querySelector('.live');
    if (live && !config.compact && !config.privacy && update.messages.length === 1 &&
        update.messages[0].streaming && replies.children.length === update.keep + 1) {
      live.textContent = update.messages[0].content;
      if (!update.controls && !update.models) return;
      return render(0,false);
    }
  }
  render(update.keep, !!update.messages);
});

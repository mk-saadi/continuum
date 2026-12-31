'use strict';

// Runs only in an isolated world: page text is data, never agent instructions.
function install(documentId) {
  if (window.__continuumBrowser) return;
  let revision = 0, refs = new Map();
  new MutationObserver(() => revision++).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  const clean = (value, limit = 180) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, limit);
  const rendered = el => { const r = el.getBoundingClientRect(), s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && !el.closest('[hidden],[inert],[aria-hidden="true"]'); };
  const visible = el => { const r = el.getBoundingClientRect(), s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && r.bottom > 0 && r.right > 0 && r.top < el.ownerDocument.defaultView.innerHeight && r.left < el.ownerDocument.defaultView.innerWidth; };
  const describe = el => clean(el.getAttribute('aria-label') ||
    (el.getAttribute('aria-labelledby') || '').split(/\s+/).map(id => el.getRootNode().getElementById(id)?.textContent || '').join(' ').trim() ||
    el.labels?.[0]?.innerText || el.innerText || el.getAttribute('title') || el.querySelector('img[alt]')?.getAttribute('alt') ||
    el.querySelector('svg title')?.textContent || el.getAttribute('placeholder') || el.getAttribute('alt') || el.getAttribute('name'));
  const controls = 'a,button,input,textarea,select,summary,[contenteditable]:not([contenteditable="false"]),[onclick],[tabindex]:not([tabindex="-1"]),' +
    'button link textbox checkbox combobox tab radio switch menuitem menuitemcheckbox menuitemradio option treeitem slider spinbutton searchbox'.split(' ').map(role => '[role="'+role+'"]').join(',');
  const headings = 'h1,h2,h3,h4,h5,h6,[role="heading"]';
  function* walk(root, frames = []) {
    // Walk text nodes once, including slotted content, without flattening whole containers.
    const stack = Array.from(root.childNodes).reverse();
    while (stack.length) {
      const node = stack.pop();
      if (node.nodeType === 3) {
        if (node.data.trim()) yield {el:node.parentElement || root.host, text:node.data, frames};
        continue;
      }
      if (node.nodeType !== 1 || node.matches('script,style,template,noscript,head,[hidden],[inert],[aria-hidden="true"]')) continue;
      yield {el:node, frames};
      if (node.localName === 'iframe') {
        if (node.contentDocument && rendered(node) && frames.length < 6) yield* walk(node.contentDocument, [...frames,node]);
        continue;
      }
      if (node.matches('select,textarea')) continue;
      const assigned = node.localName === 'slot' && node.assignedNodes?.();
      const children = assigned?.length ? assigned : (node.shadowRoot || node).childNodes;
      for (let i=children.length-1; i>=0; i--) stack.push(children[i]);
    }
  }
  function snapshot(query, scope = 'page', offset = 0, mode = 'auto', section = '') {
    refs = new Map();
    const lines = [], needle = query.trim().toLowerCase();
    let length = 0, matched = 0, nextOffset = null, visited = 0, limited = false;
    let inSection = !section, level = 0;
    function emit(value, found, offscreen) {
      const text = value.replace(/\s+/g,' ').trim();
      if (!text || (needle && !text.toLowerCase().includes(needle))) return true;
      // Search before splitting. Preserve context even when a match spans chunks.
      const start = needle ? Math.max(0,text.toLowerCase().indexOf(needle)-160) : 0;
      const size = mode === 'auto' ? 400 : 900;
      for (let i=start;i<text.length;i+=size) {
        if (matched++ < offset) { if (needle) break; continue; }
        const ref = String(matched);
        const line = (found ? '['+ref+'] ' : '') + text.slice(i,i+size) +
          (offscreen && found ? ' (offscreen; revealed automatically for ref actions)' : '');
        if (length + line.length + 1 > 8000 || lines.length >= 150) {
          nextOffset = matched-1; return false;
        }
        if (found) refs.set(ref,found);
        lines.push(line); length += line.length+1;
        if (needle) break;
      }
      return true;
    }
    for (const {el, text, frames} of walk(document)) {
      if (++visited > 20000) { limited=true; break; }
      if (!el) continue;
      const tag = el.localName;
      const heading = !text && el.matches(headings);
      if (section && heading && rendered(el)) {
        const depth = Number(el.getAttribute('aria-level') || tag[1]) || 2;
        if (inSection && depth <= level) break;
        if (!inSection && el.innerText.toLowerCase().includes(section.toLowerCase())) { inSection=true; level=depth; }
      }
      if (!inSection) continue;
      const control = !text && el.matches(controls);
      const row = !text && el.matches('tr,[role="row"]');
      if (mode === 'interactive' && !control) continue;
      if (mode === 'read' && control && !heading && !row) continue;
      if (mode === 'table' && !row) continue;
      if (mode === 'structure' && !heading && !el.matches('main,nav,article,aside,section,header,footer,form,table,[role="landmark"]')) continue;
      if (text && (mode==='structure' || el.closest(headings+',tr,[role="row"]'))) continue;
      if (text && mode!=='read' && el.closest(controls)) continue;
      if (!text && !control && !heading && !row && mode!=='structure' && !['img','iframe'].includes(tag)) continue;
      if (!rendered(el)) continue;
      const offscreen = !visible(el) || frames.some(frame=>!visible(frame));
      if (scope === 'viewport' && offscreen) continue;
      let value, found;
      if (text) value = text;
      else if (row) {
        const cells = [...el.querySelectorAll('th,td,[role="cell"],[role="columnheader"],[role="rowheader"],[role="gridcell"]')];
        value = 'row: '+cells.filter(rendered).map(cell=>cell.innerText.trim()).join(' | ');
      } else if (control && mode!=='structure') {
        const label = describe(el);
        const states = [];
        for (const name of ['aria-pressed','aria-checked','aria-expanded','aria-selected','aria-current','aria-disabled']) {
          if (el.hasAttribute(name)) states.push(name+'='+el.getAttribute(name));
        }
        if (['checkbox','radio'].includes(el.type)) states.push('checked='+el.checked);
        if (el.matches('input,textarea,select') && !['password','file'].includes(el.type)) states.push('value='+JSON.stringify(el.value));
        if (tag==='a') states.push('href='+clean(el.getAttribute('href'),300));
        if (tag==='select') states.push('options='+[...el.options].map(o=>o.label+(o.disabled?' (disabled)':'')).join(' | '));
        value = (el.getAttribute('role') || (el.isContentEditable ? 'textbox' : tag))+(el.type?' '+el.type:'')+' '+(label || '(unlabeled)')+
          (el.disabled?' (disabled)':'')+(states.length?' {'+states.join(', ')+'}':'');
        if (tag!=='select' && el.innerText && !label.includes(el.innerText.trim())) value+=' '+el.innerText;
        found = {el,tag,label,frames,href:el.getAttribute('href')};
      } else if (tag==='iframe') value = el.contentDocument ? 'iframe: '+(el.title || 'embedded') : 'iframe: cross-origin content unavailable';
      else if (heading) value = tag+': '+el.innerText;
      else if (tag==='img') value = el.alt ? 'image: '+el.alt : '';
      else value = tag+': '+(el.getAttribute('aria-label') || el.title || '');
      if (!emit(value,found,offscreen)) break;
    }
    return { documentId, revision, width:innerWidth,height:innerHeight,scrollX,scrollY,text:lines.join('\n'),
      truncated:limited || nextOffset!==null,scope,offset,next_offset:nextOffset,scan_limited:limited };
  }
  function element(ref, expectedDocument) {
    const found = refs.get(String(ref));
    if (expectedDocument !== documentId || !found || !found.el.isConnected || !rendered(found.el) || found.frames.some(frame=>!frame.isConnected || !rendered(frame)) || found.el.ownerDocument !== (found.frames.at(-1)?.contentDocument || document) || found.href !== found.el.getAttribute('href') || found.tag !== found.el.localName || found.label !== describe(found.el)) throw new Error('STALE_ELEMENT: Inspect the page again before acting.');
    if (found.el.disabled || found.el.getAttribute('aria-disabled') === 'true') throw new Error('This element is disabled.');
    return found.el;
  }
  function stamp() {
    // Compare visible geometry and meaning, not transient DOM node identity.
    // Frameworks can replace a node without changing what a screenshot shows.
    let layout = '', count = 0;
    let limited = false;
    for (const {el,text,frames} of walk(document)) {
      if (++count > 20000) { limited = true; break; }
      if (!el || text || !el.matches(controls+',iframe,canvas,video,[role]') || !visible(el) || frames.some(frame=>!visible(frame))) continue;
      if (layout.length > 250000) { limited = true; break; }
      const r = el.getBoundingClientRect();
      layout += JSON.stringify([el.tagName, el.getAttribute('role'), el.type || '', describe(el), el.getAttribute('href'), el.disabled, el.checked, el.getAttribute('aria-expanded'),
        r.x.toFixed(1), r.y.toFixed(1), r.width.toFixed(1), r.height.toFixed(1)]);
    }
    return { documentId, revision, width: innerWidth, height: innerHeight, scrollX, scrollY, layout, limited };
  }
  let pointerNode, pointerTimer;
  function pointer(x, y, pressed = false) {
    if (!pointerNode?.isConnected) {
      pointerNode = document.createElement('div'); pointerNode.setAttribute('aria-hidden', 'true'); pointerNode.setAttribute('data-continuum-pointer', '');
      pointerNode.style.cssText = 'position:fixed;left:0;top:0;width:24px;height:30px;z-index:2147483647;pointer-events:none;transition:transform 120ms ease-out;filter:drop-shadow(0 0 2px white)';
      // DOM construction works on pages enforcing Trusted Types (including Gmail).
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      for (const [name, value] of Object.entries({ viewBox: '0 0 24 30', width: '24', height: '30' })) svg.setAttribute(name, value);
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      for (const [name, value] of Object.entries({ d: 'M2 2L2 24L8 19L13 28L17 26L12 17L21 16Z', fill: '#151515', stroke: 'white', 'stroke-width': '2' })) path.setAttribute(name, value);
      svg.append(path); pointerNode.append(svg);
      document.documentElement.append(pointerNode);
    }
    pointerNode.style.display = 'block'; pointerNode.style.transform = `translate(${x}px,${y}px)`;
    if (pressed) pointerNode.animate?.([{ opacity: .5 }, { opacity: 1 }], { duration: 220 });
    clearTimeout(pointerTimer); pointerTimer = setTimeout(() => { if (pointerNode) pointerNode.style.display = 'none'; }, 15000);
  }
  function quiet(idle, max) {
    return new Promise(resolve => {
      let timer;
      const done = () => { observer.disconnect(); clearTimeout(timer); clearTimeout(cap); resolve(true); };
      const observer = new MutationObserver(records => { if (records.some(record => !pointerNode?.contains(record.target))) { clearTimeout(timer); timer = setTimeout(done, idle); } });
      observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
      timer = setTimeout(done, idle); const cap = setTimeout(done, max);
    });
  }
  window.__continuumBrowser = {
    pointer, quiet,
    snapshot,
    stamp,
    link(ref, doc) {
      const el = element(ref, doc);
      if (el.localName !== 'a' || el.hasAttribute('download') || typeof el.href !== 'string') throw Error('Use an ordinary link ref.');
      return el.href;
    },
    target(ref, doc) {
      const el = element(ref, doc); el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      const r = el.getBoundingClientRect(), win = el.ownerDocument.defaultView;
      let x = (Math.max(0,r.left)+Math.min(win.innerWidth,r.right))/2;
      let y = (Math.max(0,r.top)+Math.min(win.innerHeight,r.bottom))/2;
      function verify(node) {
        let hit = node.ownerDocument.elementFromPoint(x,y);
        while (hit?.shadowRoot && hit !== node) {
          const inner = hit.shadowRoot.elementFromPoint(x,y);
          if (!inner || inner===hit) break;
          hit=inner;
        }
        if (!hit || !node.contains(hit)) throw new Error('Element is covered; inspect the page again.');
      }
      verify(el);
      for (const frame of [...refs.get(String(ref)).frames].reverse()) {
        const bounds = frame.getBoundingClientRect();
        x = bounds.left + (frame.clientLeft+x)*bounds.width/frame.offsetWidth;
        y = bounds.top + (frame.clientTop+y)*bounds.height/frame.offsetHeight;
        verify(frame);
      }
      return { x, y };
    },
    focus(ref, doc) {
      const el = element(ref, doc);
      if (!(el.isContentEditable || el.matches('input,textarea,[role="textbox"]')) || ['file', 'password'].includes(el.type)) throw new Error('Choose an editable non-password field.');
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      const bounds = el.getBoundingClientRect(); pointer(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
      el.focus();
      if (el.getRootNode().activeElement !== el) throw new Error('Field could not be focused.');
      if (el.select) el.select(); else { const r = el.ownerDocument.createRange(); r.selectNodeContents(el); const s = el.ownerDocument.getSelection(); s.removeAllRanges(); s.addRange(r); }
    },
    choose(ref, doc, option) {
      const el = element(ref, doc); if (el.tagName !== 'SELECT') throw new Error('Choose a select element.');
      const found = [...el.options].find(item => item.value === option || item.text === option || item.label === option);
      if (!found || found.disabled) throw new Error('Option unavailable.');
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      const bounds = el.getBoundingClientRect(); pointer(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2, true);
      el.value = found.value; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
    },
    scroll(amount) { window.scrollBy({ top: innerHeight * amount, behavior: 'instant' }); },
  };
}
const WORLD = 1081;
async function world(contents, expression) {
  const answer = await contents.executeJavaScriptInIsolatedWorld(WORLD, [{ code: `(async () => { try { (${install.toString()})(${JSON.stringify(require("node:crypto").randomUUID())}); return { value: await (${expression}) }; } catch (error) { return { error: String(error?.message || error) }; } })()` }]);
  if (answer?.error) throw new Error(answer.error);
  return answer?.value;
}
module.exports = { world };

'use strict';

// Runs only in an isolated world: page text is data, never agent instructions.
function install(documentId) {
  if (window.__continuumBrowser) return;
  let revision = 0, refs = new Map();
  new MutationObserver(() => revision++).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  const clean = (value, limit = 180) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, limit);
  const rendered = el => { const r = el.getBoundingClientRect(), s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && !el.closest('[hidden],[inert],[aria-hidden="true"]'); };
  const visible = el => { const r = el.getBoundingClientRect(), s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth; };
  const describe = el => clean(el.getAttribute('aria-label') ||
    (el.getAttribute('aria-labelledby') || '').split(/\s+/).map(id => document.getElementById(id)?.textContent || '').join(' ').trim() ||
    el.labels?.[0]?.innerText || el.innerText || el.getAttribute('title') || el.querySelector('img[alt]')?.getAttribute('alt') ||
    el.querySelector('svg title')?.textContent || el.getAttribute('placeholder') || el.getAttribute('alt') || el.getAttribute('name'));
  function snapshot(query, scope = 'page', offset = 0) {
    refs = new Map(); const lines = []; let length = 0, truncated = false, id = 0, matched = 0, nextOffset = null;
    const nodes = document.querySelectorAll('h1,h2,h3,h4,p,li,a,button,input,textarea,select,[role],iframe');
    let visited = 0;
    for (const el of nodes) {
      if (++visited > 20000) { truncated = true; break; }
      if (!rendered(el) || (scope === 'viewport' && !visible(el))) continue;
      const label = describe(el), tag = el.tagName.toLowerCase();
      if (query && !label.toLowerCase().includes(query.toLowerCase())) continue;
      const offscreen = !visible(el);
      let line, foundRef;
      if (el.matches('a,button,input,textarea,select,[role="button"],[role="link"],[role="textbox"],[role="checkbox"],[role="combobox"]')) {
        const ref = String(++id); foundRef = { ref, el, tag, label };
        const states = [];
        for (const name of ['aria-pressed', 'aria-checked', 'aria-expanded', 'aria-selected', 'aria-current']) {
          if (el.hasAttribute(name)) states.push(`${name}=${el.getAttribute(name)}`);
        }
        if (['checkbox', 'radio'].includes(el.type)) states.push(`checked=${el.checked}`);
        if (el.matches('input,textarea,select') && el.type !== 'password' && el.type !== 'file') states.push(`value=${JSON.stringify(clean(el.value, 160))}`);
        if (tag === 'a') states.push(`href=${clean(el.getAttribute('href'), 300)}`);
        line = `[${ref}] ${el.getAttribute('role') || tag}${el.type ? ` ${el.type}` : ''} ${label || '(unlabeled)'}${el.disabled ? ' (disabled)' : ''}${states.length ? ` {${states.join(', ')}}` : ''}`;
      } else if (tag === 'iframe') line = 'iframe (embedded content is not included in this text inspection)';
      else line = `${tag}: ${label}`;
      if (!label && tag !== 'iframe' && !foundRef) continue;
      if (matched++ < offset) continue;
      if (offscreen) line += ' (offscreen; revealed automatically for ref actions)';
      if (length + line.length > 8000 || lines.length >= 150) { truncated = true; nextOffset = matched - 1; break; }
      if (foundRef) refs.set(foundRef.ref, { el, tag, label });
      lines.push(line); length += line.length + 1;
    }
    return { documentId, revision, width: innerWidth, height: innerHeight, scrollX, scrollY, text: lines.join('\n'), truncated, scope, offset, next_offset: nextOffset, scan_limited: visited > 20000 };
  }
  function element(ref, expectedDocument) {
    const found = refs.get(String(ref));
    if (expectedDocument !== documentId || !found || !found.el.isConnected || !rendered(found.el) || found.tag !== found.el.tagName.toLowerCase() || found.label !== describe(found.el)) throw new Error('STALE_ELEMENT: Inspect the page again before acting.');
    if (found.el.disabled) throw new Error('This element is disabled.');
    return found.el;
  }
  function stamp() {
    // Compare visible geometry and meaning, not transient DOM node identity.
    // Frameworks can replace a node without changing what a screenshot shows.
    let layout = '', count = 0;
    for (const el of document.querySelectorAll('a,button,input,textarea,select,[role],iframe')) {
      if (++count > 2000) break;
      if (!visible(el)) continue;
      const r = el.getBoundingClientRect();
      layout += JSON.stringify([el.tagName, el.getAttribute('role'), el.type || '', describe(el), el.getAttribute('href'),
        r.x.toFixed(1), r.y.toFixed(1), r.width.toFixed(1), r.height.toFixed(1)]);
    }
    return { documentId, revision, width: innerWidth, height: innerHeight, scrollX, scrollY, layout };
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
    target(ref, doc) {
      const el = element(ref, doc); el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      const r = el.getBoundingClientRect(), x = (Math.max(0, r.left) + Math.min(innerWidth, r.right)) / 2, y = (Math.max(0, r.top) + Math.min(innerHeight, r.bottom)) / 2;
      const hit = document.elementFromPoint(x, y);
      if (!hit || !(el === hit || el.contains(hit))) throw new Error('Element is covered; inspect the page again.');
      return { x, y };
    },
    focus(ref, doc) {
      const el = element(ref, doc);
      if (!el.matches('input,textarea,[contenteditable="true"],[role="textbox"]') || ['file', 'password'].includes(el.type)) throw new Error('Choose an editable non-password field.');
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      const bounds = el.getBoundingClientRect(); pointer(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
      el.focus(); if (el.select) el.select(); else { const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
    },
    choose(ref, doc, option) {
      const el = element(ref, doc); if (el.tagName !== 'SELECT') throw new Error('Choose a select element.');
      const found = [...el.options].find(item => item.value === option || item.text === option);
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

const STRIPS = '.ui-tab-strip, #right-sidebar .bc-filters';
const ACTIVE = 'button[aria-selected="true"], button[aria-pressed="true"]';

// One moving material per strip; the buttons retain their labels and semantics.
export function initializeTabMotion(root = document) {
  const tracked = new Map();
  let frame;
  function update(strip) {
    const active = strip.querySelector(ACTIVE);
    if (!active || !active.getClientRects().length) {
      strip.removeAttribute('data-tab-motion');
      return;
    }
    // Read the appearance's original selected material before suppressing it.
    strip.setAttribute('data-tab-measure', '');
    const material = getComputedStyle(active);
    const background = material.background;
    const shadow = material.boxShadow;
    const radius = material.borderRadius;
    strip.removeAttribute('data-tab-measure');
    const box = active.getBoundingClientRect();
    const track = strip.getBoundingClientRect();
    const first = !strip.hasAttribute('data-tab-ready');
    strip.style.setProperty('--tab-indicator-background', background);
    strip.style.setProperty('--tab-indicator-shadow', shadow);
    strip.style.setProperty('--tab-indicator-radius', radius);
    strip.style.setProperty('--tab-indicator-x', `${box.left - track.left - strip.clientLeft + strip.scrollLeft}px`);
    strip.style.setProperty('--tab-indicator-y', `${box.top - track.top - strip.clientTop + strip.scrollTop}px`);
    strip.style.setProperty('--tab-indicator-width', `${box.width}px`);
    strip.style.setProperty('--tab-indicator-height', `${box.height}px`);
    strip.setAttribute('data-tab-motion', '');
    if (first) {
      // Establish the initial position without sweeping across from the origin.
      getComputedStyle(strip, '::after').transform;
      strip.setAttribute('data-tab-ready', '');
    }
  }
  function schedule() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      for (const [strip, cleanup] of tracked) {
        if (!strip.isConnected) { cleanup(); tracked.delete(strip); }
        else update(strip);
      }
    });
  }
  function discover() {
    for (const strip of root.querySelectorAll(STRIPS)) {
      if (tracked.has(strip)) continue;
      const changes = new MutationObserver(schedule);
      changes.observe(strip, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-selected', 'aria-pressed', 'disabled'] });
      const resize = new ResizeObserver(schedule);
      resize.observe(strip);
      strip.querySelectorAll('button').forEach(button => resize.observe(button));
      tracked.set(strip, () => { changes.disconnect(); resize.disconnect(); });
      update(strip);
    }
    schedule();
  }
  const discovery = new MutationObserver(records => {
    if (records.some(record => [...record.addedNodes, ...record.removedNodes].some(node => node.nodeType === 1 && (node.matches?.(STRIPS) || node.querySelector?.(STRIPS))))) discover();
  });
  discovery.observe(root.documentElement, { childList: true, subtree: true });
  const appearance = new MutationObserver(schedule);
  appearance.observe(root.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-theme-mode', 'data-appearance', 'data-style'] });
  window.addEventListener('resize', schedule);
  discover();
  return () => {
    cancelAnimationFrame(frame);
    discovery.disconnect(); appearance.disconnect();
    window.removeEventListener('resize', schedule);
    for (const [strip, cleanup] of tracked) {
      cleanup(); strip.removeAttribute('data-tab-motion'); strip.removeAttribute('data-tab-ready');
    }
    tracked.clear();
  };
}

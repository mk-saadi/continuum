import {hudColors} from '../../lib/mascotSphere.mjs';
import {renderHud} from '../../lib/mascotHud.mjs';
const host = document.querySelector('section');
window.statusCard.anchor(({below,anchor,edge})=>{
  host.classList.toggle('below',below);
  host.style.setProperty('--hud-edge',edge+'px');
  host.style.setProperty('--anchor',anchor+'px');
});
let cleanup;
window.statusCard.listen(card=>{
  cleanup?.();
  if (!card) return host.replaceChildren();
  const colors = hudColors(card.color,card.glassPalette);
  for (const name of Array.from(host.style)) if (name.startsWith('--glass-')) host.style.removeProperty(name);
  for (const [name,value] of Object.entries(colors)) host.style.setProperty(name,value);
  host.classList.toggle('reduced',!!card.reduced);
  cleanup = renderHud(host,card);
});

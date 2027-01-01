import {renderHud} from '../../lib/mascotHud.mjs';
const host = document.querySelector('section');
window.statusCard.anchor(({below,anchor})=>{
  host.classList.toggle('below',below);
  host.style.setProperty('--anchor',anchor+'px');
});
let cleanup;
window.statusCard.listen(({serial,card})=>{
  cleanup?.();
  if (!card) return;
  host.style.setProperty('--face',card.color);
  host.classList.toggle('reduced',!!card.reduced);
  cleanup = renderHud(host,card);
  window.statusCard.measured(serial,Math.ceil(host.getBoundingClientRect().height));
});

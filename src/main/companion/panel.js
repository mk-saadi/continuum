import {elapsed} from '../../lib/mascotStatus.mjs';
const get = selector=>document.querySelector(selector);
let timer;
window.statusCard.listen(({serial,palette,card})=>{
  clearInterval(timer);
  if (!card) return;
  for (const [name,value] of Object.entries(palette)) document.body.style.setProperty('--'+name,value);
  get('header').hidden=!card.title;
  get('strong').textContent=card.title || '';
  get('main').textContent=card.label;
  const counts=get('#counts');
  counts.replaceChildren();
  for (const line of (card.counts || '').split('\n').filter(Boolean)) {
    const [label,total,...states]=line.split(' · ');
    const group=document.createElement('div');
    const name=document.createElement('b');
    name.textContent=label;
    const amount=document.createElement('small');
    amount.textContent=total;
    const progress=document.createElement('p');
    progress.textContent=states.join(' · ');
    group.append(name,amount,progress);
    counts.append(group);
  }
  get('footer').hidden=!card.plan;
  if (card.plan) {
    get('span').textContent=card.plan.done+' / '+card.plan.total+' steps';
    get('progress').max=card.plan.total;
    get('progress').value=card.plan.done;
  }
  const tick=()=>{get('time').textContent=card.started ? elapsed(card.duration ?? (Date.now()-card.started)) : '';};
  tick();
  if (card.started && card.duration==null) timer=setInterval(tick,1000);
  window.statusCard.measured(serial,Math.ceil(get('section').getBoundingClientRect().height)+10);
});

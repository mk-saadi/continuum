// Runtime-only state: sleeping tabs must not be persisted as asleep across starts.
let sleeping = new Set();
const listeners = new Set();
export const getHibernatedTabs = () => sleeping;
export function subscribeHibernatedTabs(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export function setTabHibernated(id, value) {
  if (!id || sleeping.has(id) === value) return;
  sleeping = new Set(sleeping);
  if (value) sleeping.add(id); else sleeping.delete(id);
  for (const listener of listeners) listener();
}

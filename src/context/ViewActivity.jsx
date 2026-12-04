import React, { createContext, memo, useContext, useEffect, useRef, useSyncExternalStore } from 'react';

const ActivityContext = createContext(true);
const noopSubscribe = () => () => {};
const visible = () => typeof document === 'undefined' || !document.hidden;
const subscribeVisibility = listener => {
  document.addEventListener('visibilitychange', listener);
  return () => document.removeEventListener('visibilitychange', listener);
};
export function usePageVisible() {
  return useSyncExternalStore(subscribeVisibility, visible, () => true);
}
export function useViewActive() {
  const parent = useContext(ActivityContext);
  const pageVisible = usePageVisible();
  return parent && pageVisible;
}
// Mount on first activation, then keep local forms, folders and scroll state.
// Stop parent-driven
// rendering while hidden. Descendant effects use useActiveEffect to clean up.
const RetainedChildren = memo(({ children }) => children, (old, next) => !next.active && !old.active);
export function ViewActivity({ active, children }) {
  const parent = useViewActive();
  const enabled = parent && active;
  const visited = useRef(false);
  if (enabled) visited.current = true;
  return <ActivityContext.Provider value={enabled}><RetainedChildren active={enabled}>{visited.current ? children : null}</RetainedChildren></ActivityContext.Provider>;
}
export function useActiveEffect(effect, dependencies) {
  const active = useViewActive();
  useEffect(() => active ? effect() : undefined, [active, ...dependencies]);
}
export function useActiveSubscription(subscribe) {
  return useViewActive() ? subscribe : noopSubscribe;
}

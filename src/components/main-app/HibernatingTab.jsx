import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import {setTabHibernated} from '../../lib/tabHibernationState.mjs';
import useHibernationDelay from '../../hooks/useHibernationDelay.js';

export const TAB_SUSPEND_DELAY_MS = 5 * 60 * 1000;
const HibernationContext = createContext(null);
export const useHibernationCache = () => useContext(HibernationContext);
// Only small unsaved UI values survive; transcript trees and effects are released.
export function useHibernationState(key, initial) {
  const cache = useHibernationCache();
  const [value, setValue] = useState(() => cache?.values.has(key) ? cache.values.get(key) : typeof initial === 'function' ? initial() : initial);
  if (cache) cache.values.set(key, value);
  return [value, setValue];
}
export default function HibernatingTab({ active, busy, sessionId, tabId, children, delay: override }) {
  const configured = useHibernationDelay();
  const delay = override ?? configured;
  const [sleeping, setSleeping] = useState(false);
  const visited = useRef(active || busy);
  const cache = useRef({ values: new Map(), sleeping: false });
  const current = useRef({active, busy}); current.current = {active, busy};
  if (active || busy) visited.current = true;
  const asleep = sleeping && !active && !busy;
  cache.current.sleeping = asleep;
  useEffect(() => { setTabHibernated(tabId, !visited.current || asleep); }, [tabId, asleep, active, busy]);
  useEffect(() => () => setTabHibernated(tabId, false), [tabId]);
  useEffect(() => {
    if (active || busy || !delay) { setSleeping(false); return; }
    let timer, live = true;
    const sleep = async () => {
      // Backend work may outlive the visible main-chat stream status.
      let allowed = true;
      try { if (sessionId && window.continuumBrowser?.canHibernate) allowed = await window.continuumBrowser.canHibernate({sessionId}); } catch { allowed = false; }
      if (!live || current.current.active || current.current.busy) return;
      if (allowed && !cache.current.isBusy?.()) setSleeping(true);
      else timer = setTimeout(sleep, delay);
    };
    timer = setTimeout(sleep, delay);
    return () => { live = false; clearTimeout(timer); };
  }, [active, busy, delay, sessionId]);
  return <HibernationContext.Provider value={cache.current}>{visited.current && !asleep ? children : null}</HibernationContext.Provider>;
}

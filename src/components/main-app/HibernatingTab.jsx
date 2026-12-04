import React, { memo, useEffect, useRef, useState } from 'react';

export const TAB_SUSPEND_DELAY_MS = 3 * 60 * 1000;
const RetainedPane = memo(({ children }) => children, (previous, next) => previous.suspended && next.suspended);

// Freeze idle panes without unmounting their request owner, drafts or scroll
// geometry. Busy panes always receive updates, including approvals and errors.
export default function HibernatingTab({ active, busy, children, delay = TAB_SUSPEND_DELAY_MS }) {
  const [suspended, setSuspended] = useState(false);
  const visited = useRef(active || busy);
  if (active || busy) visited.current = true;
  useEffect(() => {
    if (active || busy) { setSuspended(false); return; }
    const timer = setTimeout(() => setSuspended(true), delay);
    return () => clearTimeout(timer);
  }, [active, busy, delay]);
  return <RetainedPane suspended={!active && !busy && suspended}>{visited.current ? children : null}</RetainedPane>;
}

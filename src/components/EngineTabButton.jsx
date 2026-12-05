import React from 'react';

// Actions use the same recessed strip as the sidebar, without claiming tab
// semantics. Stateful filters supply aria-pressed themselves.
export default function EngineTabButton({ className = '', type = 'button', ...props }) {
  return <button type={type} className={`engine-tab-button cursor-pointer text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-40 ${className}`} {...props} />;
}

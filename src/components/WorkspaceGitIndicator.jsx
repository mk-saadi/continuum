import React, { useEffect, useId, useRef, useState } from 'react';
import { LuGitBranch } from 'react-icons/lu';
import { usePageVisible } from '../context/ViewActivity.jsx';
import './workspaceGitIndicator.css';

export default function WorkspaceGitIndicator({ projectId, active = true }) {
  const visible = usePageVisible();
  const [summary, setSummary] = useState(null);
  const [open, setOpen] = useState(false);
  const button = useRef(null);
  const popover = useRef(null);
  const id = useId();
  useEffect(() => {
    if (!active || !visible || !projectId || !window.api?.getWorkspaceGitSummary) return;
    let cancelled = false, pending = false;
    const refresh = async () => {
      if (pending) return;
      pending = true;
      try {
        const value = await window.api.getWorkspaceGitSummary(projectId);
        if (!cancelled) { setSummary(value); if (!value?.available) setOpen(false); }
      } catch { if (!cancelled) { setSummary(null); setOpen(false); } }
      finally { pending = false; }
    };
    void refresh();
    const timer = setInterval(refresh, 5000);
    window.addEventListener('focus', refresh);
    return () => { cancelled = true; clearInterval(timer); window.removeEventListener('focus', refresh); };
  }, [projectId, active, visible]);
  useEffect(() => {
    if (!active || !visible) popover.current?.hidePopover();
  }, [active, visible]);
  function positionPopover() {
    const panel = popover.current;
    if (!panel || !button.current) return;
    const rect = button.current.getBoundingClientRect();
    panel.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - 296))}px`;
    panel.style.bottom = `${window.innerHeight - rect.top + 8}px`;
  }
  useEffect(() => {
    if (!open) return;
    window.addEventListener('resize', positionPopover);
    return () => window.removeEventListener('resize', positionPopover);
  }, [open]);
  if (!summary?.available) return null;
  const branch = summary.branch || 'Unknown branch';
  function toggle() {
    const panel = popover.current;
    if (panel.matches(':popover-open')) { panel.hidePopover(); return; }
    positionPopover();
    panel.showPopover();
    panel.focus({ preventScroll: true });
  }
  return <>
    <button ref={button} type="button" className="composer-git-trigger ui-secondary-button material-control sk-button"
      onClick={toggle} aria-label={`Git: ${branch}, ${summary.changed} changed`}
      aria-expanded={open} aria-controls={id} aria-haspopup="dialog">
      <LuGitBranch aria-hidden="true" />
      <span className="composer-git-branch">{branch}</span>
      {summary.changed > 0 && <span className="composer-git-count">· {summary.changed} changed</span>}
    </button>
    <div ref={popover} id={id} popover="auto" role="dialog" aria-label="Workspace Git details" tabIndex={-1}
      className="composer-git-popover material-popover sk-menu" onToggle={event => setOpen(event.newState === 'open')}>
      <h3>Git repository</h3>
      <p className="composer-git-detail-branch">{branch}</p>
      <p className="composer-git-path">{summary.root}</p>
      <dl>{[['Staged', summary.staged], ['Unstaged', summary.unstaged], ['Untracked', summary.untracked], ['Conflicts', summary.conflicts],
        ...(summary.ahead !== null ? [['Ahead', summary.ahead], ['Behind', summary.behind]] : [])].map(([label, count]) =>
          <div key={label}><dt>{label}</dt><dd>{count}</dd></div>)}</dl>
      <p className="composer-git-note">{summary.ahead === null ? 'No upstream tracking branch. ' : ''}Local status · refreshes automatically.</p>
    </div>
  </>;
}

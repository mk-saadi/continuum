import { PERMISSION_MODE_LABELS } from '../../lib/permissionModes.mjs';
import { usePermissionCatalog } from '../usePermissionCatalog.js';
import React, { useEffect, useRef, useState } from 'react';
import { FiX } from 'react-icons/fi';
import { NumberField } from '../FormControls';
import { describeMissedPolicy, modelLabel } from '../../lib/scheduledTasks.mjs';
import SchedulePreview from './SchedulePreview.jsx';

export default function TaskActionDialog({ task, mode, models, onClose, onSnooze }) {
  usePermissionCatalog();
  const ref = useRef(null);
  const [minutes, setMinutes] = useState('60');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { const dialog = ref.current; dialog.showModal(); return () => dialog.close(); }, []);
  return <dialog ref={ref} aria-labelledby="task-action-title" className="task-editor-modal material-dialog sk-window sk-dialog m-auto w-[min(620px,calc(100vw-32px))] p-0" onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <form className="tasks-editor" onSubmit={async event => {
      event.preventDefault(); if (mode !== 'snooze' || busy) return;
      const value = Number(minutes);
      if (!Number.isSafeInteger(value) || value < 1 || value > 10080) { setError('Choose 1 to 10080 minutes.'); return; }
      setBusy(true); try { await onSnooze(value); onClose(); } catch (cause) { setError(cause.message); } finally { setBusy(false); }
    }}>
      <header className="tasks-editor-header material-header sk-window-header"><h2 id="task-action-title">{mode === 'snooze' ? 'Snooze next run' : task.name}</h2><button type="button" aria-label="Close task details" className="task-editor-close ui-secondary-button material-control sk-button" disabled={busy} onClick={onClose}><FiX /></button></header>
      <div className="tasks-editor-scroll"><div className="tasks-editor-body">
        {mode === 'snooze' ? <><p>Delay the next run of “{task.name}”. Later runs keep their original schedule. Occurrences passed during the delay are combined into this run.</p><NumberField label="Delay (minutes)" min={1} max={10080} value={minutes} onChange={event => setMinutes(event.target.value)} required /></> : <>
          <p className="tasks-muted">{task.archivedAt ? 'Archived · restore returns this task paused.' : task.enabled ? 'Enabled' : 'Paused'}</p>
          <SchedulePreview schedule={task.schedule} timezone={task.timezone} enabled={task.enabled && !task.archivedAt} nextRunAt={task.nextRunAt} />
          <dl className="tasks-info"><dt>Chat</dt><dd>{task.chatMode === 'same' ? 'Same chat for this task' : 'New chat each run'}</dd><dt>Model</dt><dd>{modelLabel(models, task.model)}</dd><dt>Permissions</dt><dd>{PERMISSION_MODE_LABELS[task.permissionMode] ?? 'Read Only'}</dd><dt>If missed</dt><dd>{describeMissedPolicy(task.missedPolicy)}</dd><dt>Runtime</dt><dd>{task.budget?.maxWallClockMs ? `${task.budget.maxWallClockMs / 60000} minutes` : 'No time limit'}</dd></dl>
          <h3>Instructions</h3><p className="tasks-instructions">{task.prompt}</p>
        </>}
        {error && <p role="alert" className="tasks-form-error">{error}</p>}
      </div></div>
      <footer className="tasks-editor-footer"><button type="button" className="ui-secondary-button material-control sk-button tasks-button" disabled={busy} onClick={onClose}>{mode === 'snooze' ? 'Cancel' : 'Close'}</button>{mode === 'snooze' && <button type="submit" className="material-primary sk-button sk-primary tasks-button" disabled={busy}>{busy ? 'Saving…' : 'Snooze'}</button>}</footer>
    </form>
  </dialog>;
}

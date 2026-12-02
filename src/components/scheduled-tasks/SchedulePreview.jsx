import React, { useEffect, useState } from 'react';
import { describeSchedule, formatDateTime } from '../../lib/scheduledTasks.mjs';

export default function SchedulePreview({ schedule, timezone, enabled = true, nextRunAt = null }) {
  const [preview, setPreview] = useState({ occurrences: [], error: '', loading: true });
  const key = JSON.stringify(schedule);
  useEffect(() => {
    let live = true;
    setPreview({ occurrences: [], error: '', loading: true });
    const timer = setTimeout(async () => {
      if (!schedule || !window.api?.scheduledTasks?.preview) { if (live) setPreview({ occurrences: [], error: '', loading: false }); return; }
      try {
        const value = await window.api.scheduledTasks.preview({ schedule: JSON.parse(key), timezone });
        if (live) setPreview({ occurrences: value.occurrences, error: '', loading: false });
      } catch (error) { if (live) setPreview({ occurrences: [], error: error.message, loading: false }); }
    }, 180);
    return () => { live = false; clearTimeout(timer); };
  }, [key, timezone]);
  if (!schedule) return null;
  return <div className="tasks-schedule-preview sk-surface-inset" aria-live="polite">
    {schedule.type === 'file_change' && <p className="tasks-muted">Runs after a stable local change. The first scan saves a baseline.</p>}
    {schedule.intervalMode === 'after_completion' && <p className="tasks-muted">Future dates are estimates; each delay begins when the previous run finishes.</p>}
    <p>{describeSchedule({ schedule, timezone })}{!['after_task','file_change'].includes(schedule.type) && ` · ${timezone}`}</p>
    {!['after_task','file_change'].includes(schedule.type) && <>
      <p className="tasks-muted">{enabled ? 'Next scheduled times' : 'Schedule preview · task is paused'}</p>
      {nextRunAt != null && <p className="tasks-muted">Next saved run: {formatDateTime(nextRunAt, { timezone })}</p>}
      {preview.loading ? <p className="tasks-muted">Calculating…</p> : preview.error ? <p className="tasks-field-error">{preview.error}</p> : preview.occurrences.length ?
        <ol>{preview.occurrences.map(at => <li key={at}>{formatDateTime(at, { timezone })}</li>)}</ol> : <p className="tasks-muted">No future occurrences.</p>}
    </>}
  </div>;
}

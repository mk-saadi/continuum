import React, { useState, useEffect, useRef } from 'react';
import {
  LuCalendar,
  LuChevronLeft,
  LuChevronRight,
  LuPlus,
  LuCloud,
  LuX,
  LuRepeat,
  LuBot,
  LuClock,
} from 'react-icons/lu';
import { CheckboxField, SelectField } from './FormControls.jsx';
import './calendar.css';
const views = ['Day', '3 Days', 'Week', 'Month', 'Tasks'];
const pad = (n) => String(n).padStart(2, '0');
const date = (v) => new Date(/^\d{4}-\d\d-\d\d$/.test(v) ? v + 'T00:00' : v);
const key = (v) => {
  const d = date(v);
  return [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join('-');
};
const time = (v) =>
  date(v).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const input = (v) =>
  v
    ? key(v) + 'T' + pad(date(v).getHours()) + ':' + pad(date(v).getMinutes())
    : '';
const add = (v, n) => {
  const d = date(v);
  d.setDate(d.getDate() + n);
  return d;
};
const days = (v, n) => Array.from({ length: n }, (_, i) => add(v, i));
const label = (v, opts) => date(v).toLocaleDateString(undefined, opts);
const short = (v) => label(v, { month: 'short', day: 'numeric' });
const identity = (e) => [e.source, e.id, e.start].join(':');
const onDay = (e, d) =>
  e.start &&
  key(e.start) <= key(d) &&
  (key(e.start) === key(d) || (e.end && date(e.end) > date(key(d))));
function bounds(day, view) {
  const first = date(key(day));
  first.setDate(1);
  const start =
    view === 'Month'
      ? add(first, -first.getDay())
      : view === 'Week'
        ? add(day, -date(day).getDay())
        : view === 'Day'
          ? add(day, -6)
          : view === 'Tasks'
            ? add(day, -90)
            : day;
  return days(start, { Month: 42, Week: 7, Day: 14, Tasks: 181 }[view] || 3);
}
function Editor({ item, connected, onClose, save, busy, error }) {
  const [x, set] = useState(() => ({
    ...item,
    start: input(item.seriesStart || item.start),
    end: input(item.seriesEnd || item.end),
  }));
  const change = (p) => set({ ...x, ...p });
  const google = !!x.source;
  const field = (k, type = 'text') => ({
    type,
    value: x[k] || '',
    onChange: (e) => change({ [k]: e.target.value }),
  });
  const ref = useRef(null);
  useEffect(() => {
    ref.current.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className="cal-ui sk-surface-floating material-dialog sk-window sk-dialog cal-editor"
      onCancel={onClose}
    >
      <form
        className="cal-editor-form"
        onSubmit={(e) => {
          e.preventDefault();
          const format = (v) =>
            !v ? null : x.allDay ? key(v) : date(v).toISOString();
          save(
            { ...x, start: format(x.start), end: format(x.end) },
            x.id ? 'update' : 'create',
          );
        }}
      >
        <div className="cal-editor-heading material-header sk-window-header sk-texture-grain flex justify-between items-center">
          <strong className="flex items-center gap-3">
            <span className="ui-page-heading-icon">
              <LuCalendar size={18} aria-hidden="true" />
            </span>
            <span>
              {x.id ? 'Edit' : 'New'} {x.task ? 'task' : 'event'}{' '}
              {google ? ' · Google' : ''}
            </span>
          </strong>
          <button
            type="button"
            aria-label="Close"
            className="ui-secondary-button material-control sk-button"
            onClick={onClose}
          >
            <LuX />
          </button>
        </div>
        <input
          className="text-field-frame material-well sk-well cal-field"
          {...field('title')}
          autoFocus
          required
          placeholder="Title"
          maxLength={500}
        />
        {!x.id && (
          <SelectField
            aria-label="Calendar"
            value={google ? 'Google' : x.task ? 'task' : 'local'}
            onChange={(e) =>
              change({
                task: e.target.value === 'task',
                source: e.target.value === 'Google' ? 'Google' : null,
                repeat: '',
                reminder: null,
              })
            }
          >
            <option value="local">Local event</option>
            <option value="task">Local task</option>
            {connected && <option value="Google">Google</option>}
          </SelectField>
        )}
        <CheckboxField
          compact
          label="All day"
          checked={!!x.allDay}
          onChange={(e) =>
            change({
              allDay: e.target.checked,
              end:
                e.target.checked && x.start
                  ? input(add(key(x.start), 1))
                  : x.end,
            })
          }
        />
        <div className="flex gap-2 flex-wrap">
          {(x.task ? ['start'] : ['start', 'end']).map((k) => (
            <label key={k} className="flex-1">
              {x.task
                ? 'Due (optional)'
                : k === 'start'
                  ? 'Start'
                  : x.allDay
                    ? 'End (exclusive)'
                    : 'End'}
              <input
                className="text-field-frame material-well sk-well cal-field"
                required={!x.task}
                type={x.allDay ? 'date' : 'datetime-local'}
                value={x[k]?.slice(0, x.allDay ? 10 : 16) || ''}
                onChange={(e) => change({ [k]: e.target.value })}
              />
            </label>
          ))}
        </div>
        {!google && (
          <>
            <div className="flex gap-2">
              <SelectField label="Repeat" className="flex-1" {...field('repeat')}>
                {Object.entries({
                  '': 'Never',
                  daily: 'Daily',
                  weekdays: 'Weekdays',
                  weekly: 'Weekly',
                  monthly: 'Monthly',
                  every_n_days: 'Every N days',
                }).map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </SelectField>
              <SelectField
                label="Remind me"
                className="flex-1"
                value={x.reminder ?? ''}
                onChange={(e) =>
                  change({
                    reminder:
                      e.target.value === '' ? null : Number(e.target.value),
                  })
                }
              >
                <option value="">Off</option>
                {[0, 5, 10, 15, 30, 60, 1440].map((m) => (
                  <option key={m} value={m}>
                    {m ? m + ' min before' : 'At start'}
                  </option>
                ))}
              </SelectField>
            </div>
            {x.repeat === 'every_n_days' && (
              <label>
                Days
                <input
                  className="text-field-frame material-well sk-well cal-field"
                  type="number"
                  min="1"
                  max="3650"
                  value={x.intervalDays || 2}
                  onChange={(e) =>
                    change({ intervalDays: Number(e.target.value) })
                  }
                />
              </label>
            )}
            {item.repeat && (
              <p>Editing or deleting affects the entire series.</p>
            )}
            <input
              className="text-field-frame material-well sk-well cal-field"
              {...field('tag')}
              placeholder="Tag"
            />
          </>
        )}
        <textarea
          className="text-field-frame material-well sk-well cal-field"
          {...field('notes')}
          placeholder="Notes"
          rows={3}
        />
        {error && <p role="alert">{error}</p>}
        <div className="cal-editor-actions flex gap-2 justify-end">
          {x.id && (
            <button
              disabled={busy}
              type="button"
              className="ui-secondary-button material-control sk-button"
              onClick={() => {
                if (
                  window.confirm(
                    'Delete ' +
                      (item.repeat ? 'the entire series' : x.title) +
                      '?',
                  )
                )
                  save(x, 'delete');
              }}
            >
              Delete
            </button>
          )}
          <button
            disabled={busy}
            className="material-primary sk-button sk-primary"
          >
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
export default function CalendarPage() {
  const [day, setDay] = useState(key(new Date())),
    [view, setView] = useState(
      () =>
        views.find((v) => v === localStorage.getItem('calendar.view')) ||
        'Month',
    );
  const [local, setLocal] = useState([]),
    [remote, setRemote] = useState([]),
    [connected, setConnected] = useState(false);
  const [edit, setEdit] = useState(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [rev, setRev] = useState(''),
    [sync, setSync] = useState(0),
    [status, setStatus] = useState('');
  const [text, setText] = useState(''),
    drag = useRef(null);
  const visible = bounds(day, view),
    from = key(visible[0]),
    until = key(add(visible.at(-1), 1)),
    today = key(new Date());
  const rows = [...local, ...remote].sort(
    (a, b) => date(a.start) - date(b.start),
  );
  const entries = (d) => rows.filter((e) => onDay(e, d));
  useEffect(() => {
    let alive = true;
    const check = () =>
      window.api
        .calendarRevision()
        .then(([a, b, c, d]) => {
          if (alive) {
            setRev(a + ':' + b + ':' + d);
            setConnected(c);
          }
        })
        .catch((e) => setError(e.message));
    check();
    const timer = setInterval(check, 3000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);
  useEffect(() => {
    let alive = true;
    window.api
      .calendarLocal({ operation: 'list', from, until })
      .then((v) => {
        if (alive) setLocal(v);
      })
      .catch((e) => setError(e.message));
    return () => {
      alive = false;
    };
  }, [from, until, rev, sync]);
  const account = rev.split(':')[1],
    remoteVersion = rev.split(':')[2];
  useEffect(() => {
    let alive = true;
    setRemote([]);
    setStatus('');
    if (connected) {
      setStatus('Syncing…');
      window.api
        .calendarGoogle({ operation: 'sync', from, until })
        .then((v) => {
          if (alive) {
            setRemote(
              v.map((e) => ({ ...e, accountRevision: Number(account) })),
            );
            setStatus('Synced ' + time(new Date()));
          }
        })
        .catch((e) => {
          if (alive) setStatus(e.message);
        });
    }
    return () => {
      alive = false;
    };
  }, [from, until, connected, account, remoteVersion, sync]);
  function step(n) {
    const d = date(day);
    if (view === 'Month') {
      d.setDate(1);
      d.setMonth(d.getMonth() + n);
    } else
      d.setDate(
        d.getDate() + n * (view === 'Week' ? 7 : view === '3 Days' ? 3 : 1),
      );
    setDay(key(d));
  }
  useEffect(() => {
    localStorage.setItem('calendar.view', view);
    function hot(e) {
      if (
        edit ||
        document.querySelector('.settings-modal-header') ||
        e.ctrlKey ||
        e.altKey ||
        e.metaKey ||
        e.target.matches('input,textarea,select,[contenteditable]') ||
        document.querySelector('[role="dialog"]')
      )
        return;
      if (views[Number(e.key) - 1]) setView(views[Number(e.key) - 1]);
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
        step(e.key === 'ArrowLeft' ? -1 : 1);
      if (e.key === 't') setDay(today);
    }
    window.addEventListener('keydown', hot);
    return () => window.removeEventListener('keydown', hot);
  }, [day, view, edit]);
  function open(item) {
    setError('');
    setEdit(item);
  }
  function create(d = day, h = 9, title = '') {
    const start = date(key(d));
    start.setHours(h, 0);
    open({
      title,
      start,
      end: new Date(+start + 3600000),
      task: view === 'Tasks',
      accountRevision: Number(account),
    });
  }
  async function save(item, operation) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const data = { ...item, operation };
      if (item.task) data.end = null;
      if (item.source)
        await window.api.calendarGoogle({
          ...data,
          accountRevision: item.accountRevision ?? Number(account),
        });
      else await window.api.calendarLocal(data);
      setEdit(null);
      setSync((n) => n + 1);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  function row(e, compact = false) {
    return (
      <div
        className={
          'cal-entry ' + (compact ? 'compact ' : '') + (e.done ? 'done' : '')
        }
        key={identity(e)}
        draggable={!!e.start && !e.repeat && !e.allDay && !e.recurring}
        onDragStart={(ev) => {
          drag.current = e;
          ev.dataTransfer.setData('text/plain', e.title);
        }}
        onDragEnd={() => (drag.current = null)}
      >
        {e.task && (
          <CheckboxField
            compact
            aria-label={'Complete ' + e.title}
            checked={!!e.done}
            onChange={() => save({ ...e, done: !e.done }, 'complete')}
          />
        )}
        <button className="cal-event sk-hover-surface" onClick={() => open(e)}>
          <span className="cal-title truncate">{e.title}</span>
          {e.agent && <LuBot />}
          {e.repeat && <LuRepeat />}
          {e.source && <small className="cal-source">Google</small>}
          {!compact && (
            <small className="cal-time">
              {e.start
                ? short(e.start) +
                  (e.allDay
                    ? ' · All day'
                    : ' · ' +
                      time(e.start) +
                      (e.end ? ' – ' + time(e.end) : ''))
                : 'Undated'}{' '}
              {e.tag}
            </small>
          )}
        </button>
        {columns && e.end && !e.allDay && !e.repeat && !e.recurring && (
          <span
            className="cal-resize"
            draggable
            aria-label="Drag to set end time"
            onDragStart={(ev) => {
              ev.stopPropagation();
              drag.current = { ...e, resizing: true };
              ev.dataTransfer.setData('text/plain', e.title);
            }}
          >
            ↕
          </span>
        )}
        {!compact &&
          e.task &&
          !e.done &&
          e.start &&
          !e.repeat &&
          key(e.start) < today && (
            <button
              className="carry sk-hover-surface"
              onClick={() =>
                save(
                  { ...e, start: today + input(e.start).slice(10) },
                  'update',
                )
              }
            >
              Move to today
            </button>
          )}
      </div>
    );
  }
  function drop(ev, d, h) {
    ev.preventDefault();
    const e = drag.current;
    if (!e) return;
    const start = date(e.start),
      length = date(e.end) - start;
    const target = date(key(d));
    target.setHours(
      h ?? start.getHours(),
      h == null
        ? start.getMinutes()
        : Math.floor(
            ((ev.clientY - ev.currentTarget.getBoundingClientRect().top) /
              ev.currentTarget.offsetHeight) *
              4,
          ) * 15,
    );
    if (e.resizing) {
      if (target > start) save({ ...e, end: target.toISOString() }, 'update');
      return;
    }
    save(
      {
        ...e,
        start: target.toISOString(),
        end: e.end ? new Date(+target + length).toISOString() : null,
      },
      'update',
    );
  }
  const overdue = rows.filter(
    (e) => e.task && !e.done && e.start && key(e.start) < today,
  );
  function group(title, items) {
    return items.length ? (
      <section key={title}>
        <h3>
          {title} · {items.length}
        </h3>
        {items.map((e) => row(e))}
      </section>
    ) : null;
  }
  function choose(d) {
    setDay(key(d));
    setView('Day');
  }
  const columns = view === '3 Days' || view === 'Week';
  return (
    <main aria-label="Calendar" className="cal-ui cal-page">
      <header>
        <div className="ui-page-heading-icon" aria-hidden="true">
          <LuCalendar size={18} />
        </div>
        <div className="mr-auto">
          <h1>Calendar</h1>
          <p>{label(day, { month: 'long', year: 'numeric' })}</p>
        </div>
        <div id="calendar-views" className="ui-tab-strip">
          {views.map((v) => (
            <button
              key={v}
              aria-pressed={v === view}
              onClick={() => setView(v)}
            >
              {v}
            </button>
          ))}
        </div>
        <div className="cal-actions">
          <button
            aria-label="Previous"
            className="ui-secondary-button material-control sk-button"
            onClick={() => step(-1)}
          >
            <LuChevronLeft />
          </button>
          <button
            className="ui-secondary-button material-control sk-button"
            onClick={() => setDay(today)}
          >
            Today
          </button>
          <button
            aria-label="Next"
            className="ui-secondary-button material-control sk-button"
            onClick={() => step(1)}
          >
            <LuChevronRight />
          </button>
          <button
            className="material-primary sk-button sk-primary"
            onClick={() => create()}
          >
            <LuPlus />
            Add
          </button>
        </div>
      </header>
      <form
        className="cal-quick"
        onSubmit={(ev) => {
          ev.preventDefault();
          const m = text.match(
            /\b(today|tomorrow|sunday|monday|tuesday|wednesday|thursday|friday|saturday)?\s*(\d{1,2})(am|pm)$/i,
          );
          let d = day,
            h = 9;
          if (m) {
            const when = m[1]?.toLowerCase();
            if (when)
              d = add(
                today,
                when === 'today'
                  ? 0
                  : when === 'tomorrow'
                    ? 1
                    : ('sunday monday tuesday wednesday thursday friday saturday'
                        .split(' ')
                        .indexOf(when) -
                        date(today).getDay() +
                        7) %
                      7,
              );
            h = (Number(m[2]) % 12) + (m[3].toLowerCase() === 'pm' ? 12 : 0);
          }
          create(d, h, m ? text.slice(0, m.index).trim() : text);
          setText('');
        }}
      >
        <input
          className="text-field-frame material-well sk-well cal-field"
          aria-label="Quick add"
          placeholder="Quick add · Lunch with Sam Friday 1pm"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        {connected ? (
          <>
            {status !== 'Syncing…' && <span>{status}</span>}
            <button
              type="button"
              className="ui-secondary-button material-control sk-button"
              onClick={() => setSync((n) => n + 1)}
            >
              <LuCloud />
              {status === 'Syncing…' ? status : 'Sync'}
            </button>
          </>
        ) : (
          <span>Local calendar</span>
        )}
      </form>
      {error && !edit && <p role="alert">{error}</p>}
      <div className="cal-body material-panel sk-surface-panel" key={view}>
        {view === 'Month' && (
          <div className="cal-month">
            {visible.slice(0, 7).map((d) => (
              <small key={key(d)}>{label(d, { weekday: 'short' })}</small>
            ))}
            {visible.map((d) => (
              <div
                key={key(d)}
                data-muted={d.getMonth() !== date(day).getMonth()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => drop(e, d)}
                onDoubleClick={(e) => {
                  if (e.target === e.currentTarget) create(d);
                }}
              >
                <button
                  className="cal-num sk-hover-surface"
                  aria-current={key(d) === today ? 'date' : undefined}
                  onClick={() => choose(d)}
                >
                  {d.getDate()}
                </button>
                {entries(d)
                  .slice(0, 3)
                  .map((e) => row(e, true))}
                {entries(d).length > 3 && (
                  <button className="sk-hover-surface" onClick={() => choose(d)}>
                    +{entries(d).length - 3} more
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
        {view === 'Day' && (
          <>
            <div className="cal-strip">
              {visible.map((d) => (
                <button
                  key={key(d)}
                  className="sk-hover-surface ui-radius-control"
                  data-selected={key(d) === day}
                  aria-pressed={key(d) === day}
                  onClick={() => setDay(key(d))}
                >
                  <small>{label(d, { weekday: 'short' })}</small>
                  {d.getDate()}
                  <i style={{ opacity: entries(d).length ? 1 : 0 }} />
                </button>
              ))}
            </div>
            <h2>
              {day === today ? 'Today' : short(day)} · {entries(day).length}{' '}
              {entries(day).length === 1 ? 'item' : 'items'}
            </h2>
            {day === today && group('Overdue', overdue)}
            {entries(day).map((e) => row(e))}
            {!entries(day).length && (
              <p>Nothing scheduled. Use Add to plan your day.</p>
            )}
          </>
        )}
        {view === 'Tasks' && (
          <>
            {group(
              'Undated',
              rows.filter((e) => e.task && !e.start && !e.done),
            )}
            {group('Overdue', overdue)}
            {group(
              'Today and upcoming',
              rows.filter(
                (e) => e.task && !e.done && e.start && key(e.start) >= today,
              ),
            )}
            {group(
              'Completed',
              rows.filter((e) => e.task && e.done),
            )}
            {!rows.some((e) => e.task) && (
              <p>No tasks yet. Add a task with or without a due date.</p>
            )}
          </>
        )}
        {columns && (
          <div
            className="cal-grid"
            style={{
              gridTemplateColumns:
                '55px repeat(' + visible.length + ',minmax(115px,1fr))',
            }}
          >
            <span />
            {visible.map((d) => (
              <button className="sk-hover-surface" key={key(d)} onClick={() => choose(d)}>
                {label(d, { weekday: 'short', day: 'numeric' })}
              </button>
            ))}
            <small>All day</small>
            {visible.map((d) => (
              <div key={key(d)}>
                {entries(d)
                  .filter((e) => e.allDay)
                  .map((e) => row(e, true))}
              </div>
            ))}
            {Array.from({ length: 24 }, (_, h) => (
              <React.Fragment key={h}>
                <small>{pad(h)}:00</small>
                {visible.map((d) => (
                  <div
                    key={key(d)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => drop(e, d, h)}
                    onDoubleClick={(e) => {
                      if (e.currentTarget === e.target) create(d, h);
                    }}
                  >
                    {entries(d)
                      .filter(
                        (e) =>
                          !e.allDay &&
                          (key(e.start) === key(d)
                            ? date(e.start).getHours()
                            : 0) === h,
                      )
                      .map((e) => row(e, true))}
                  </div>
                ))}
              </React.Fragment>
            ))}
          </div>
        )}
      </div>
      {edit && (
        <Editor
          item={edit}
          busy={busy}
          error={error}
          connected={connected}
          onClose={() => setEdit(null)}
          save={save}
        />
      )}
    </main>
  );
}
export function CalendarReminders({ open }) {
  const [due, setDue] = useState([]);
  useEffect(() => {
    if (!window.api?.calendarLocal) return;
    let alive = true;
    const seen = new Set();
    async function check() {
      const now = Date.now();
      try {
        const events = await window.api.calendarLocal({
          operation: 'list',
          from: new Date(now - 60000).toISOString(),
          until: add(now, 8).toISOString(),
        });
        const fresh = events.filter(
          (e) =>
            e.start &&
            !e.done &&
            e.reminder != null &&
            +date(e.start) - 60000 * e.reminder <= now &&
            +date(e.start) >= now - 60000 &&
            !seen.has(identity(e)),
        );
        if (alive && fresh.length) {
          fresh.forEach((e) => seen.add(identity(e)));
          setDue((prev) => [...prev, ...fresh]);
        }
      } catch (e) {
        console.warn('Calendar reminders unavailable', e.message);
      }
    }
    check();
    const id = setInterval(check, 30000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);
  return due.length ? (
    <aside className="cal-ui cal-toast cal-card material-popover sk-toast">
      <LuClock />
      <button
        onClick={() => {
          open();
          setDue(due.slice(1));
        }}
      >
        {due[0].title} · {time(due[0].start)}
      </button>
      <button aria-label="Dismiss" onClick={() => setDue(due.slice(1))}>
        <LuX />
      </button>
    </aside>
  ) : null;
}

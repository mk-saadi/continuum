'use strict';
const { randomUUID } = require('node:crypto');
const { computeNextOccurrence } = require('../lib/scheduleCalc.cjs');
const day = 86400000;
let revision = 0;
function db() {
  const { db } = require('./db');
  return db;
}
function instant(value) {
  const d = new Date(
    /^\d{4}-\d\d-\d\d$/.test(value) ? value + 'T00:00' : value,
  );
  if (!Number.isFinite(+d)) throw Error('Use a valid date and time.');
  return d;
}
function schedule(e) {
  const d = instant(e.start);
  return {
    type: e.repeat,
    startAt: +d,
    atTime: d.toTimeString().slice(0, 5),
    weekdays: e.repeat === 'weekdays' ? [1, 2, 3, 4, 5] : [d.getDay()],
    monthDay: d.getDate(),
    intervalDays: e.intervalDays || 2,
  };
}
function list(a) {
  const now = Date.now(),
    from = a.from ? +instant(a.from) : now - 31 * day,
    until = a.until ? +instant(a.until) : now + 93 * day;
  if (until <= from || until - from > 740 * day)
    throw Error('Choose a range up to two years.');
  const out = [];
  for (const row of db().prepare('SELECT data FROM calendar_entries').all()) {
    const e = JSON.parse(row.data);
    if (
      (a.query &&
        ![e.title, e.notes, e.tag]
          .join(' ')
          .toLowerCase()
          .includes(a.query.toLowerCase())) ||
      (a.id && e.id !== a.id)
    )
      continue;
    const { completed, ...base } = e;
    if (!e.repeat) {
      if (
        !e.start ||
        (+instant(e.start) < until &&
          (+instant(e.end || e.start) >= from || (e.task && !e.done)))
      )
        out.push(base);
      continue;
    }
    const duration = +instant(e.end || e.start) - +instant(e.start);
    const rule = schedule(e);
    let at = from - duration - 1;
    while (
      (at = computeNextOccurrence(rule, e.zone, at)) != null &&
      at < until
    ) {
      const start = new Date(at).toISOString();
      out.push({
        ...base,
        seriesStart: e.start,
        seriesEnd: e.end,
        start,
        end: e.end ? new Date(at + duration).toISOString() : null,
        done: completed.includes(start),
      });
      if (out.length > 10000)
        throw Error('Too many occurrences. Narrow the range.');
    }
  }
  return out
    .filter(
      (e) =>
        a.operation !== 'overdue' ||
        (e.task && !e.done && e.start && +instant(e.start) < now),
    )
    .sort((a, b) => Date.parse(a.start || 0) - Date.parse(b.start || 0));
}
function execute(a, agent = false) {
  const { operation } = a;
  if (['list', 'overdue', 'search'].includes(operation)) return list(a);
  const store = db(),
    create = operation === 'create';
  const id = create ? randomUUID() : a.id;
  const row =
    !create &&
    store.prepare('SELECT data FROM calendar_entries WHERE id=?').get(id);
  if (!create && !row) throw Error('Calendar item no longer exists.');
  const old = row
    ? JSON.parse(row.data)
    : {
        id,
        completed: [],
        zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      };
  if (operation === 'delete') {
    store.prepare('DELETE FROM calendar_entries WHERE id=?').run(id);
    revision++;
    return { deleted: true, id };
  }
  const e = { ...old, agent };
  if (operation === 'complete' && e.task) {
    if (e.repeat) {
      const key = instant(a.start).toISOString();
      e.completed = e.completed.filter((k) => k !== key);
      if (a.done !== false) e.completed.push(key);
    } else e.done = a.done !== false;
  } else if (create || operation === 'update') {
    for (const k of [
      'title',
      'tag',
      'notes',
      'task',
      'allDay',
      'repeat',
      'reminder',
      'intervalDays',
      'start',
      'end',
    ])
      if (a[k] !== undefined) e[k] = a[k];
    if (typeof e.title !== 'string' || !e.title.trim() || e.title.length > 500)
      throw Error('Give this item a title (up to 500 characters).');
    for (const field of ['tag', 'notes'])
      if (e[field] != null && typeof e[field] !== 'string')
        throw Error('Invalid calendar text.');
    if (!e.start && (!e.task || e.repeat))
      throw Error('A start time is required.');
    if (e.start) e.start = instant(e.start).toISOString();
    if (e.end && e.start) {
      e.end = instant(e.end).toISOString();
      if (e.end <= e.start) throw Error('End must follow start.');
    } else e.end = null;
    if (
      e.reminder != null &&
      (!Number.isInteger(e.reminder) || e.reminder < 0 || e.reminder > 10080)
    )
      throw Error('Invalid reminder.');
    if (e.repeat) {
      if (
        !['daily', 'weekdays', 'weekly', 'monthly', 'every_n_days'].includes(
          e.repeat,
        )
      )
        throw Error('Invalid repeat rule.');
      computeNextOccurrence(schedule(e), e.zone, +instant(e.start) - 1);
    }
    if (e.start !== old.start || e.repeat !== old.repeat) e.completed = [];
  } else throw Error('Invalid calendar action.');
  store
    .prepare(
      'INSERT INTO calendar_entries VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data',
    )
    .run(id, JSON.stringify(e));
  revision++;
  return e;
}
module.exports = { execute, revision: () => revision };

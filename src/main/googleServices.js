'use strict';
const auth = require('./googleAuth');
const mcp = require('./googleMcp');
function id(value) {
  if (typeof value !== 'string' || !/^[-\w@]+$/.test(value))
    throw Error('A valid Google ID is required.');
  return value;
}
function required(text) {
  if (typeof text !== 'string' || !text.trim())
    throw Error('Missing required text.');
  return text;
}
function emails(values) {
  if (values === undefined) return;
  if (!Array.isArray(values) || !values.length ||
      values.some(v => typeof v !== 'string' || !/^[^\s<>,;@]+@[^\s<>,;@]+$/.test(v)))
    throw Error('Provide attendee email addresses.');
  return values;
}
function event(e) {
  return {
    id: e.id,
    title: e.summary || 'Busy',
    start: e.start?.dateTime || e.start?.date,
    end: e.end?.dateTime || e.end?.date,
    allDay: !!e.start?.date,
    notes: e.description || '',
    etag: e.updated,
    source: 'Google',
    recurring: !!(e.recurringEventId || e.recurrence?.length),
    location: e.location, status: e.status, link: e.htmlLink,
    meetUrl: e.conferenceUrl || e.googleMeetUrl,
  };
}
async function calendar(a) {
  const { operation, id: key, title, start, end, notes, etag } = a;
  if (a.accountRevision != null && a.accountRevision !== auth.revision())
    throw Error('Google settings changed. Reopen the event.');
  if (operation === 'status')
    return { connected: auth.enabled('calendar'), lastSync };
  const revision = auth.revision();
  const call = (name, args) => mcp.call('calendar', name, args, revision);
  const calendarId = a.calendarId;
  const page = { pageToken: a.pageToken, pageSize: a.limit };
  if (operation === 'list_calendars') {
    if (auth.status().calendarReconnect)
      throw Error('Reconnect in Google Services to grant calendar.calendarlist.readonly.');
    return call('list_calendars', page);
  }
  if (operation === 'get') return call('get_event', { eventId: id(key), calendarId });
  if (operation === 'search') {
    if (calendarId && calendarId !== 'primary')
      throw Error('Google searches only the primary calendar. Use list for other calendars.');
    return call('search_events', { ...page, query: required(a.query) });
  }
  // Send UTC wall time with an explicit zone. All-day dates stay local.
  const utc = value => new Date(value).toISOString().slice(0, -1);
  const wall = value => {
    if (!a.timeZone) return utc(value);
    if (typeof value === 'number') value = new Date(value).toISOString();
    if (!/(Z|[+-]\d\d:\d\d)$/i.test(value)) return value;
    const parts = new Intl.DateTimeFormat('sv-SE', {
      timeZone: a.timeZone, dateStyle: 'short', timeStyle: 'medium',
    });
    return parts.format(new Date(value)).replace(' ', 'T');
  };
  if (operation === 'suggest_time') {
    return call('suggest_time', {
      attendeeEmails: emails(a.attendees || []),
      startTime: wall(required(a.from)), endTime: wall(required(a.until)),
      timeZone: a.timeZone || 'UTC', durationMinutes: a.durationMinutes, pageSize: a.limit,
    });
  }
  if (['sync', 'list'].includes(operation)) {
    const now = Date.now();
    const query = {
      calendarId, orderBy: 'startTime', timeZone: a.timeZone || 'UTC',
      startTime: wall(a.from || now - 30 * 86400000),
      endTime: wall(a.until || now + 90 * 86400000),
      pageSize: 250,
    };
    const items = [];
    const pages = new Set();
    do {
      const data = await call('list_events', query);
      items.push(...(data.events || []).map(event));
      query.pageToken = data.nextPageToken;
      if (query.pageToken && (pages.has(query.pageToken) || pages.size >= 5000 || items.length >= 5000))
        throw Error('Choose a smaller range for Google Calendar.');
      pages.add(query.pageToken);
    } while (query.pageToken);
    lastSync = Date.now();
    return items;
  }
  if (!['create', 'update', 'delete', 'respond'].includes(operation))
    throw Error('Invalid event operation.');
  const eventId = operation === 'create' ? undefined : id(key);
  // MCP exposes updated, but no If-Match precondition.
  if (eventId && etag) {
    const current = await call('get_event', { eventId, calendarId });
    if (current.updated !== etag)
      throw Error('This event changed in Google. Sync before editing again.');
  }
  if (operation === 'delete') {
    await call('delete_event', { eventId, calendarId, notificationLevel: a.notificationLevel });
    calendarRevision++;
    return { deleted: true };
  }
  if (operation === 'respond') {
    if (!['accepted', 'declined', 'tentative'].includes(a.responseStatus))
      throw Error('Choose accepted, declined or tentative.');
    const result = await call('respond_to_event', {
      eventId, calendarId, responseStatus: a.responseStatus,
      responseComment: notes, notificationLevel: a.notificationLevel,
    });
    calendarRevision++;
    return result;
  }
  if (a.recurrence && operation !== 'create') throw Error('Recurrence is supported on creation only.');
  if (a.removeAttendees && operation !== 'update') throw Error('Only updates can remove attendees.');
  if (a.useDefaultReminders && a.reminders) throw Error('Choose default or custom reminders.');
  if (operation === 'create') {
    required(title);
    required(start);
    required(end);
  }
  if (start && end && (start.length === 10) !== (end.length === 10))
    throw Error('Use matching dates or timestamps for start and end.');
  if (start && end && new Date(end) <= new Date(start))
    throw Error('End must follow start.');
  const allDay = start || end ? /^\d{4}-\d\d-\d\d$/.test(start || end) : undefined;
  const time = value => value == null ? undefined : allDay ? value + 'T00:00:00' : wall(value);
  const guests = emails(a.attendees)?.map(email => ({ email }));
  const result = await call(operation + '_event', {
    eventId, summary: title, description: notes, allDay,
    startTime: time(start), endTime: time(end),
    timeZone: a.timeZone || (allDay === false ? 'UTC' : undefined),
    calendarId, location: a.location, visibility: a.visibility,
    availability: a.availability && 'AVAILABILITY_' + a.availability.toUpperCase(),
    notificationLevel: a.notificationLevel, addGoogleMeetUrl: a.meet,
    overrideReminders: a.reminders, useDefaultReminders: a.useDefaultReminders,
    ...(operation === 'create'
      ? { attendees: guests, recurrenceData: a.recurrence }
      : { addedAttendees: guests, removedAttendeeEmails: emails(a.removeAttendees) }),
  });
  calendarRevision++;
  return event(result);
}
let lastSync, calendarRevision = 0;

function message(m) {
  return { id: m.id, from: m.sender, subject: m.subject, date: m.date, labelIds: m.labelIds };
}
const labelChanges = {
  archive: ['removeLabelIds', 'INBOX'],
  mark_read: ['removeLabelIds', 'UNREAD'],
  mark_unread: ['addLabelIds', 'UNREAD'],
  star: ['addLabelIds', 'STARRED'],
  unstar: ['removeLabelIds', 'STARRED'],
  mark_important: ['addLabelIds', 'IMPORTANT'],
  mark_unimportant: ['removeLabelIds', 'IMPORTANT'],
  label: ['addLabelIds'],
  unlabel: ['removeLabelIds'],
};
async function mail(a) {
  const revision = auth.revision();
  const call = (name, args) => mcp.call('gmail', name, args, revision);
  if (a.operation === 'list_labels') {
    const data = await call('list_labels', {});
    return { labels: (data.labels || []).map(({ labelId, name }) => ({ labelId, name })) };
  }
  if (a.operation === 'delete') {
    const messageId = id(a.id);
    await call('trash_message', { messageId });
    return { id: messageId, trashed: true };
  }
  if (Object.hasOwn(labelChanges, a.operation)) {
    const [field, fixed] = labelChanges[a.operation];
    const labelId = fixed || required(a.labelId).trim();
    if (/^(SPAM|TRASH)$/i.test(labelId))
      throw Error('Spam is inaccessible via Gmail MCP. Use delete to move a message to Trash.');
    return call('update_message_labels', { messageId: id(a.id), [field]: [labelId] });
  }
  if (a.operation === 'send') {
    const to = required(a.to);
    if (!/^[^\s<>,;@]+@[^\s<>,;@]+$/.test(to))
      throw Error('Provide one recipient email address.');
    return call('send_message', {
      to: [to], subject: required(a.subject), body: required(a.body), includeSignature: false,
    });
  }
  if (a.operation === 'read') {
    const m = await call('get_message', { messageId: id(a.id), messageFormat: 'PLAIN_TEXT' });
    return { ...message(m), body: (m.plaintextBody || m.snippet || '').slice(0, 16000) };
  }
  if (!['unread', 'list'].includes(a.operation)) throw Error('Invalid Gmail operation.');
  const unread = a.operation === 'unread';
  const limit = Math.min(a.limit || 10, 20);
  const messages = [];
  let pageToken, estimatedThreadCount, omitted = false;
  const pages = new Set();
  do {
    const data = await call('search_threads', {
      query: unread ? 'is:unread' : a.query || '', pageSize: limit, pageToken,
    });
    estimatedThreadCount ??= data.resultCountEstimate;
    omitted ||= !!data.omittedContent;
    for (const thread of data.threads || []) {
      let entries = thread.messages || [];
      if (thread.messageCount > entries.length || !entries.length) {
        const full = await call('get_thread', { threadId: id(thread.id), messageFormat: 'MINIMAL' });
        entries = full.messages || [];
      }
      for (const m of entries) {
        if (!unread || m.labelIds?.includes('UNREAD')) messages.push(message(m));
      }
    }
    pageToken = data.nextPageToken;
    if (pages.has(pageToken)) break;
    pages.add(pageToken);
  } while (pageToken && messages.length < limit && pages.size < 10);
  messages.sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
  return {
    estimatedThreadCount, messages: messages.slice(0, limit),
    ...(omitted ? { warning: 'Google withheld some matching conversations.' } : {}),
    ...(a.query && !unread ? { matchScope: 'Messages from matching threads may include related replies.' } : {}),
  };
}

function file(f) {
  return { id: f.id, name: f.title, mimeType: f.mimeType, webViewLink: f.viewUrl, modifiedTime: f.modifiedTime };
}
async function drive(a) {
  const revision = auth.revision();
  const call = (name, args) => mcp.call('drive', name, args, revision);
  const { operation, title, parentId, commentId, role, etag } = a;
  const target = () => ({ fileId: id(a.id) });
  const page = { pageToken: a.pageToken, pageSize: a.limit };
  if (operation === 'shared_drives' || operation === 'shared_drive') {
    if (!auth.status().fullDrive)
      throw Error('Shared drive discovery requires Full Drive access. Enable it in Google Services and reconnect.');
    return operation === 'shared_drive'
      ? call('get_shared_drive_metadata', { sharedDriveId: id(a.id) })
      : call('list_shared_drives', { ...page, query: a.query });
  }
  switch (operation) {
    case 'recent':
      return call('list_recent_files', { ...page, excludeContentSnippets: true });
    case 'metadata':
      return call('get_file_metadata', { ...target(), includeRichMetadata: true, excludeContentSnippets: true });
    case 'permissions':
      return call('get_file_permissions', target());
    case 'revisions':
      return call('list_file_revisions', target());
    case 'read_file':
      return call('read_file_content', { ...target(), includeComments: a.includeComments });
    case 'create_folder':
      return file(await call('create_file', {
        title: required(title), parentId, contentMimeType: 'application/vnd.google-apps.folder',
      }));
    case 'copy':
      return file(await call('copy_file', { ...target(), title, parentId }));
    case 'update_file': {
      const { description, starred, readOnly } = a;
      if ([title, parentId, description, starred, readOnly].every(v => v === undefined))
        throw Error('Provide title, parentId, description, starred or readOnly.');
      return call('update_file', { ...target(), title, parentId, description, starred, readOnly, etag });
    }
    case 'trash':
      await call('trash_file', target());
      return { id: a.id, trashed: true };
    case 'request_access':
      if (!['reader', 'commenter', 'writer'].includes(role))
        throw Error('Request reader, commenter or writer access.');
      return call('request_access', { ...target(), role, emailMessage: a.body });
    case 'share':
      if (!['reader', 'commenter', 'writer', 'fileOrganizer', 'organizer'].includes(role))
        throw Error('Provide the role to grant.');
      return call('share_file', { ...target(), role, emailAddress: emails([a.email])[0] });
    case 'reply_comment':
      return call('add_comment_reply', {
        ...target(), commentId: id(commentId), replyContent: required(a.body),
      });
    case 'resolve_comment':
    case 'reopen_comment':
      await call('resolve_comment_thread', {
        ...target(), commentId: id(commentId),
        operation: operation === 'resolve_comment' ? 'RESOLVE' : 'REOPEN',
      });
      return { id: a.id, commentId, operation };
    case 'download': {
      const data = await call('download_file_content', {
        ...target(), exportMimeType: a.mimeType, revisionId: a.revisionId,
      });
      return require('./googleDriveFiles').saveDownload(data, revision);
    }
    case 'upload':
    case 'upload_revision': {
      const create = operation === 'upload';
      const fields = create
        ? { title: required(title), parentId, disableConversionToGoogleType: true }
        : { ...target(), etag };
      const content = await require('./googleDriveFiles').uploadContent(a, revision);
      const result = await call(create ? 'create_file' : 'upload_file_revision', { ...fields, ...content });
      return create ? file(result) : result;
    }
  }
  if (['list', 'search'].includes(a.operation)) {
    const text = String(a.query || '').replace(/['\\]/g, '\\$&');
    const data = await call('search_files', {
      query: 'trashed = false' + (text ? " and title contains '" + text + "'" : ''),
      pageToken: a.pageToken, excludeContentSnippets: true, pageSize: Math.min(a.limit || 20, 50),
    });
    return { files: (data.files || []).map(file), ...(data.nextPageToken && { nextPageToken: data.nextPageToken }) };
  }
  if (a.operation === 'share_link')
    return file(await call('get_file_metadata', { fileId: id(a.id), excludeContentSnippets: true }));
  if (a.operation === 'create_doc') {
    const content = a.body == null || a.body === ''
      ? { contentMimeType: 'application/vnd.google-apps.document' }
      : { contentMimeType: 'text/plain', textContent: required(a.body) };
    return file(await call('create_file', { title: required(a.title), parentId, ...content }));
  }
  const docs = require('./googleDocs');
  if (operation === 'doc_help') return docs.help();
  return docs.document(a, id(a.id), revision);
}
module.exports = { calendar, mail, drive, revision: () => calendarRevision };

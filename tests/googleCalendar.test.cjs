'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(':memory:');
db.exec(
  'CREATE TABLE calendar_entries(id TEXT PRIMARY KEY, data TEXT NOT NULL);CREATE TABLE app_settings(key TEXT PRIMARY KEY,value_json TEXT)',
);
const inject = (path, exports) => {
  const filename = require.resolve(path);
  require.cache[filename] = { filename, loaded: true, exports };
};
inject('../src/main/db', { db, isInitialized: () => true });
const safeStorage = {
  isEncryptionAvailable: () => true,
  getSelectedStorageBackend: () => 'test',
  encryptString: (s) => Buffer.from(s),
  decryptString: (b) => b.toString(),
};
const dialog = { showMessageBox: async () => assert.fail('Unexpected confirmation') };
inject('electron', { safeStorage, dialog });
const auth = require('../src/main/googleAuth');
const google = require('../src/main/googleServices');
const tools = require('../src/main/tools/calendarTools');
const { execute } = require('../src/main/calendarStore');
test('local recurring tasks complete independently and support editing the series', () => {
  const item = execute(
    {
      operation: 'create',
      task: true,
      title: 'Review',
      start: '2026-06-02T10:00',
      repeat: 'weekly',
      reminder: 10,
    },
    true,
  );
  const list = () =>
    execute({ operation: 'list', from: '2026-06-01', until: '2026-06-20' });
  assert.equal(list().length, 3);
  assert.equal(list()[0].agent, true);
  execute({ operation: 'complete', id: item.id, start: list()[1].start });
  assert.deepEqual(
    list().map((e) => e.done),
    [false, true, false],
  );
  execute({ operation: 'update', id: item.id, title: 'New' });
  assert.equal(list()[1].title, 'New');
  execute({ operation: 'delete', id: item.id });
  assert.deepEqual(list(), []);
  assert.throws(() => execute({ operation: 'create', title: 'No time' }));
  assert.throws(() =>
    tools.authorize('calendar', { operation: 'create' }, 'read_only'),
  );
});
test('Google uses an explicit copy link, state, PKCE, protected storage, scope gates, refresh and disconnect', async (t) => {
  const config = {
    clientId: 'fake.apps.googleusercontent.com',
    secret: 'private-test-secret',
    enabled: ['calendar', 'gmail', 'drive'],
  };
  const localFetch = global.fetch;
  t.after(() => {
    global.fetch = localFetch;
    auth.disconnect();
  });
  safeStorage.getSelectedStorageBackend = () => 'basic_text';
  assert.throws(() => auth.configure(config), /keyring/);
  safeStorage.getSelectedStorageBackend = () => 'test';
  const saved = auth.configure(config);
  assert.equal(saved.secret, undefined);
  assert.equal(tools.visible('gmail'), false);
  const { link } = await auth.login();
  const params = new URL(link).searchParams;
  assert(!link.includes(config.secret));
  const scopes = params.get('scope').split(' ');
  for (const scope of ['calendar.events', 'calendar.calendarlist.readonly', 'drive.file'])
    assert.ok(scopes.includes('https://www.googleapis.com/auth/' + scope));
  assert.ok(!scopes.includes('https://www.googleapis.com/auth/drive'));
  assert.ok(params.get('scope').split(' ').includes('https://www.googleapis.com/auth/gmail.modify'));
  assert.equal(params.get('code_challenge_method'), 'S256');
  const callback = params.get('redirect_uri');
  assert.equal(new URL(callback).hostname, '127.0.0.1');
  assert.equal((await localFetch(callback + '?state=bad')).status, 400);
  let grants = 0;
  global.fetch = async (url, options) => {
    assert.equal(url, 'https://oauth2.googleapis.com/token');
    grants++;
    if (grants === 1) {
      const verifier = options.body.get('code_verifier');
      assert.equal(
        require('node:crypto')
          .createHash('sha256')
          .update(verifier)
          .digest('base64url'),
        params.get('code_challenge'),
      );
    } else assert.equal(options.body.get('refresh_token'), 'refresh');
    return Response.json({
      access_token: 'test',
      refresh_token: 'refresh',
      scope: params.get('scope'),
      expires_in: grants === 1 ? 1 : 3600,
    });
  };
  const response = await localFetch(
    callback + '?code=fake&state=' + params.get('state'),
  );
  assert.match(await response.text(), /connected/);
  assert.equal(auth.status().connected, true);
  assert.equal(auth.status().tokens, undefined);
  assert.equal(tools.visible('gmail'), true);
  assert.equal(auth.status().gmailReconnect, false);
  assert.equal(auth.status().calendarReconnect, false);
  const gmail = tools.definitions.find(d => d.function.name === 'gmail').function;
  assert.match(gmail.description, /cannot access spam/);
  for (const operation of gmail.parameters.properties.operation.enum) {
    if (['list', 'unread', 'read', 'list_labels'].includes(operation)) {
      assert.equal(tools.authorize('gmail', { operation }, 'read_only'), false);
    } else {
      assert.throws(() => tools.authorize('gmail', { operation }, 'read_only'), /Read Only/);
      assert.equal(tools.authorize('gmail', { operation }, 'full_access'), true);
    }
  }
  assert.equal(
    tools.authorize('gmail', { operation: 'send' }, 'full_access'),
    true,
  );
  assert.equal(
    tools.authorize('gmail', { operation: 'read' }, 'read_only'),
    false,
  );
  await Promise.all([auth.token('gmail'), auth.token('drive')]);
  assert.equal(grants, 2);
  const requests = [];
  global.fetch = async (url, options) => {
    requests.push({ url, ...options });
    assert.equal(options.headers.Authorization, 'Bearer test');
    const rpc = JSON.parse(options.body);
    if (rpc.params.name === 'send_message') return reply(rpc, { id: 'mail' });
    if (rpc.params.name === 'search_files') return reply(rpc, { files: [] });
    return reply(rpc, {
      events: [
        {
          id: 'e',
          summary: 'Test',
          start: { date: '2026-03-01' },
          end: { date: '2026-03-02' },
        },
      ],
    });
  };
  assert.equal((await google.calendar({ operation: 'sync' }))[0].title, 'Test');
  assert.equal(
    (
      await google.mail({
        operation: 'send',
        to: 'test@example.org',
        subject: 'Test',
        body: 'Test',
      })
    ).id,
    'mail',
  );
  assert.deepEqual(await google.drive({ operation: 'list' }), { files: [] });
  assert.equal(requests.length, 3);
  db.prepare("UPDATE app_settings SET value_json=json_remove(value_json, '$.gmailModify') WHERE key=?").run('google-services-v1');
  assert.equal(auth.status().gmailReconnect, true);
  await assert.rejects(google.mail({ operation: 'archive', id: 'm' }), /Reconnect/);
  assert.equal(requests.length, 3);
  global.fetch = async () =>
    Response.json({ error: 'invalid_grant' }, { status: 400 });
  await assert.rejects(auth.token('calendar', true));
  assert.equal(auth.status().connected, false);
  assert.match(auth.status().error, /revoked/);
  assert.equal(tools.visible('gmail'), false);
  const second = await auth.login();
  assert.notEqual(second.link, link);
  auth.cancel();
  assert.equal(auth.status().link, undefined);
  auth.disconnect();
  assert.equal(tools.visible('gmail'), false);
  await assert.rejects(auth.token('calendar'));
});

test('create_doc imports the title and text together and preserves Google errors', async (t) => {
  t.mock.method(auth, 'token', async (service) => {
    assert.equal(service, 'drive');
    return 'fake';
  });
  const doc = { operation: 'create_doc', title: 'Review', body: 'হ্যালো\nLine two' };
  const request = t.mock.method(global, 'fetch', async (url, options) => {
    assert.equal(url, 'https://drivemcp.googleapis.com/mcp/v1');
    const rpc = JSON.parse(options.body);
    assert.equal(rpc.params.name, 'create_file');
    assert.deepEqual(rpc.params.arguments, {
      title: doc.title, contentMimeType: 'text/plain', textContent: doc.body,
    });
    return reply(rpc, { id: 'created' });
  });
  assert.equal((await google.drive(doc)).id, 'created');
  assert.equal(request.mock.callCount(), 1);
  request.mock.mockImplementation(async () =>
    Response.json({ error: { message: 'Storage quota exceeded' } }, { status: 403 }),
  );
  await assert.rejects(google.drive(doc), /Storage quota exceeded/);
  assert.equal(request.mock.callCount(), 2);
});

function reply(rpc, structuredContent) {
  return Response.json({ jsonrpc: '2.0', id: rpc.id, result: { structuredContent } });
}
function fixture(t, respond) {
  const calls = [];
  t.mock.method(auth, 'token', async (service, force) => force ? 'new' : 'fake');
  t.mock.method(global, 'fetch', async (url, options) => {
    assert.match(url, /^https:\/\/(calendar|drive|gmail|docs)mcp\.googleapis\.com\/mcp\/v1$/);
    assert.equal(options.redirect, 'error');
    const rpc = JSON.parse(options.body);
    assert.equal(rpc.method, 'tools/call');
    assert.equal(options.headers['Mcp-Name'], rpc.params.name);
    calls.push(rpc.params);
    const result = await respond(rpc.params.name, rpc.params.arguments, rpc, options);
    return result instanceof Response ? result : reply(rpc, result);
  });
  return calls;
}

test('Calendar pages, preserves all-day boundaries and rejects stale edits', async t => {
  const event = { id: 'a', updated: 'rev', summary: 'Meet', start: { date: '2027-01-01' }, end: { date: '2027-01-02' } };
  const calls = fixture(t, (name, args) => {
    if (name === 'list_events') return args.pageToken ? { events: [event] } : { nextPageToken: 'next' };
    if (name === 'create_event') {
      assert.equal(args.startTime, '2027-01-01T00:00:00');
      assert.equal(args.endTime, '2027-01-02T00:00:00');
      assert.equal(args.allDay, true);
    }
    return event;
  });
  const [item] = await google.calendar({ operation: 'list' });
  assert.equal(item.etag, 'rev');
  assert.equal(item.allDay, true);
  await assert.rejects(google.calendar({ ...item, operation: 'delete', etag: 'old' }), /changed in Google/);
  assert.equal(calls.length, 3);
  const before = google.revision();
  await google.calendar({ ...item, operation: 'create' });
  await google.calendar({ ...item, operation: 'update' });
  await google.calendar({ ...item, operation: 'delete' });
  assert.equal(google.revision(), before + 3);
  assert.deepEqual(calls.slice(3).map(c => c.name), ['create_event','get_event','update_event','get_event','delete_event']);
});

test('Gmail expands truncated threads, filters read messages and reads text via SSE', async t => {
  fixture(t, (name, args, rpc) => {
    if (name === 'search_threads') {
      assert.equal(args.query, 'is:unread');
      return { threads: [{ id: 't', messageCount: 2, messages: [{ id: 'old' }] }] };
    }
    if (name === 'get_thread') return { messages: [{ id: 'old' }, { id: 'new', labelIds: ['UNREAD'] }] };
    assert.equal(args.messageId, 'new');
    const result = { content: [{ type: 'text', text: JSON.stringify({ id: 'new', plaintextBody: 'Hello' }) }] };
    return new Response('data: ' + JSON.stringify({ id: rpc.id, result }) + '\r\n\r\n', {
      headers: { 'Content-Type': 'text/event-stream' },
    });
  });
  const data = await google.mail({ operation: 'unread' });
  assert.deepEqual(data.messages.map(m => m.id), ['new']);
  assert.equal((await google.mail({ operation: 'read', id: 'new' })).body, 'Hello');
});

test('Drive links, empty Docs, reads, append and replacement keep revision controls', async t => {
  const calls = fixture(t, (name, args) => {
    if (name === 'read_doc') return { content: { title: 'Title', revisionId: 'r',
      body: { content: [{ endIndex: 5, paragraph: { elements: [{ textRun: { content: 'abc' } }] } }] } } };
    if (name === 'update_doc') {
      assert.equal(args.writeControl.requiredRevisionId, 'r');
      return { documentId: 'd' };
    }
    if (name === 'create_file') assert.equal(args.contentMimeType, 'application/vnd.google-apps.document');
    return { id: 'd', viewUrl: 'url', title: 'Title' };
  });
  const run = (operation, replace) => google.drive({ operation, id: 'd', body: 'new', replace });
  assert.equal((await run('share_link')).webViewLink, 'url');
  await google.drive({ operation: 'create_doc', title: 'Title' });
  assert.equal((await run('read')).text, 'abc');
  await run('update', false);
  assert.equal(calls.at(-1).arguments.requests[0].insertText.location.index, 4);
  await run('update', true);
  assert.equal(calls.at(-1).arguments.requests[0].deleteContentRange.range.endIndex, 4);
});

test('Google approval stays in native dialog, retries exact arguments and handles denial', async t => {
  let decision = 0;
  t.mock.method(dialog, 'showMessageBox', async opts => {
    assert.equal(opts.defaultId, 1);
    assert.equal(opts.detail, 'Send this?');
    return { response: decision };
  });
  const calls = fixture(t, (name, args, rpc, opts) => {
    if (calls.length === 1) return new Response('', { status: 401 });
    if (calls.length === 2) assert.equal(opts.headers.Authorization, 'Bearer new');
    const result = {
      resultType: 'input_required', requestState: 'opaque',
      inputRequests: { approval_choice: { method: 'elicitation/create', params: {
        message: 'Send this?', requestedSchema: { properties: {
          approval_choice: { enum: ['ALLOW_ONCE','DENY_ONCE'], enumNames: ['Allow once','Deny'] },
        } },
      } } },
    };
    if (!rpc.params.inputResponses) return Response.json({ id: rpc.id, result });
    assert.equal(rpc.params.requestState, 'opaque');
    assert.deepEqual(args, calls.at(-2).arguments);
    if (rpc.params.inputResponses.approval_choice.content.approval_choice === 'ALLOW_ONCE') return { id: 'sent' };
    return Response.json({ id: rpc.id, result: { isError: true, content: [{ type: 'text', text: 'Denied' }] } });
  });
  const send = () => google.mail({ operation: 'send', to: 'a@b.co', subject: 's', body: 'b' });
  assert.equal((await send()).id, 'sent');
  decision = 1;
  await assert.rejects(send(), /Denied/);
  assert.equal(calls.length, 5);
});

test('changing accounts during a Google prompt stops the write', async t => {
  let revision = 1;
  t.mock.method(auth, 'revision', () => revision);
  t.mock.method(dialog, 'showMessageBox', async () => {
    revision++;
    return { response: 0 };
  });
  const calls = fixture(t, (_name, _args, rpc) => Response.json({
    id: rpc.id,
    result: {
      resultType: 'input_required', requestState: 'state',
      inputRequests: { approval_choice: { method: 'elicitation/create', params: {
        message: 'Confirm?', requestedSchema: { properties: {
          approval_choice: { enum: ['ALLOW_ONCE', 'DENY_ONCE'] },
        } },
      } } },
    },
  }));
  await assert.rejects(google.calendar({ operation: 'delete', id: 'a' }), /settings changed/);
  assert.equal(calls.length, 1);
});

test('ambiguous failures never replay sends and missing revision prevents Docs changes', async t => {
  const calls = fixture(t, name => {
    if (name === 'read_doc') return { content: { body: { content: [{ endIndex: 3 }] } } };
    return new Response('unavailable', { status: 503 });
  });
  await assert.rejects(google.mail({ operation: 'send', to: 'a@b.co', subject: 's', body: 'b' }), /503/);
  await assert.rejects(google.drive({ operation: 'update', id: 'd', body: 'b' }), /usable revision/);
  assert.deepEqual(calls.map(c => c.name), ['send_message', 'read_doc']);
});

test('HTTP 403 preserves Google MCP activation instructions without suggesting another login', async t => {
  const reason = 'Gmail MCP API has not been used in project 123 before or it is disabled. Enable it.';
  const calls = fixture(t, (_name, _args, rpc) => Response.json({
    id: rpc.id, jsonrpc: '2.0',
    result: { content: [{ type: 'text', text: reason }], isError: true, resultType: 'complete' },
  }, { status: 403 }));
  await assert.rejects(google.mail({ operation: 'list' }), { message: reason });
  assert.equal(calls.length, 1);
});

test('Gmail edits target one message, preserve unrelated labels and only soft-delete', async t => {
  const calls = fixture(t, (name, args, rpc) => {
    if (name === 'list_labels') return { labels: [{ labelId: 'Label_9', name: 'Work' }] };
    if (name === 'trash_message') return Response.json({ id: rpc.id, result: { content: [] } });
    return { messageId: args.messageId, labelIds: ['Label_1'] };
  });
  const { labels } = await google.mail({ operation: 'list_labels' });
  assert.equal(labels[0].name, 'Work');
  for (const [operation, field, value] of [
    ['archive', 'removeLabelIds', 'INBOX'],
    ['label', 'addLabelIds', 'Label_9'],
    ['unlabel', 'removeLabelIds', 'Label_9'],
    ['mark_read', 'removeLabelIds', 'UNREAD'],
    ['mark_unread', 'addLabelIds', 'UNREAD'],
    ['star', 'addLabelIds', 'STARRED'],
    ['unstar', 'removeLabelIds', 'STARRED'],
    ['mark_important', 'addLabelIds', 'IMPORTANT'],
    ['mark_unimportant', 'removeLabelIds', 'IMPORTANT'],
  ]) {
    await google.mail({ operation, id: 'msg', labelId: labels[0].labelId });
    assert.equal(calls.at(-1).name, 'update_message_labels');
    assert.deepEqual(calls.at(-1).arguments, { messageId: 'msg', [field]: [value] });
  }
  assert.deepEqual(await google.mail({ operation: 'delete', id: 'msg' }), { id: 'msg', trashed: true });
  assert.equal(calls.at(-1).name, 'trash_message');
  assert.deepEqual(calls.at(-1).arguments, { messageId: 'msg' });
  await assert.rejects(google.mail({ operation: 'delete', query: 'all' }), /valid Google ID/);
  await assert.rejects(google.mail({ operation: 'label', id: 'msg' }), /required/);
  for (const labelId of ['SPAM', 'TRASH'])
    await assert.rejects(google.mail({ operation: 'label', id: 'msg', labelId }), /inaccessible/);
  assert.equal(calls.length, 11);
});

function agent(t) {
  t.mock.method(auth, 'enabled', () => true);
  t.mock.method(auth, 'status', () => ({ allow: [], askReads: [], fullDrive: true }));
  return (name, operation, args = {}) => {
    const schema = tools.definitions.find(d => d.function.name === name).function.parameters;
    const input = { operation, ...args };
    require('../src/main/toolSchemaValidation').validate(schema, input);
    tools.authorize(name, input, 'full_access');
    return tools.execute(name, input, { googleRevision: auth.revision() });
  };
}

test('every Calendar and Drive write is denied in read-only and asks by default', t => {
  agent(t);
  const reads = {
    google_calendar: 'list sync status get list_calendars search suggest_time',
    google_drive: 'list search read share_link metadata recent shared_drives shared_drive permissions revisions read_file doc_structure doc_help',
  };
  for (const [name, allowed] of Object.entries(reads)) {
    const schema = tools.definitions.find(d => d.function.name === name).function.parameters;
    for (const operation of schema.properties.operation.enum) {
      const write = !allowed.split(' ').includes(operation);
      assert.equal(tools.authorize(name, { operation }, 'full_access'), write, operation);
      if (write) assert.throws(() => tools.authorize(name, { operation }, 'read_only'), /Read Only/);
      else assert.equal(tools.authorize(name, { operation }, 'read_only'), false);
    }
  }
});

test('Calendar routes invitations, calendar selection, local times, search, availability and RSVP', async t => {
  const run = agent(t);
  const calendarId = 'team@example.org', id = 'event';
  const calls = fixture(t, () => ({ id, updated: 'v1' }));
  const execute = (operation, args) => run('google_calendar', operation, args);
  await execute('list_calendars', { pageToken: 'next' });
  await execute('list', { calendarId });
  await execute('search', { query: 'picnic' });
  await assert.rejects(execute('search', { calendarId, query: 'picnic' }), /primary/);
  await execute('get', { calendarId, id });
  const attendees = ['a@example.org'];
  const start = '2027-03-02T09:00:00', end = '2027-03-02T10:00:00', timeZone = 'Asia/Dhaka';
  await execute('suggest_time', { attendees, from: start, until: end, timeZone, durationMinutes: 30 });
  await execute('create', {
    calendarId, attendees, start, end, timeZone, title: 'Review', location: 'Desk',
    reminders: [{ method: 'popup', minutes: 10 }], recurrence: ['RRULE:FREQ=WEEKLY'],
    availability: 'free', visibility: 'private', meet: true,
  });
  await execute('update', { id, calendarId, etag: 'v1', attendees, removeAttendees: ['b@example.org'] });
  await execute('respond', { id, calendarId, responseStatus: 'tentative', notes: 'Maybe' });
  await execute('delete', { id, calendarId });
  assert.deepEqual(calls.map(c => c.name), ['list_calendars','list_events','search_events','get_event',
    'suggest_time','create_event','get_event','update_event','respond_to_event','delete_event']);
  for (const i of [1,3,5,6,7,8,9]) assert.equal(calls[i].arguments.calendarId, calendarId);
  assert.deepEqual(calls[4].arguments.attendeeEmails, attendees);
  assert.deepEqual(calls[5].arguments, {
    calendarId, attendees: [{ email: attendees[0] }], startTime: start, endTime: end,
    timeZone, allDay: false, summary: 'Review', location: 'Desk', addGoogleMeetUrl: true,
    overrideReminders: [{ method: 'popup', minutes: 10 }], recurrenceData: ['RRULE:FREQ=WEEKLY'],
    availability: 'AVAILABILITY_FREE', visibility: 'private',
  });
  assert.deepEqual(calls[7].arguments.removedAttendeeEmails, ['b@example.org']);
  assert.deepEqual(calls[7].arguments.addedAttendees, [{ email: attendees[0] }]);
  assert.equal(calls[8].arguments.responseComment, 'Maybe');
});

test('Drive operations map to distinct tools, including sharing versus URL lookup', async t => {
  const run = agent(t);
  const calls = fixture(t, (name, args, rpc) => {
    if (['resolve_comment_thread','trash_file'].includes(name))
      return Response.json({ id: rpc.id, result: { content: [] } });
    return { id: 'f', viewUrl: 'url' };
  });
  const id = 'f', commentId = 'c', title = 'Test', parentId = 'p';
  const cases = [
    ['metadata','get_file_metadata',{ id }], ['share_link','get_file_metadata',{ id }],
    ['recent','list_recent_files',{ limit: 2 }], ['shared_drives','list_shared_drives',{}],
    ['shared_drive','get_shared_drive_metadata',{ id }], ['permissions','get_file_permissions',{ id }],
    ['revisions','list_file_revisions',{ id }], ['read_file','read_file_content',{ id, includeComments: true }],
    ['copy','copy_file',{ id, title, parentId }], ['create_folder','create_file',{ title, parentId }],
    ['update_file','update_file',{ id, title, parentId, starred: false, etag: 'e' }],
    ['upload','create_file',{ title, body: 'Hello' }],
    ['upload_revision','upload_file_revision',{ id, body: 'New', etag: 'e' }],
    ['request_access','request_access',{ id, role: 'reader', body: 'Please' }],
    ['share','share_file',{ id, role: 'writer', email: 'person@example.org' }],
    ['reply_comment','add_comment_reply',{ id, commentId, body: 'Done' }],
    ['resolve_comment','resolve_comment_thread',{ id, commentId }],
    ['reopen_comment','resolve_comment_thread',{ id, commentId }],
    ['trash','trash_file',{ id }],
  ];
  for (const [operation, name, args] of cases) {
    await run('google_drive', operation, args);
    assert.equal(calls.at(-1).name, name);
  }
  assert.equal(calls[4].arguments.sharedDriveId, id);
  assert.equal(calls[7].arguments.includeComments, true);
  assert.equal(calls[9].arguments.contentMimeType, 'application/vnd.google-apps.folder');
  assert.equal(calls[10].arguments.starred, false);
  assert.equal(calls[11].arguments.disableConversionToGoogleType, true);
  assert.equal(calls[12].arguments.etag, 'e');
  assert.equal(calls[14].arguments.emailAddress, 'person@example.org');
  assert.equal(calls[16].arguments.operation, 'RESOLVE');
  assert.equal(calls[17].arguments.operation, 'REOPEN');
  await assert.rejects(run('google_drive','share',{ id, role: 'reader' }), /email/);
  auth.status.mock.mockImplementation(() => ({ allow: [], askReads: [], fullDrive: false }));
  await assert.rejects(run('google_drive','shared_drives'), /Full Drive/);
  assert.equal(calls.length, cases.length);
});

test('binary transfers use only picker-selected files and never overwrite a download', async t => {
  const fs = require('node:fs/promises'), path = require('node:path');
  const dir = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'drive-files-'));
  const source = path.join(dir, 'source'), target = path.join(dir, 'target');
  const bytes = Buffer.from([255,1,0,7]);
  await fs.writeFile(source, bytes);
  dialog.showOpenDialog = async () => ({ filePaths: [source] });
  dialog.showSaveDialog = async () => ({ filePath: target });
  t.after(async () => {
    delete dialog.showOpenDialog;
    delete dialog.showSaveDialog;
    await fs.rm(dir, { recursive: true, force: true });
  });
  const run = agent(t);
  const calls = fixture(t, () => ({ id: 'f', content: bytes.toString('base64') }));
  const upload = () => run('google_drive','upload',{ title: 'a', mimeType: 'application/octet-stream' });
  await upload();
  assert.equal(calls[0].arguments.base64Content, bytes.toString('base64'));
  const download = () => run('google_drive','download',{ id: 'f', mimeType: 'application/pdf' });
  assert.equal((await download()).bytes, 4);
  assert.equal(calls[1].arguments.exportMimeType, 'application/pdf');
  assert.deepEqual(await fs.readFile(target), bytes);
  await assert.rejects(download(), /EEXIST/);
  dialog.showOpenDialog = async () => ({ canceled: true });
  await assert.rejects(upload(), /cancelled/);
  assert.equal(calls.length, 3);
});

test('Docs preserves nested tab IDs, comments, structure and revision-bound batch edits', async t => {
  const run = agent(t);
  const content = [{ endIndex: 5, paragraph: { elements: [{ textRun: { content: 'abc' } }] } }];
  const calls = fixture(t, name => name === 'read_doc'
    ? { content: { revisionId: 'rev', comments: ['one'], tabs: [{ tabId: 'first', childTabs: [
      { tabId: 'child', documentTab: { body: { content } } },
    ] }] } } : { documentId: 'd' });
  const args = { id: 'd', tabId: 'child', includeComments: true };
  const data = await run('google_drive','doc_structure',args);
  assert.deepEqual(data.content, content);
  assert.equal(data.tabs.length, 2);
  assert.equal(calls[0].arguments.commentsIncluded, true);
  assert.equal((await run('google_drive','read',args)).text, 'abc');
  await run('google_drive','update',{ ...args, body: 'X', replace: true });
  const changes = calls.at(-1).arguments.requests;
  assert.equal(changes[0].deleteContentRange.range.tabId, 'child');
  assert.equal(changes[1].insertText.location.tabId, 'child');
  await assert.rejects(run('google_drive','update',{ ...args, body: 'X', revisionId: 'stale' }), /changed/);
  await assert.rejects(run('google_drive','read',{ id: 'd', tabId: 'absent' }), /Unknown/);
  const help = await run('google_drive','doc_help');
  const batch = { id: 'd', revisionId: data.revisionId, requests: help.examples };
  await run('google_drive','edit_doc',batch);
  assert.deepEqual(calls.at(-1).arguments, {
    documentId: 'd', requests: batch.requests, writeControl: { requiredRevisionId: 'rev' },
  });
  await assert.rejects(run('google_drive','edit_doc',{ ...batch, revisionId: '' }), /revisionId/);
  await assert.rejects(run('google_drive','edit_doc',{ ...batch, requests: [{ share_file: {} }] }), /supported/);
});

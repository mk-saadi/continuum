'use strict';
const { randomUUID } = require('node:crypto');
const auth = require('./googleAuth');
const version = '2026-07-28';
const tools = {
  gmail: ['get_message', 'get_thread', 'search_threads', 'send_message',
    'list_labels', 'update_message_labels', 'trash_message'],
  calendar: ['list_events', 'get_event', 'create_event', 'update_event', 'delete_event',
    'list_calendars', 'search_events', 'suggest_time', 'respond_to_event'],
  drive: ['search_files', 'get_file_metadata', 'create_file',
    'add_comment_reply', 'copy_file', 'download_file_content', 'get_file_permissions',
    'get_shared_drive_metadata', 'list_file_revisions', 'list_recent_files',
    'list_shared_drives', 'read_file_content', 'request_access', 'resolve_comment_thread',
    'share_file', 'trash_file', 'update_file', 'upload_file_revision'],
  docs: ['read_doc', 'update_doc'],
};

// Google uses stateless MCP. Never expose a raw tools/call or an approval
// callback to the renderer, a model or the general-purpose MCP registry.
async function approval(service, name, result) {
  const requests = result.inputRequests || {};
  const request = requests.approval_choice;
  const form = request?.params;
  const field = form?.requestedSchema?.properties?.approval_choice;
  const values = field?.enum;
  if (Object.keys(requests).length !== 1 || request?.method !== 'elicitation/create' ||
      !result.requestState || !Array.isArray(values) || !values.includes('DENY_ONCE') ||
      !values.every(v => /^ALLOW_(ONCE|TOOL_ALWAYS|RESOURCE_ALWAYS|AUDIENCE_ALWAYS|OWNER_ALWAYS)$|^DENY_ONCE$/.test(v)))
    throw Error('Unsupported Google confirmation. Action stopped.');
  const cancelId = values.indexOf('DENY_ONCE');
  const { response } = await require('electron').dialog.showMessageBox({
    type: 'question', title: 'Google Workspace • ' + service + ' • ' + name,
    message: field.title || 'Allow this Google action?',
    detail: form.message,
    buttons: values.map((v, i) => field.enumNames?.[i] || v),
    cancelId, defaultId: cancelId, noLink: true,
  });
  if (!values[response]) throw Error('Google confirmation cancelled.');
  return {
    requestState: result.requestState,
    inputResponses: {
      approval_choice: { action: 'accept', content: { approval_choice: values[response] } },
    },
  };
}

async function envelope(response, id) {
  if (!response.headers.get('content-type')?.includes('text/event-stream'))
    return response.json().catch(() => ({}));
  let buffer = '';
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    buffer += chunk;
    const events = buffer.split(/\r?\n\r?\n/);
    buffer = events.pop();
    for (const event of events) {
      const data = event.split(/\r?\n/).filter(l => l.startsWith('data:'))
        .map(l => l.slice(5)).join('\n');
      if (!data) continue;
      const packet = JSON.parse(data);
      if (packet.id === id) return packet;
    }
  }
  throw Error('Google MCP stream ended before a result. Check Google before retrying a change.');
}

async function call(service, name, args, revision = auth.revision()) {
  if (!Object.hasOwn(tools, service) || !tools[service].includes(name))
    throw Error('Unsupported Google tool.');
  const check = () => {
    if (revision !== auth.revision()) throw Error('Google settings changed.');
  };
  const params = {
    name, arguments: args,
    _meta: {
      'io.modelcontextprotocol/protocolVersion': version,
      'io.modelcontextprotocol/clientInfo': { name: 'Continuum', version: '1.0' },
      'io.modelcontextprotocol/clientCapabilities': { elicitation: { form: {} } },
    },
  };
  let refreshed = false, force = false, denied = false;
  for (;;) {
    check();
    const token = await auth.token(service === 'docs' ? 'drive' : service, force,
      name === 'trash_message' || name === 'update_message_labels');
    force = false;
    check();
    const id = randomUUID();
    const response = await fetch('https://' + service + 'mcp.googleapis.com/mcp/v1', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30000),
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
        'MCP-Protocol-Version': version, 'Mcp-Method': 'tools/call', 'Mcp-Name': name,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params }),
    });
    check();
    if (response.status === 401 && !refreshed) {
      await response.body?.cancel();
      refreshed = force = true;
      continue;
    }
    const packet = await envelope(response, id);
    check();
    if (denied) throw Error('Denied in the Google confirmation dialog.');
    const result = packet?.result;
    const text = result?.content?.find(c => c.type === 'text')?.text;
    // Google also sends MCP tool errors inside non-2xx responses.
    if (!response.ok || packet?.error || packet?.id !== id || !result || result.isError) {
      const reason = packet?.error?.message || (result?.isError && text);
      if (reason) throw Error(reason);
      const hint = response.status === 403
        ? ' Check both the product API and MCP API in the OAuth client project, agent setting and granted scopes.'
        : response.status === 401 ? ' Log in again in Google Services.' : '';
      throw Error('Google ' + service + ' MCP failed (' + response.status + ')' + hint);
    }
    if (result.resultType === 'input_required') {
      if (params.inputResponses) throw Error('Google did not accept the confirmation.');
      Object.assign(params, await approval(service, name, result));
      denied = params.inputResponses.approval_choice.content.approval_choice === 'DENY_ONCE';
      continue;
    }
    if (result.structuredContent != null) return result.structuredContent;
    if (['trash_message', 'trash_file', 'resolve_comment_thread'].includes(name) && (result.resultType === 'complete' || result.content?.length === 0))
      return {};
    if (name === 'delete_event') return { deleted: true };
    if (text) {
      try { return JSON.parse(text); } catch {}
    }
    throw Error('Unexpected Google response for ' + name + '. Check Google before retrying a change.');
  }
}
module.exports = { call };

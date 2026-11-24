import { isLocalPreviewUrl } from './previewRequests.mjs';

// Chat URLs describe the project's network, which may be isolated from the
// desktop. Resolve against this chat's commands before treating them as host URLs.
export async function resolveLocalPreviewTarget(url, sessionId, api) {
  if (!isLocalPreviewUrl(url)) throw new Error('Enter a localhost HTTP or HTTPS URL.');
  const target = new URL(url);
  const destination = target.pathname + target.search + target.hash;
  const direct = { url: target.href, sessionId, destination };
  if (!sessionId || !api?.getBackgroundCommands) return direct;
  const port = Number(target.port || (target.protocol === 'https:' ? 443 : 80));
  const records = await api.getBackgroundCommands(sessionId);
  let candidates = [];
  for (const record of records) {
    // Explicit host commands need no gateway. Unknown environments must never
    // be promoted into host access on the strength of command output alone.
    if (record.commandEnvironment?.sandboxed === false || record.authorization?.mode === 'full_access') continue;
    const advertised = [record.stdout, record.stderr].filter(Boolean).join('\n').match(/https?:\/\/(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d+)?(?:\/[^\s<>"'\x1b]*)?/gi) || [];
    const matchesOutput = advertised.some(value => {
      try { const u = new URL(value); return Number(u.port || (u.protocol === 'https:' ? 443 : 80)) === port; } catch { return false; }
    });
    if (record.session_id && record.session_id !== sessionId) continue;
    // Intent is recorded from the full command at launch, never reconstructed
    // from truncated summaries, arbitrary output, or log files.
    const matchesIntent = record.serverIntent?.kind === 'development_server' && record.serverIntent.ports?.includes(port);
    const ended = !['starting', 'running'].includes(record.status);
    // Old history must not shadow an intentional host service indefinitely.
    if (ended && record.ended_at && Date.now() - Date.parse(record.ended_at) > 10 * 60 * 1000) continue;
    const status = await api.getCommandPreview(sessionId, record.command_id);
    if (status?.url && new URL(status.url).origin === target.origin) {
      candidates.push({record, status}); continue;
    }
    if (status?.guestPort != null ? Number(status.guestPort) === port : matchesOutput || matchesIntent) candidates.push({record, status});
  }
  const live = candidates.filter(({record}) => ['starting', 'running'].includes(record.status));
  if (live.length) candidates = live;
  if (!candidates.length) return direct;
  if (candidates.length > 1) throw new Error('Several workspace servers use this port: ' + candidates.map(({record}) => record.command_id).join(', ') + '. Stop the unintended command or restart the intended server on a unique port, then retry.');
  const {record, status} = candidates[0];
  if (!['starting', 'running'].includes(record.status)) throw Object.assign(new Error('This workspace server has stopped. Printing a PID or Vite output in a finished command does not establish a live managed server. Start the server directly with background:true, survive_run_completion:true, wait_for_completion:false; remove inner shell detachment, keep the operation alive, use its returned command ID and wait for readiness. Do not retry raw localhost, sandbox IPs, or browser resets until the lifecycle is corrected.'), {code:'PROJECT_SERVER_LIFECYCLE_ENDED'});
  if (target.protocol !== 'http:') throw new Error('Workspace project previews support HTTP servers only. Start an HTTP development server before retrying.');
  if (!status?.available) throw new Error('This workspace server is no longer available. Use its current Background commands entry.');
  let ready = status;
  if (ready.status !== 'ready') ready = await api.createCommandPreview(sessionId, record.command_id, port);
  if (ready.status !== 'ready') throw new Error(ready.error || 'The workspace project server is not ready.');
  const resolved = new URL(destination, ready.url);
  return {...direct, url: resolved.href, commandId: record.command_id};
}

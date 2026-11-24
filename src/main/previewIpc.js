'use strict';
// Called only by the existing trusted-sender/data-access IPC wrapper. The
// renderer supplies a session selector, never an execution identity or path.
function createHandlers({ gateway = require('./developmentPreviews').service,
  readiness = require('./workspaceNetworkPolicy').readiness,
  contexts = require('./lspExecutionContext'), background = require('./backgroundCommands'),
  projectFor = require('./toolPermissions').sessionProject } = {}) {
  function context(sessionId) {
    const project = projectFor(sessionId);
    if (!project?.root_path) throw new Error('Workspace session required.');
    // No renderer-selected mode and no revision mutation on inspection.
    return contexts.forTool(sessionId, 'read_only');
  }
  function authorize(sessionId, commandId) {
    if (!readiness().available) throw new Error('WORKSPACE_NETWORK_NOT_READY');
    const ctx = context(sessionId);
    background.previewAuthority(commandId, ctx).validate();
    return ctx;
  }
  const handlers = {
    'session:preview-status': ({ sessionId, commandId }) => {
      if (!readiness().available) return { available: false, status: 'unavailable' };
      try {
        const ctx = authorize(sessionId, commandId);
        try { return { available: true, ...gateway.status(ctx, commandId) }; }
        catch (error) { if (error.code === 'PREVIEW_NOT_FOUND') return { available: true, status: 'not_created' }; throw error; }
      } catch (error) {
        if (error.code === 'PREVIEW_COMMAND_UNAVAILABLE') return { available: false, status: 'unavailable', code: error.code };
        throw error;
      }
    },
    'session:create-preview': async ({ sessionId, commandId, guestPort }) => {
      try { return await gateway.create(authorize(sessionId, commandId), { background_command_id: commandId, guest_port: guestPort }); }
      catch (error) {
        if (['PREVIEW_HTTP_NOT_READY', 'PREVIEW_STARTUP_TIMEOUT'].includes(error.code))
          return { available: false, status: 'unavailable', code: error.code, error: error.code === 'PREVIEW_STARTUP_TIMEOUT' ? `The project server on port ${guestPort} did not respond in time. Check the port and use its current command entry.` : error.message };
        throw error;
      }
    },
    'session:open-preview': async ({ sessionId, commandId, destination }) => {
      await gateway.open(authorize(sessionId, commandId), commandId, undefined, destination);
      return { opened: true }; // Never return the handoff URL.
    },
    'session:close-preview': ({ sessionId, commandId }) => {
      gateway.close(authorize(sessionId, commandId), commandId);
      return { closed: true };
    },
  };
  Object.defineProperty(handlers, 'resolveTarget', { value: async (url, sessionId) => {
    const { resolveLocalPreviewTarget } = await import('../lib/localPreviewTarget.mjs');
    let created = null;
    const target = await resolveLocalPreviewTarget(url, sessionId, {
      getBackgroundCommands: async () => {
        const project = projectFor(sessionId);
        return project?.root_path ? background.list(sessionId, await require('node:fs/promises').realpath(project.root_path)) : [];
      },
      getCommandPreview: (sessionId, commandId) => handlers['session:preview-status']({ sessionId, commandId }),
      createCommandPreview: async (sessionId, commandId, guestPort) => {
        const result = await handlers['session:create-preview']({ sessionId, commandId, guestPort });
        if (result.status === 'ready') created = commandId;
        return result;
      },
    });
    Object.defineProperty(target, 'cleanupFailedHandoff', { value: () => {
      if (created) { try { gateway.close(context(sessionId), created); } catch {} }
    }});
    return target;
  }});
  Object.defineProperty(handlers, 'authenticateBrowser', { value: (sessionId, commandId, install) => gateway.authenticateBrowser(authorize(sessionId, commandId), commandId, install) });
  return handlers;
}
module.exports = { createHandlers };

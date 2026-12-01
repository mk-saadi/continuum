import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getSidebarMode, getSidebarProjectId } from '../src/lib/sidebarControls.mjs';
import { mapSessionGroups, sessionsForProject } from '../src/lib/sidebarHistory.mjs';

test('browsing workspaces scopes chats and folders without changing the mounted chat', () => {
	const groups = [
		{ id: 'folder-a', sessions: [{ id: 'chat-a', project_id: 'a' }] },
		{ id: 'folder-b', sessions: [{ id: 'chat-b', project_id: 'b' }] },
	];
	for (const mountedChatProject of ['a', null]) {
		for (const selectedProject of ['b', 'a', 'b']) {
			const scope = getSidebarProjectId('project', selectedProject, mountedChatProject);
			assert.equal(scope, selectedProject);
			assert.equal(getSidebarMode(scope), 'workspace');
			const visible = mapSessionGroups(groups, rows => sessionsForProject(rows, scope))
				.filter(group => group.sessions.length > 0);
			assert.deepEqual(visible.map(group => group.id), [`folder-${selectedProject}`]);
			assert.deepEqual(visible[0].sessions.map(row => row.id), [`chat-${selectedProject}`]);
		}
		assert.equal(getSidebarProjectId('chat', 'b', mountedChatProject), mountedChatProject);
	}
});

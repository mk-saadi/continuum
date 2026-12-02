# Workspaces, files, previews, and recovery

## Work in a project

Open/create a workspace associated with a project folder, then start a chat there. The workspace supplies project scope, files, and instructions. The selected workspace and a previously mounted chat can differ; verify which conversation/project the user is actually viewing before diagnosing missing chats or files.

Use **Chats** and **Files** in the left sidebar to switch between conversation history and the file tree. Open a file beside chat; panes can be resized.

## View and edit

The file viewer supports syntax highlighting, line numbers, wrapping, Undo/Redo, and **Ctrl/Cmd+S**. Complete UTF-8 files up to 512 KB are editable. A stale disk version can reject a save to avoid overwriting external changes; reread/reconcile rather than blindly forcing it. Drafts survive file switches while the viewer remains open.

**Ctrl/Cmd+F** finds up to 500 matches in the open viewer. Select text and **Add to chat** to quote its path/lines. Workspace filename/text search is distinct from chat-history search. Literal text search excludes generated folders, symlinks, binary files, and files over 8 MB; results cap at 500 matches. No result is not proof the text is absent from every excluded file.

## Git and recovery

Git review shows uncommitted changes in unified or synchronized side-by-side diffs. **Settings → General → Git identity** configures commit name/email; repository identity takes priority, with blank fields using the global identity captured on startup. The About section's author link is the app author's identity, not the user's Git credentials or login.

Recovery checkpoints preserve eligible file state and offer diff/restore controls. Inspect what a checkpoint covers before restoring. Recovery is not a complete backup: it cannot reverse remote publication, external side effects, or every arbitrary command. Retention is under **Settings → Storage & Data → Workspace recovery storage**.

## Web previews

Use a command's **Open localhost view / Open in Browser** action for supported running workspace servers. Sandboxed localhost may differ from the host service; the owned authenticated gateway routes previews. Do not substitute raw localhost, a sandbox IP, or file URLs for a failed gateway.

The viewer does not start the server. Up to 12 preview tabs preserve state; closing a tab does not stop its server. Workspace previews have separate persistent browser profiles. External login flows, popups, downloads, and device permissions may require the user's regular browser. HTML snippets use a restricted sandbox.

If a preview fails, check whether the command/server remains active, the selected workspace, and the reported preview error. Do not label every failure as a website blocking bots.

Sources: README.md; docs/workspace-recovery-architecture.md; docs/b2-f-authenticated-previews-report.md; src/components/GitIdentitySettings.jsx.

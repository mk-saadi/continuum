# Workspaces, files, previews, and recovery

## Work in a project

Open/create a workspace associated with a project folder, then start a chat there. The workspace supplies project scope, files, and instructions. The selected workspace and a previously mounted chat can differ; verify which conversation/project the user is actually viewing before diagnosing missing chats or files.

Use **Chats** and **Files** in the left sidebar to switch between conversation history and the file tree. Open a file beside chat; panes can be resized.

## View and edit

The file viewer supports syntax highlighting, line numbers, wrapping, Undo/Redo, and **Ctrl/Cmd+S**. Complete UTF-8 files up to 512 KB are editable. A stale disk version can reject a save to avoid overwriting external changes; reread/reconcile rather than blindly forcing it. Drafts survive file switches while the viewer remains open.

**Ctrl/Cmd+F** finds up to 500 matches in the open viewer. Select text and **Add to chat** to quote its path/lines. Workspace filename/text search is distinct from chat-history search. Literal text search excludes generated folders, symlinks, binary files, and files over 8 MB; results cap at 500 matches. No result is not proof the text is absent from every excluded file.

## Git and recovery

Workspace Write supports remote Git fetch, pull, and push through the dedicated Git tools. SSH remotes use your existing SSH keys, agent, configuration, and trusted hosts through a transport bridge; private keys stay outside the workspace sandbox. Unknown or changed host keys still require resolution through your normal SSH setup. HTTPS authentication continues to use `gh auth login`. Restart Continuum after updating the app to load changes to Git execution.

Git review shows uncommitted changes in unified or synchronized side-by-side diffs. **Settings → General → Git identity** configures commit name/email; repository identity takes priority, with blank fields using the global identity captured on startup. The About section's author link is the app author's identity, not the user's Git credentials or login.

Recovery checkpoints preserve eligible file state and offer diff/restore controls. Inspect what a checkpoint covers before restoring. Recovery is not a complete backup: it cannot reverse remote publication, external side effects, or every arbitrary command. Retention is under **Settings → Storage & Data → Workspace recovery storage**.

## Recover files using the recovery window

1. Open the workspace chat’s **Activity** view. In **Workspace Recovery**, choose **View recovery history**. Stop the agent before applying a restore.
2. Choose a checkpoint from before the unwanted edit or deletion. **This chat** lists the current conversation’s checkpoints; **Other chats in this workspace** contains checkpoints from other conversations using the same folder. Check the time and origin before choosing.
3. Use **Find a file…** to locate the path. Unchanged paths are hidden initially; turn on **Show unchanged paths** to include them. These controls only filter the displayed list, not the restore scope. A truncated list may omit paths; the restore preview checks the entire checkpoint.
4. Read the file’s saved state and comparison. **Missing now · can recover** means a saved file is missing today. **Different now** means its contents differ. **Not in saved state · will remove** means restoring that checkpoint removes the path. A checkpoint before file creation records absence, not the newly created file’s contents. **Before a restore** checkpoints contain the state from immediately before a previous restore.
5. Choose **Preview restore**. Review files to restore, remove, or skip. This window restores the checkpoint’s full recorded scope; for a specific file only, ask the Workspace agent to inspect and restore that path. Search does not select files for restoration.
6. Leave **Overwrite later edits** off to preserve newer work. Enable it only after reviewing conflicts and deciding to replace those edits. Additional content-safety warnings may require explicit confirmation.
7. Choose **Restore this checkpoint…**, review the confirmation, then **Confirm restore**. Check the result for skipped paths or failures; a partial restore does not mean every file was recovered. A pre-restore checkpoint is saved first so you can return to the prior state, subject to its coverage and retention.

**Pin checkpoint** prevents age-based cleanup, but the storage cap can still remove pinned points. Configure history duration and capacity under **Settings → Storage & Data → Workspace recovery storage**. Recovery works without Git and covers only captured files; it does not undo remote actions or external side effects.

## Agent-assisted file recovery

Ask the Workspace agent to “undo your last edit to this file” or “bring back the file you deleted.” Recovery works without a Git repository when a retained checkpoint covers the desired file state. It is a deliberate restore, not automatic recovery after every change.

The agent activates `list_file_checkpoints`, `inspect_file_checkpoint`, and `restore_file_checkpoint` through `manage_native_tools` only when needed; their schemas are hidden by default. List checkpoints for the specific path, inspect the desired state, then restore only the intended paths. Prefer the edit or deletion operation’s returned `recoveryCheckpointId`.

Checkpoints store state **before** an operation. A checkpoint before file creation records `absent`; restoring it removes the file or leaves it absent. To recover deleted bytes, choose a checkpoint whose saved state holds file content. Listings show the saved state and byte size; inspection provides bounded saved text and a restore preview.

Agent restores require workspace write permission and a complete undo checkpoint before applying changes. Files changed since the recorded post-operation state are skipped as conflicts; creating an undo checkpoint does not itself cause a conflict. Risky restores and conflict overwrites require user review in Workspace Recovery. Read the per-path outcomes and changed count: an unchanged absent path does not mean a deleted file was recovered.

Retention uses a shared configurable storage cap (512 MB by default) and removes older checkpoints first when necessary, including pinned points under storage pressure. Expired or evicted checkpoints cannot be used for recovery.

## Web previews

The globe button in a chat header opens the built-in browser beside the chat.
Each chat has its own tabs and selection; website cookies and persistent site
preferences are shared across those tabs. Hiding the pane preserves its pages.
Tab URLs are not yet restored after restarting the app.

The main agent can use this browser while the pane stays hidden. Text-only models can navigate using page text and labeled element references; screenshots are optional. Inspection searches the loaded page beyond the viewport, and ref actions scroll their targets into view automatically. Lazy-loaded content may still require scrolling to load. **Take control**
interrupts agent actions on the selected tab; **Allow agent control** releases
that hold. Other chats' tabs are not affected. Read Only blocks website input;
other interactions follow the chat's existing permission mode. Crew/subagent
browser access is not enabled yet.

While the agent works, a live preview card appears in the conversation if its
browser tab is not being displayed. Click the card to open that tab. The card
stops capturing when it is offscreen, the app is hidden, or the tab is displayed.
An agent cursor marks click, typing and selection targets. Preview frames are
for the user and do not add images to the model's context. Browser actions
return updated page text and element references directly, so a separate
inspection is usually unnecessary before the next action.

Use **Fit pane** for normal browsing, or enter a width and height and choose
**Apply** for a fixed CSS viewport. Fixed pages scale to fit the pane while
retaining their layout dimensions; this checks responsive layout, not full
mobile-device emulation. Downloads and device permissions are not enabled yet.
The existing localhost/HTML preview modal remains separate during this rollout.

Use a command's **Open localhost view / Open in Browser** action for supported running workspace servers. Sandboxed localhost may differ from the host service; the owned authenticated gateway routes previews. Do not substitute raw localhost, a sandbox IP, or file URLs for a failed gateway.

The viewer does not start the server. Up to 12 preview tabs preserve state; closing a tab does not stop its server. Workspace previews have separate persistent browser profiles. External login flows, popups, downloads, and device permissions may require the user's regular browser. HTML snippets use a restricted sandbox.

If a preview fails, check whether the command/server remains active, the selected workspace, and the reported preview error. Do not label every failure as a website blocking bots.

Sources: README.md; docs/workspace-recovery-architecture.md; docs/b2-f-authenticated-previews-report.md; src/components/GitIdentitySettings.jsx; src/main/tools/recoveryTools.js; src/main/nativeToolActivation.js; src/main/recoveryStore.js.

In **Workspace Recovery**, choose **Entire checkpoint** or **Selected files only**. Selected mode adds checkboxes on captured paths, a count, Select listed files, and Clear selection. Search and filters do not discard selections, including files no longer visible. Preview selected files and Restore selected files apply exactly those paths; uncaptured paths cannot be selected. Changing scope or selection clears the prior preview and confirmation. Restore still uses existing safety checks and a pre-restore recovery point.

When focus is in the browser website or its toolbar, Ctrl+T/W/Shift+W and
Ctrl+PageUp/PageDown operate on browser tabs rather than app chat tabs.
Ctrl+Shift+B shows or hides the browser section; change it under Settings →
Keyboard shortcuts → Show / hide browser. Browser tab actions use the configured
tab shortcut bindings and preserve tabs belonging to other chats.

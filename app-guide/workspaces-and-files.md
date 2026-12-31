# Workspaces, Work panel, files, and recovery

## Work in a project

Open/create a workspace associated with a project folder, then start a chat there. The workspace supplies project scope, files, and instructions. The selected workspace and a previously mounted chat can differ; verify which conversation/project the user is actually viewing before diagnosing missing chats or files.

Use **Chats** and **Files** in the left sidebar to switch between conversation history and the file tree. Open a file beside chat; panes can be resized.

## Task plans

Each Workspace chat can have one saved **Task plan** with an objective and ordered steps marked **Pending**, **In progress**, **Completed**, or **Blocked**. The main agent creates and updates it for multi-step work. The read-only **Task plan** card shows the current revision, step notes, and progress; use its refresh button to reload saved state. Plans remain available across conversation turns, automatic compaction, and app restarts. Restoring a plan does not start execution.

The main agent and Crew use this same plan. Each new Crew assignment links to an existing step; multiple assignments can support one step. Members report their own assignment status and handoff. Only the main agent manages overall plan progress. The card shows linked assignment counts and blockers. Completing an assignment can unblock dispatched dependents, but does not automatically mark its main-plan step complete.

A step cannot be marked completed while linked assignments remain unfinished or have stale/unpassed verification. Saved inconsistent completion is displayed as blocked until the lead reconciles it. Other requirements, such as a final combined test, still need actual evidence: a plan checkbox is not a test result.

The plan also retains the original request clauses as requirements (`r1`, `r2`, and so on). Before dispatch, the lead maps every requirement to existing step IDs with `update_plan requirements`. The source text cannot be removed or rewritten through these updates. Known workflow checks—such as dependency waiting, independent review, a delivered message/reply, and safe resume—use runtime observations. Other criteria are labelled **reported**, not machine-verified. The card distinguishes skipped, unmapped and unexercised requirements, and the final response includes an authoritative coverage summary. These gaps cannot be turned into completed steps or a successful overall result. This checklist adds no model calls or separate task graph.

For a delivery or review step covering several assignments, the lead records their IDs in `crew_task_ids`, including work linked to other steps. Every referenced assignment must finish verification before that step completes. During unfinished Crew edits, an unlinked completion must declare its scope; an explicit empty list is for genuinely independent work. Manually copying a file or fixing it directly does not replace the assignment's integration and review evidence.

Ask the agent to update the existing plan as work changes. Starting a different objective requires an explicit plan transition; unfinished work is not silently replaced. Plan changes are revision-checked, and prior plan history is retained. The agent can inspect plans from other chats in the same Workspace without editing those chats' plans. This progress plan is separate from [scheduled tasks](scheduled-tasks.md), which arrange future execution.

For delegated work, see [Crew and subagents](agents-and-skills.md#crew).

## View and edit

The file viewer supports syntax highlighting, line numbers, wrapping, Undo/Redo, and **Ctrl/Cmd+S**. Complete UTF-8 files up to 512 KB are editable. A stale disk version can reject a save to avoid overwriting external changes; reread/reconcile rather than blindly forcing it. Drafts survive file switches while the viewer remains open.

**Ctrl/Cmd+F** finds up to 500 matches in the open viewer. Select text and **Add to chat** to quote its path/lines. Workspace filename/text search is distinct from chat-history search. Literal text search excludes generated folders, symlinks, binary files, and files over 8 MB; results cap at 500 matches. No result is not proof the text is absent from every excluded file.

## Git and recovery

Git tools accept an optional `repo_path` for a repository inside the workspace. For example, `git_read {"operation":"status","repo_path":"app"}` selects `app/`; subsequent Git calls must use the same selection, with file paths relative to that repository (`src/sum.js`, not `app/src/sum.js`). Omitting it selects the workspace root. Tools never choose among nested repositories automatically. A missing-repository error returns bounded discovery results and recovery guidance; select the intended repository rather than moving or deleting `.git`. Unchanged failed selections are blocked until the repository exists there or a different `repo_path` is selected.

Workspace Write supports remote Git fetch, pull, and push through the dedicated Git tools. SSH remotes use your existing SSH keys, agent, configuration, and trusted hosts through a transport bridge; private keys stay outside the workspace sandbox. Unknown or changed host keys still require resolution through your normal SSH setup. HTTPS authentication continues to use `gh auth login`. Restart Continuum after updating the app to load changes to Git execution.

**Settings → Tools & Permissions → Git publication → Allow agent Git pushes** defaults to enabled. Turning it off blocks native pushes in every permission mode while keeping local commits, fetch, pull, and verification available under their existing permissions. Runs report unpublished work instead of prompting to override the setting. This controls Continuum's Git tools; arbitrary shell programs and user-configured external MCP servers have separate access.

Outside the generated folders listed below, native file deletion requires a complete recovery checkpoint whose saved bytes are verified before deletion. If capture is incomplete, unavailable, or corrupt, the file remains in place and the deletion is reported as unfinished. Recovery can later restore a successfully captured deletion, subject to retention. Arbitrary shell deletions are covered by the existing workspace boundary capture and its scope and size limits, not this single-file guarantee.

## Automatic approval review

Enable **Settings → Tools & Permissions → Automatic tool review → Review eligible requests automatically** to route eligible main-chat, subagent, and Crew approval requests through a separate model. This is off by default. Choose an **Approval reviewer model**, or follow the chat model; following still makes a separate review request. Local reviewers share inference capacity. Cloud reviews may incur provider charges; reported reviewer tokens and available cost estimates are recorded separately.

The reviewer receives user task text, exact tool arguments, and permission facts. It has no tools and receives no agent reasoning or tool-output history. Oversized context and recognizable sensitive values require manual review. Disabled pushes, failed recovery capture, and other policy blocks cannot be overridden. Shared-skill deletion and explicit MCP mutation confirmation remain human-only. Side chat retains its independent approval behavior.

The reviewer can approve, decline, or request a human decision. Its reason and model are available in the response footer’s **Task activity → Automatic review history**. An unavailable model, malformed response, or timeout defers the action without running it. An unattended run also defers requests that still need a human. Independent work can continue, with unresolved actions listed in the final report. The default review timeout is 30 seconds, configurable from 5 to 120 seconds, including queue waiting. Each run permits up to 32 automatic reviews; three consecutive non-approvals pause further automatic reviews for that run.

## Review changes and recovery coverage

Git review shows uncommitted changes in unified or synchronized side-by-side diffs. **Settings → General → Git identity** configures commit name/email; repository identity takes priority, with blank fields using the global identity captured on startup. The About section's author link is the app author's identity, not the user's Git credentials or login.

Recovery checkpoints preserve eligible file state and offer diff/restore controls. Inspect what a checkpoint covers before restoring. Recovery is not a complete backup: it cannot reverse remote publication, external side effects, or every arbitrary command. Retention is under **Settings → Storage & Data → Workspace recovery storage**.

### Which files does recovery skip?

Continuum skips dependency, build and cache directories named `node_modules`,
`dist`, `build`, `__pycache__`, `.venv`, `.pytest_cache`, `.next`, `.nuxt`,
`.turbo`, `.vite` and `.parcel-cache` at any depth. Deleting a file there still
requires the usual permissions and file checks, but creates **no undo copy**.
Keep original work outside those directories.

Hidden files and folders such as `.env`, `.gitignore` and `.github/workflows`
remain eligible. Recovery copies may therefore contain secrets. Workspace scans
also skip Git internals and Continuum’s own working directories.

## Recover files using the recovery window

1. Open the workspace chat’s **Activity** view. In **Workspace Recovery**, choose **View recovery history**. Stop the agent before applying a restore.
2. Choose a checkpoint from before the unwanted edit or deletion. **This chat** lists the current conversation’s checkpoints; **Other chats in this workspace** contains checkpoints from other conversations using the same folder. Check the time and origin before choosing.
3. Use **Find a file…** to locate the path. Unchanged paths are hidden initially; turn on **Show unchanged paths** to include them. These controls only filter the displayed list, not the restore scope. A truncated list may omit paths; the restore preview checks the entire checkpoint.
4. Read the file’s saved state and comparison. **Missing now · can recover** means a saved file is missing today. **Different now** means its contents differ. **Not in saved state · will remove** means restoring that checkpoint removes the path. A checkpoint before file creation records absence, not the newly created file’s contents. **Before a restore** checkpoints contain the state from immediately before a previous restore.
5. Choose **Preview restore**. Review files to restore, remove, or skip. Choose the entire checkpoint or use **Selected files only** for specific captured paths. Search alone does not select files for restoration.
6. Leave **Overwrite later edits** off to preserve newer work. Enable it only after reviewing conflicts and deciding to replace those edits. Additional content-safety warnings may require explicit confirmation.
7. Choose **Restore this checkpoint…**, review the confirmation, then **Confirm restore**. Check the result for skipped paths or failures; a partial restore does not mean every file was recovered. A pre-restore checkpoint is saved first so you can return to the prior state, subject to its coverage and retention.

**Pin checkpoint** prevents age-based cleanup, but the storage cap can still remove pinned points. Configure history duration and capacity under **Settings → Storage & Data → Workspace recovery storage**. Recovery works without Git and covers only captured files; it does not undo remote actions or external side effects.

In **Workspace Recovery**, choose **Entire checkpoint** or **Selected files only**.
Selected mode adds checkboxes on captured paths, a count, **Select listed files**
and **Clear selection**. Search and filters do not discard selections, including
files no longer visible. **Preview selected files** and **Restore selected files**
apply exactly those paths; uncaptured paths cannot be selected. Changing scope or
selection clears the prior preview and confirmation. Restore still uses existing
safety checks and a pre-restore recovery point.

File reads, directory listings, and content searches can continue during recovery cleanup. File changes still wait for cleanup when necessary, and recovery captures finish before the agent changes files.

## Agent-assisted file recovery

Ask the Workspace agent to “undo your last edit to this file” or “bring back the file you deleted.” Recovery works without a Git repository when a retained checkpoint covers the desired file state. It is a deliberate restore, not automatic recovery after every change.

Workspace Compact, Dynamic and Full include `read_file_checkpoints` (operations `list` and `inspect`) and `restore_file_checkpoint` directly. In custom profiles, include the recovery group or allow discovery to activate it; otherwise select a profile that contains these tools. List checkpoints for the specific path, inspect the desired state, then restore only the intended paths. Prefer the edit or deletion operation’s returned `recoveryCheckpointId`.

Checkpoints store state **before** an operation. A checkpoint before file creation records `absent`. Normal restore removes the file only if it still matches the recorded result. Missing evidence of that result causes a conflict. A skipped directory cannot establish that its children were absent. To recover deleted bytes, choose a checkpoint whose saved state holds file content. Listings show the saved state and byte size; inspection provides bounded saved text and a restore preview.

**Restoring a move.** Select the entire move to rename an unchanged file or folder back. Recovery checks the old location is vacant and the destination still matches, including its contents and permissions. If a file was added or edited, recovery can copy saved content back to the old location while keeping the destination intact. Check both locations before removing duplicates. Selecting just the destination never deletes the moved copy. The undo checkpoint for a successful rename can reverse it again.

**Concurrent changes.** Wait for conflicting writes and workspace commands to finish before restoring. During a restore, Continuum blocks conflicting agent writes, explorer saves, renames, and deletions in that workspace. Other applications can still edit files. If the workspace changes, preview the restore again.

Agent restores require workspace write permission and a complete undo checkpoint before applying changes. Files changed since the recorded post-operation state are skipped as conflicts; creating an undo checkpoint does not itself cause a conflict. Risky restores and conflict overwrites require user review in Workspace Recovery. Read the per-path outcomes and changed count: an unchanged absent path does not mean a deleted file was recovered.

Retention uses a shared configurable storage cap (512 MB by default) and removes older checkpoints first when necessary, including pinned points under storage pressure. Expired or evicted checkpoints cannot be used for recovery.

## Work panel

The **Work panel** is the area beside the main conversation for **Browser**,
**Terminal**, **Side chat**, and the current chat's files. It is available in
Casual and Workspace chats. Open it with the split-panel icon in the chat header
or **Ctrl+Shift+B** (**Settings → Keyboard Shortcuts → Show / hide work panel**).
It is separate from the right sidebar for chat/workspace controls and from the
left sidebar's file tree.

The home button returns to **Work panel** home without closing tabs. Home offers
three tool buttons, **Recent sites**, and **Chat files**. The **+** button also
opens home so you can choose a tool. Websites, terminals, and side chats share
one tab strip. Use a tab to select it or its close button to close it. Ordinary
mouse-wheel scrolling over the strip moves through overflowing tabs horizontally;
the strip has no visible horizontal scrollbar.

Drag the divider to resize the panel. **Expand work panel** gives it the available
chat area and hides the chat header; panel controls move to the right. **Restore
work panel split view** returns to the conversation beside it. **Hide work panel**
closes the view without closing its tabs or stopping commands.

### Hibernation and waking

Inactive idle chats and hidden website pages can hibernate after five minutes by default. Choose the delay, or Never, in **Settings → General → Tab hibernation**. A chat returns with its previous Work panel and sidebar visibility; closed panels stay closed. Opening the Work panel wakes the selected tool as needed, rather than loading every saved website. There is no fixed website-tab limit, and ongoing agent work is protected. See [Tab hibernation](appearance-and-settings.md#tab-hibernation) for details and the limits of restoring unsaved website state.

### What is kept

Panel visibility and layout belong to each chat. Opening it in one conversation
does not open it in another. Closing a chat's app tab does not delete its saved
conversation; reopening that chat can restore its Work panel layout.

| Item | Hide panel, switch tools/chats, or reload the UI | Close and restart Continuum |
| --- | --- | --- |
| Panel visibility, width, expanded state, navigation preference | Kept per chat | Restored from saved chat layout |
| Ordinary browser tabs, saved URLs, selection and recent-site records | Kept per chat; idle hidden pages can hibernate | Restored as records; websites load only when displayed or used by an agent |
| Website cookies and saved site data | Kept in the shared browser profile | Kept until cleared |
| Terminal tabs, shells and output | Kept; commands continue running | Shells stop; tabs and output are discarded |
| Side-chat tabs, messages and drafts | Kept in memory | Discarded |
| Saved chat attachments and generated media | Remain associated with the chat | Remain available if their underlying files are available |

Restoring a browser URL does not guarantee restoration of an unsaved website
form, its scroll position, or other live page state. If the last selected tool
was a temporary terminal or side chat that no longer exists, the panel shows
home. Closing an individual tab removes that tab; browser tabs persist until
closed or their chat is deleted. Temporary delegated tabs are excluded from restoration. Browser state and layout are saved with chat
history; terminal and side-chat content is not stored in the chat database.

## Browser

Continuum has a **shared built-in browser**: you and the main agent operate the same tabs and website sessions, with an agent cursor showing interaction targets. The agent can click, type, select, press keys, scroll, take screenshots, and resize the viewport for responsive checks. Text-only models navigate through page text and element references; vision-capable models can also inspect screenshot images. This browser is built into Continuum and does not require an external browser MCP server. Optional Playwright automation uses a separate browser environment.

### Website icons and local files

A website’s icon (favicon) appears before the tab title and stays visible while
the tab sleeps. A globe means the icon was unavailable. Local previews use a file icon.

To open a file, choose **Browser** on Work panel home, paste its path into the
address bar and press **Enter**. If the bar is hidden, choose **Work panel menu
→ Show address bar**. Spaces are fine with or without surrounding quotes.

- On Linux or macOS, try `~/Pictures/Screen shot.png` or an absolute path.
- On Windows, use a drive path such as `C:\Users\Alex\Pictures\Screen shot.png`.
- A local file URL such as `file:///home/alex/Downloads/report.pdf` also works.

Images, PDFs, plain text and supported audio and video open in the tab.
Standalone HTML can run inline JavaScript and load scripts, styles, images and
fonts over HTTPS. Open only HTML you trust. Pages that use a CDN need an internet
connection. The isolated preview cannot read neighboring files. For projects
with relative asset paths or API calls, open the running development server.

SVG previews keep scripts disabled. HTML, SVG, Markdown, JSON and source code
previews have a 4 MB limit.

Missing files, directories and unsupported formats produce a local error. Continuum
keeps these paths out of web search. Local previews are unavailable to the agent
and do not appear in recent sites or reopen after an app restart.

### Ad and tracker blocking

Blocking starts on for manual browsing. The address bar shield switches it on or off across chats.
Its badge counts blocked requests on this page. Open the Work panel menu and choose
**Allow ads on this site** to exempt the current hostname across chats. Choose
**Resume blocking on this site** to undo it. Changes apply to future requests.
Reload manually when needed so a form or sign-in is never resubmitted automatically.

Agent browsing is exempt unless you select **Apply blocking to agent** in the same
menu. Select **Exclude agent from blocking** to restore the default. The shield must also be on for agent filtering. Pages opened by an agent retain this exemption
between actions. A manual reload or address-bar navigation returns to normal browsing.

Continuum uses Ghostery locally with bundled EasyList and EasyPrivacy snapshots.
It checks new windows and their initial redirects for ad destinations and hides
matching ad containers with CSS. The badge counts canceled requests, including
blocked popups. Hidden elements do not increase the count. Rules change with
app releases. Local previews, private network addresses, ordinary address-bar
navigation, POST submissions and recognized sign-in flows bypass filtering.
Some ads and empty ad spaces may remain.

**To check what the shield does**, compare the same page after reloading with
blocking on and off. A zero count can still mean the browser hid an ad with CSS.
If a page breaks, try **Allow ads on this site** and reload. For an embedded
sign-in that still fails, check [cookie permissions](appearance-and-settings.md#website-data-and-cache)
before clearing site data, which can sign you out.

### How the agent reads a page

The single `browser` tool offers six inspection modes. The model can choose one without enabling another tool.

| Mode | What the agent receives |
| --- | --- |
| `auto` | Page text and numbered controls together |
| `interactive` | Controls, field states and available dropdown options |
| `read` | Readable text, including long paragraphs, without control metadata |
| `structure` | Chromium accessibility outline of headings and landmarks, with a DOM fallback for scoped views |
| `table` | Rows with cell and header text separated by vertical bars |
| `search` | Matching text and controls with context around the requested phrase |

The agent can narrow inspection to a heading section, search loaded content, or wait up to 10 seconds for a match. Results are paginated. Each inspection replaces the previous control references. An updated observation after an action can show that the page changed, but a change alone does not confirm success.

Open shadow roots and same-origin frames are supported. Cross-origin frames, closed shadow roots, canvas pixels and content that has not loaded may be unavailable to text inspection. The agent may need to scroll to load more items. A vision model can request a screenshot together with an inspection mode. A model without image support receives text instead.

### Using browser tabs

Closing the active browser tab returns you to the most recently used open browser tab in that chat. Closing a background tab keeps your current selection.

Sign-in popups open as connected tabs and can close themselves when sign-in finishes. If an embedded site asks for cookie access, check both site names before choosing **Allow** or **Deny**. Both choices persist across tabs and restarts for that exact pair of sites. Choose **Not now** to decline once. To ask again, reset the pair under **Settings → Storage & Data → Website data → Embedded cookie permissions** and reload the site. Some providers restrict sign-in inside embedded browsers. If that happens, use another sign-in method offered by the site.

Sign in inside Continuum and the browser retains cookies and website data across app restarts, subject to the website’s session rules and your data clearing. The agent can work in those signed-in tabs under the chat’s permissions. Continuum does not automatically import your external browser’s logins. Use the takeover controls below when you want to interact yourself.

Choose **Browser** on Work panel home to open a website tab. Enter an address or
search in the address bar. Under **Work panel menu**, choose **Hide address bar**
or **Show address bar** to change the navigation row without closing the page.
Chat links offer **Copy link** and **Open in browser**. To send the current
website to your system browser, choose **Work panel menu → Open externally**.

**Recent sites** on home lists up to 12 sites from this chat's browsing history,
with titles and visit counts where available. Selecting a recent site activates
an existing tab with that URL or opens a new one. Other chats have their own
recent-site records. These are links to visit again, not saved offline pages.

**Alt+Left / Alt+Right** and **Alt+< / Alt+>** go backward/forward in the selected
website's page history, rather than switching tabs. When focus is in a website
or panel toolbar, the configured new/close/previous/next tab shortcuts operate
within the panel. Default bindings include **Ctrl+T**, **Ctrl+W**,
**Ctrl+Shift+W**, and **Ctrl+PageUp/PageDown**. Shell input has its own handling;
see [Terminal](#terminal).

Use **Toggle browser controls** or **Work panel menu → Viewport & zoom** to adjust the page. During agent activity, **Take control** and **Allow agent control** appear separately in the toolbar.
**Fit pane** uses the available space. A fixed width/height with **Apply viewport**
preserves those CSS layout dimensions while scaling the page to fit; this is not
full mobile-device emulation. Website scrollbars use Continuum's theme styling
where supported. Pages can still implement their own custom scrolling widgets.
Downloads can use the browser's download flow; device permission requests are
blocked. Website compatibility and login flows can still require an external
browser.

### Delegated browsing

Ask the lead to split browser work across subagents or Crew members. For example, “Have two researchers check different sources in parallel and have a reviewer test my local preview.” The lead grants access per assignment through `spawn_sub_agent` or `manage_crew` dispatch. For `add_tasks` with `dispatch: true`, put the browser options on each assignment that needs them. Omitting the grant leaves the browser tool unavailable. A custom Crew role can restrict access further.

| Profile | Browser use |
| --- | --- |
| Research | Read public pages, follow inspected links, search by URL, scroll and take screenshots. General form input is disabled. |
| Reviewer | Same public browsing access. The lead can specify an exact `browser_test_origin` such as `http://localhost:5173` for interactive testing. A different port is a different origin. |
| Workspace Worker | Interact within the assignment and the parent chat’s live permission policy. Only this profile can receive shared login access. |

Use `browser: "isolated"` for a temporary browser session with separate cookies and site storage. Use `browser: "shared"` only for an authorized task that needs the existing signed-in profile. Shared access can expose account data. One delegated assignment at a time can use that profile. The main agent keeps separate access, and input actions in the shared profile run in sequence.

**Settings → Tools & Permissions → Delegated browser access** defaults to three concurrent assignments per workspace and three tabs per assignment. Both limits accept 1–12. Extra assignments wait automatically. Closing the last owned tab releases a slot. Popups count toward the tab limit and stay with their opener’s assignment.

Look for the worker label on background tabs in the Work panel. Hover over the label for the task. Each worker sees only its own tabs. The lead can list them and request `handoff` with the exact `tab_id` of an idle tab to assume control. **Take control** holds just that tab. When an assignment ends, Continuum closes its remaining tabs except those taken over or handed off. Temporary tabs do not restore after restart. Delegated browser file uploads and downloads are disabled.

### Agent browsing

The main agent can use this browser while the panel stays hidden. Text-only
models can navigate using page text and labeled element references; screenshots
are optional. The agent can set a fixed viewport from 240 to 2560 CSS pixels per dimension or use Fit pane. Screenshot-based coordinate clicks require a fresh capture; element-reference navigation does not require vision. Inspection searches the loaded page beyond the viewport, and
reference actions scroll their targets into view automatically. Lazy-loaded
content may still require scrolling to load.

**Take control** interrupts agent actions on the selected tab; **Allow agent
control** releases that hold. Other chats' tabs are not affected. Read Only
blocks website input; other interactions follow the chat's existing permission
mode. The lead can also grant [delegated browsing](#delegated-browsing) for individual assignments.

Browser screenshots are stored as PNG files under the configured App Data directory,
in `screenshots/YYYY-MM-DD/saved/` or `screenshots/YYYY-MM-DD/working/`. The chat stores
file references and renders those files. Working captures (the default screenshot
purpose) are removed on app exit or next startup after a crash. Screenshots explicitly
captured for user-visible progress, completion evidence, or a requested image use
`purpose: "user"` and remain in `saved/`. You can delete saved files yourself; the chat
then shows that the screenshot is unavailable. Older browser screenshots are moved out
of the database into dated saved folders without guessing whether they were temporary.

While the agent works, a live preview card appears in the conversation if its
browser tab is not being displayed. Click the card to open that tab. The card
stops capturing when it is offscreen, the app is hidden, or the tab is displayed.
An agent cursor marks click, typing and selection targets. Preview frames are
for the user and do not add images to the model's context. Browser actions
return updated page text and element references directly.

### Running projects and HTML

A running-project/background-command card's browser action opens the project in
Continuum's built-in browser. **Run HTML** on a supported HTML code block also
opens a browser tab, rather than the old preview modal. HTML previews can run
scripts and interactive controls. Opening a preview does not start a project
server, and closing its browser tab does not stop that server.

Owned workspace previews keep their authenticated gateway routing. Sandboxed
localhost may differ from a service on the host; do not substitute raw localhost,
a sandbox IP, or a file URL for a failed gateway. If a preview fails, check the
command/server, selected workspace and specific error before diagnosing it as
a website blocking bots.

### Website storage

Website data is shared across chats even though tabs and recent sites are
chat-specific. Review and clear it under **Settings → Storage & Data → Website
data**. Clearing website data can sign you out and remove offline website work;
clearing cached files alone keeps cookies and logins. See
[Website data and cache](appearance-and-settings.md#website-data-and-cache) for
measurements, warnings and clearing controls.

## Terminal

Choose **Terminal** on Work panel home to create a new terminal tab. Each click
creates a separate shell. A workspace with a chosen folder starts there; Casual
Chat and workspaces without a folder start at the filesystem root (`/` on Linux).
The toolbar shows its working directory. A model does not need to be selected
before opening a terminal.

This is a user-operated interactive shell. **Ctrl+C** interrupts a command;
**Ctrl+Shift+C/V** copy and paste. Shell editing keys such as **Ctrl+W** stay
inside the terminal instead of closing app tabs. An exited shell offers
**Start shell** to start another shell in that terminal tab.

Hiding the panel, changing tools, switching chats or reloading the UI keeps
commands running. Closing a terminal tab stops its shell and commands. Closing
Continuum stops its terminal shells and discards their tabs and output. Terminal
history is session-only; use **Save output** to export the current session log
before closing the app. Exported files remain where you saved them. This applies
to the Work panel's output log, not the user's shell's own configuration/history
files. A user terminal is separate from agent shell tools and their permission
and approval controls.

## Side chat

Choose **Side chat** on home to create a temporary side-conversation tab. It uses
the main chat's selected model initially; that local model must be loaded or
its cloud provider available. The shared composer includes its own model picker,
**All models…**, permission selector, attachment button and **Run Settings**.
Choosing a different model changes this side chat only. Loading/unloading a local
engine still affects that shared engine wherever it is in use. You can open more
than one side chat.

Each side chat receives a text snapshot of the main chat's saved active branch
when it opens. Long snapshots include recent text only, with a trimmed-context
notice. It also knows its parent chat's title/ID and workspace. It does not
automatically receive later main-chat messages, live
unfinished responses, attachment contents or workspace files. The inherited
conversation is reference material, not an instruction to continue the main task.

Side chats have their own messages and drafts. Their questions and answers do
not enter the main model's context, main transcript or saved chat history.
They can read/search files and the web, inspect Git, and use foreground commands,
tests and file edits through native tools. They do not automatically continue
the inherited main task and cannot spawn subagents.

Each side chat starts in **Ask for Approval**, even when its parent uses Workspace
Write. Reads can run directly; commands and mutations require approval in the
side chat. **Allow once** or **Deny** applies to that request, without inheriting
the main chat's remembered approvals. Changing its permission selector affects
only that side chat. Read Only blocks writes; Workspace Write is offered only
with a workspace folder. File changes affect the actual workspace and can be
seen by the main task, even though the conversations stay separate. Workspace
recovery for these changes remains associated with the parent chat.

Side chat uses the main message renderer for Markdown, syntax-highlighted code,
HTML previews, charts, rich cards/flows/timelines/callouts, media and choice
blocks. Rich choices stage answers in this side chat's composer, not the main
composer. Reasoning preferences and **Mid-Run Questions** in **Run Settings**
are temporary, independent side-chat settings. When enabled, questions pause
the side run and use the same question panel as main chat.

Use its attachment button for temporary text, PDF, spreadsheet or image files.
Documents supply bounded extracted text; images require a compatible vision
model. Audio/video attachments and pasted/dropped file uploads are not supported
in the side composer yet. Files selected here stay in memory and do not enter
the main chat's attachment library or database. A native file picker is required;
paths mentioned by the model do not grant attachment access.

**Stop** cancels a pending answer, tool or approval wait. Hiding, switching chats or reloading the UI keeps them during
the current app session; closing their tab, deleting the parent chat or closing
Continuum discards them. Copy anything you want to keep before closing.

### Send a handoff to the main chat

1. Choose **Prepare handoff** below a side-chat answer.
2. Review and edit **Handoff text**, which starts with that answer and its question.
3. Choose **Add to main draft**. It appends to the parent conversation's existing
   composer draft without sending, interrupting or steering its current run.
4. Review and send the main message yourself when ready.

Only that explicit submission adds the handoff to the main conversation. It
does not merge the side chat's full history or start automatic synchronization.

## Chat files, attachments and generated media

**Chat files** on Work panel home collects attachments from saved messages in the
current chat, including generated images/videos saved as chat attachments. It
is separate from the workspace's file tree: it does not list every project file,
all files on disk, or unsaved generation results. Repeated references to the
same attachment are grouped. Files appear after being saved with a message;
composer-only attachments are not a saved chat-file library yet.

Select an image or video to view it in the existing gallery modal. These media
do not need another Work panel tab. Saved generated media uses the same preview
and availability checks as other attachments. The list only includes generated
outputs actually attached to this chat; an external provider URL or a file merely
mentioned in an answer is not automatically a saved attachment.

**Current document behavior:** PDF, text, code and other non-media attachment
cards open the verified file in the system's default application. They do not
yet create document tabs in the Work panel. The left sidebar's workspace file
viewer still provides its existing viewing/editing features separately.

Referenced files rely on the original path and approved version. Moving,
changing or deleting an original can make it unavailable; a managed copy can
remain available independently. **Unavailable file** is not evidence that the
chat deleted the original. Use the attachment's recovery/details controls where
offered to locate it or choose an approved version. See
[Attachments](chat-and-context.md#attachments) for **Keep a copy**, version checks,
limits and document indexing. Opening a preview does not automatically add file
contents to the main model's context or a side chat.

Sources: src/components/browser/BrowserPane.jsx; src/components/browser/WorkPanelHome.jsx;
src/components/browser/WorkTerminal.jsx; src/components/browser/WorkSideChat.jsx;
src/components/chat/AttachmentPreview.jsx; src/main/browserPane.js;
src/main/workPanelStore.js; src/main/workPanelTerminal.js; src/main/workPanelSideChat.js;
src/main/ipcHandlers.js; src/components/ChatInputBar.jsx; src/main/attachmentStore.js;
src/main/browserStorage.js; src/main/browserAddress.js; src/main/browserAdBlock.js;
src/main/browserPermissions.js; src/main/tools/recoveryTools.js; src/main/recoveryStore.js;
src/main/workspacePlan.js; src/components/chat/WorkspacePlanCard.jsx.

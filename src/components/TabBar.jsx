import {getHibernatedTabs, subscribeHibernatedTabs} from "../lib/tabHibernationState.mjs";
import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useTabs } from "../context/TabContext.jsx";
import { getTabShortcut, getNumberedTabIndex } from "../lib/tabShortcuts.mjs";
import { PiWarning } from "react-icons/pi";
import { LuCalendar, LuServer, LuBox, LuX, LuCircle, LuFolder, LuMessageCircle, LuActivity } from "react-icons/lu";
import { getTabTypeIcon } from "../lib/tabIcons.mjs";
import Tooltip from "./Tooltip.jsx";
import { SelectField } from "./FormControls.jsx";
import "../styles/agent-activity.css";
import "./tabBar.css";
import { getTabTitle } from "../lib/tabTitle.mjs";

function TabTooltip({ tab, projects, taskName, hibernated }) {
	const project = projects.find((item) => item.id === tab.projectId);
	const isChat = !tab.view || tab.view === "chat";
	const kind = tab.view === "tasks" ? "Tasks" : tab.view === "projects" ? "All projects"
		: tab.view === "project" ? "Workspace overview" : tab.projectId ? "Workspace chat" : "Casual chat";
	const status = hibernated ? "Hibernating · Click to wake" : {
		awaiting_approval: "Needs attention",
		waiting_commands: "Waiting for command; resumes automatically",
		generating: "Working",
		error: "Error",
	}[tab.status];
	return (
		<div className="tab-hover-card">
			<div className="tab-hover-title">{getTabTitle(tab, projects)}</div>
			{taskName && <div className="tab-hover-row"><LuCalendar aria-hidden="true" /><span>Task: {taskName}</span></div>}
			{tab.projectId && <div className="tab-hover-row"><LuFolder aria-hidden="true" /><span>{project?.name || "Workspace unavailable"}</span></div>}
			{tab.projectId && project?.root_path && <div className="tab-hover-row tab-hover-path"><LuFolder aria-hidden="true" /><span>{project.root_path}</span></div>}
			<div className="tab-hover-row"><LuMessageCircle aria-hidden="true" /><span>{kind}</span></div>
			{isChat && (status || tab.unreadResponse) && <div className="tab-hover-row"><LuActivity aria-hidden="true" /><span>{[status, tab.unreadResponse && "Unread response"].filter(Boolean).join(" · ")}</span></div>}
		</div>
	);
}

export default function TabBar({ projects = [] }) {
  const hibernatedTabs = useSyncExternalStore(subscribeHibernatedTabs, getHibernatedTabs);
  const isHibernated = tab => hibernatedTabs.has(tab.id) && ["idle", "error"].includes(tab.status) && tab.id !== activeTabId;
	const { tabs, activeTabId, activateTab, closeTab, closeAllTabs, cycleTab, openTab, activeTab, moveTab, utilityPage, openUtility } =
		useTabs();
	const [taskNames, setTaskNames] = useState({});
    const sessionKey = tabs.map(tab => tab.sessionId).filter(Boolean).join('|');
    useEffect(() => {
      let cancelled = false;
      const api = window.api?.scheduledTasks;
      const refresh = async () => {
        if (!api?.history) return;
        const entries = await Promise.all(sessionKey.split('|').filter(Boolean).map(async sessionId => {
          const result = await api.history({sessionId, limit: 1});
          const run = result.runs?.[0];
          if (!run) return [sessionId, null];
          const task = await api.get(run.taskId).catch(() => null);
          return [sessionId, task?.name || run.taskSnapshot?.name || 'Deleted task'];
        }));
        if (!cancelled) setTaskNames(Object.fromEntries(entries));
      };
      void refresh().catch(console.error);
      const off = api?.onEvent?.(() => { void refresh().catch(console.error); });
      return () => { cancelled = true; off?.(); };
    }, [sessionKey]);
	const tabButtons = useRef(new Map());
	const tabBar = useRef(null);
	useEffect(() => {
		const element = tabBar.current;
		const handleWheel = (event) => {
			// Keep native horizontal gestures; map a regular mouse wheel to tabs.
			if (event.ctrlKey || event.shiftKey || event.deltaX !== 0) return;
			const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientWidth : 1;
			const previous = element.scrollLeft;
			element.scrollLeft += event.deltaY * unit;
			if (element.scrollLeft !== previous) event.preventDefault();
		};
		element.addEventListener("wheel", handleWheel, { passive: false });
		return () => element.removeEventListener("wheel", handleWheel);
	}, []);
	// Drag-to-reorder (browser-style). The dragged tab id lives in a ref so
	// drop math always sees it; dragId/dropIndex state only drives visuals.
	// The + button is never draggable and never a drop slot past the end, so
	// tabs reorder among themselves and the + stays pinned last.
	const dragIdRef = useRef(null);
	const [dragId, setDragId] = useState(null);
	const [dropIndex, setDropIndex] = useState(null);
	// Insertion slot (0..tabs.length) for a pointer x: before the tab whose
	// midpoint the pointer passes, or the end slot (after the last tab, still
	// before the + button) for gutters and the + button itself.
	const indicatorForEvent = (event) => {
		const tabEl = event.target?.closest?.("[data-tab-index]");
		if (!tabEl) return tabs.length;
		const rect = tabEl.getBoundingClientRect();
		const index = Number(tabEl.dataset.tabIndex);
		return event.clientX < rect.left + rect.width / 2 ? index : index + 1;
	};
	const endDrag = () => {
		dragIdRef.current = null;
		setDragId(null);
		setDropIndex(null);
	};
	const focusShortcutTab = useRef(false);
	useEffect(() => {
		if (!focusShortcutTab.current) return;
		focusShortcutTab.current = false;
		tabButtons.current.get(activeTabId)?.focus();
	}, [activeTabId, tabs]);
	useEffect(() => {
		const handleKeyDown = (event) => {
			if (event.defaultPrevented) return;
			if (event.target.closest?.('dialog[open], [role="dialog"], [aria-modal="true"]')) return;
			const tabIndex = getNumberedTabIndex(event);
            if (tabIndex !== null) {
                const target = tabs[tabIndex];
                if (!target) return;
                event.preventDefault();
                if (event.repeat) return;
                activateTab(target.id);
                tabButtons.current.get(target.id)?.focus();
                return;
            }
			const shortcut = getTabShortcut(event);
			if (!shortcut) return;

			event.preventDefault();
			if (event.repeat) return;
			if ((shortcut === "previous" || shortcut === "next") && tabs.length < 2 && !utilityPage) return;
			focusShortcutTab.current = true;
			if (shortcut === "new") openTab(activeTab?.modelId || "", null);
			else if (shortcut === "new-workspace") { if (activeTab?.projectId && !utilityPage) openTab(activeTab.modelId || "", activeTab.projectId); }
			else if (shortcut === "close") { if (!utilityPage) closeTab(activeTabId); }
			else if (shortcut === "close-all") { if (!utilityPage) closeAllTabs(); }
			else cycleTab(shortcut === "previous" ? -1 : 1);
		};
		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [activeTab?.projectId, activeTab?.modelId, activeTabId, tabs, activateTab, openTab, closeTab, closeAllTabs, cycleTab, utilityPage]);
	return (
        <div className="app-tabbar material-tabbar sk-toolbar flex h-8 shrink-0 min-w-0">
          <div id="titlebar-left-controls" className="titlebar-panel-controls" />
          <div className="app-tabbar-utilities flex shrink-0 items-center border-r border-[var(--border)] px-2" aria-label="App pages">
            <SelectField
              aria-label="App pages"
              value={utilityPage || ""}
              placeholder="Pages"
              iconOnly
              bareTrigger
              className="app-pages-select"
              tooltip="App pages"
              menuMinWidth={180}
              items={[
                { value: "calendar", label: "Calendar", icon: <LuCalendar size={15} /> },
                { value: "tasks", label: "Tasks", icon: <LuCalendar size={15} /> },
                { value: "engine", label: "Engine", icon: <LuServer size={15} /> },
                { value: "models", label: "Models", icon: <LuBox size={15} /> },
              ]}
              onChange={event => openUtility(event.target.value)}
            />
          </div>
		<nav
			ref={tabBar}
			aria-label="Chat tabs"
			className="app-tab-strip material-tabbar sk-toolbar flex h-full min-w-0 flex-1 items-center gap-1 overflow-x-auto px-2"
			onDragOver={(event) => {
				if (dragIdRef.current == null) return;
				event.preventDefault();
				event.dataTransfer.dropEffect = "move";
				const next = indicatorForEvent(event);
				setDropIndex((prev) => (prev === next ? prev : next));
			}}
			onDrop={(event) => {
				event.preventDefault();
				const dragged = dragIdRef.current;
				const from = tabs.findIndex((tab) => tab.id === dragged);
				endDrag();
				if (from < 0) return;
				let to = indicatorForEvent(event);
				// Removing the dragged tab shifts later slots down by one.
				if (from < to) to -= 1;
				if (to !== from) moveTab(from, to);
			}}
			onDragEnd={endDrag}
			onDragLeave={(event) => {
				if (event.relatedTarget && event.currentTarget.contains(event.relatedTarget)) return;
				setDropIndex(null);
			}}
		>
			{tabs.map((tab, index) => {
				const title = getTabTitle(tab, projects);
				return (
				<React.Fragment key={tab.id}>
					{dropIndex === index && (
						<div
							aria-hidden="true"
							className="h-6 w-[2px] shrink-0 self-center ui-radius-round bg-[var(--accent)]"
						/>
					)}
				<div
					data-tab-id={tab.id}
					data-tab-index={index}
					data-active={tab.id === activeTabId && !utilityPage}
					data-hibernated={isHibernated(tab)}
					data-dragging={dragId === tab.id}
					draggable
                    onClick={() => activateTab(tab.id)}
					onDragStart={(event) => {
						dragIdRef.current = tab.id;
						setDragId(tab.id);
						event.dataTransfer.effectAllowed = "move";
						try {
							event.dataTransfer.setData("text/plain", tab.id);
						} catch {
							/* setData is required by some browsers; failures still drag. */
						}
					}}
					className="app-page-tab group flex max-w-48 min-w-32 cursor-grab items-center gap-2 px-2 py-1 text-xs select-none active:cursor-grabbing"
					onAuxClick={(event) => {
						if (event.button === 1) {
							event.preventDefault();
							closeTab(tab.id);
						}
					}}
				>
					<Tooltip
						delay={0}
						content={<TabTooltip hibernated={isHibernated(tab)} tab={tab} projects={projects} taskName={taskNames[tab.sessionId]} />}
						placement="bottom"
					>
						<button
							type="button"
							ref={(element) => {
								if (element) tabButtons.current.set(tab.id, element);
								else tabButtons.current.delete(tab.id);
							}}
							aria-label={isHibernated(tab) ? `${title} · Hibernating · Click to wake` : undefined}
							aria-current={tab.id === activeTabId && !utilityPage ? "page" : undefined}
							className="material-tab-label flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer"
						>
							{(() => {
								if (tab.status === "awaiting_approval") {
									return (
										<PiWarning
											className="size-3 shrink-0 text-[var(--error)] animate-pulse"
											aria-label="Needs attention"
										/>
									);
								}
								if (tab.unreadResponse) return <LuCircle className="size-3 shrink-0 text-[var(--accent)]" aria-label="Unread response" />;
								const tabType = getTabTypeIcon(tab);
								const { Icon, label } = tabType;
								return (
									<Icon
										className="size-3 shrink-0"
										aria-label={tab.status === 'waiting_commands' ? 'Waiting for command; resumes automatically' : tab.status === 'generating' ? `${label} · Working` : label}
									/>
								);
							})()}
							<span className={`truncate ${tab.status === "generating" ? "agent-processing-text" : ""}`}>{title}</span>
						</button>
					</Tooltip>
          <Tooltip content={`Close ${title}`} placement="bottom">
					<button
						type="button"
						onClick={(event) => { event.stopPropagation(); closeTab(tab.id); }}
						aria-label={`Close ${title}`}
						className="material-tab-close shrink-0 p-1 cursor-pointer"
					>
						<LuX />
					</button>
          </Tooltip>
				</div>
				</React.Fragment>
			);
			})}
			{dropIndex === tabs.length && tabs.length > 0 && (
				<div
					aria-hidden="true"
					className="h-6 w-[2px] shrink-0 self-center ui-radius-round bg-[var(--accent)]"
				/>
			)}
				<button
					type="button"
					onClick={() => openTab(activeTab?.modelId || "")}
					aria-label="New chat tab"
					className="app-new-tab ui-secondary-button material-control sk-button size-7 shrink-0 cursor-pointer"
				>
					✦
				</button>
		</nav>
        </div>
	);
}

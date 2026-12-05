import { useActiveEffect } from "../context/ViewActivity.jsx";
import React, { useMemo, useRef, useState, useEffect, useLayoutEffect } from "react";
import { FiSearch, FiRotateCcw, FiRotateCw } from "react-icons/fi";
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { syntaxTheme } from "../lib/syntaxTheme.mjs";
import "./workspaceFileEditor.css";
import FileSelectionMenu from "./FileSelectionMenu.jsx";
import ChatFindBar from "./chat/ChatFindBar.jsx";

const button =
	"ui-secondary-button material-control sk-button ui-radius-control flex h-7 items-center justify-center gap-1 px-2 disabled:opacity-40 disabled:cursor-not-allowed";

// Keep find navigation and toolbar updates from tokenizing the entire file again.
const HighlightedCode = React.memo(function HighlightedCode({ text, language, wrap }) {
	return (
		<SyntaxHighlighter
			language={language}
			style={syntaxTheme}
			showLineNumbers
			wrapLines
			wrapLongLines={wrap}
			lineProps={(line) => ({
                "data-workspace-line": line,
				style: {
					display: "block",
					position: "relative",
					paddingLeft: "4em",
					minHeight: "18px",
					whiteSpace: wrap ? "pre-wrap" : "pre",
					overflowWrap: wrap ? "anywhere" : "normal",
				},
			})}
			lineNumberStyle={{
				position: "absolute",
				left: 0,
				top: 0,
				width: "3em",
				minWidth: "3em",
				paddingRight: "1em",
				color: "var(--code-muted)",
				userSelect: "none",
			}}
			customStyle={{
				margin: 0,
				padding: "16px",
				background: "transparent",
				fontSize: "12px",
				lineHeight: "18px",
				fontFamily: "var(--font-mono)",
				overflow: "visible",
				width: wrap ? "100%" : "max-content",
				minWidth: "100%",
				tabSize: 4,
			}}
			codeTagProps={{ style: { font: "inherit" } }}
		>
			{text + (text.endsWith("\n") || !text ? " " : "")}
		</SyntaxHighlighter>
	);
});
const MarkdownPreview = React.memo(function MarkdownPreview({ text }) {
	return <div className="assistant-markdown file-markdown-preview">
		<ReactMarkdown skipHtml remarkPlugins={[remarkGfm]} components={{
			table: ({ children }) => <div className="assistant-table-scroll"><table className="assistant-table">{children}</table></div>,
			pre: ({ children }) => <div className="file-markdown-code">{children}</div>,
			code: ({ className, children, node, ...props }) => {
				const language = /language-([\w-]+)/.exec(className || "")?.[1];
				if (!language && !String(children).includes("\n")) return <code className={className} {...props}>{children}</code>;
				return <SyntaxHighlighter language={language || "text"} style={syntaxTheme}
					customStyle={{ margin: 0, background: "var(--code-bg)", fontSize: "12px" }}>
					{String(children).replace(/\n$/, "")}
				</SyntaxHighlighter>;
			},
			a: ({ node, ...props }) => <a {...props} target="_blank" rel="noopener noreferrer" />,
		}}>{text}</ReactMarkdown>
	</div>;
});
const MAX_FIND_MATCHES = 500;
const HISTORY_BUDGET = 4 * 1024 * 1024;
function retainHistory(entries) {
	let size = 0;
	let start = entries.length;
	while (start > 0 && entries.length - start < 100) {
		const next = (entries[start - 1].text ?? entries[start - 1]).length * 2;
		if (size + next > HISTORY_BUDGET) break;
		size += next;
		start--;
	}
	return entries.slice(start);
}

export default function WorkspaceFileEditor({
	projectId,
	path,
	content,
	truncated,
	editMode = false,
	markdownPreview = false,
	onExitPreview,
	wrap,
	drafts,
	language = "text",
	onAddToChat,
	searchLocation,
}) {
	const key = JSON.stringify([projectId, path]);
	const [history, setHistory] = useState(
		() => drafts.current[key]?.history || { past: [], text: content, future: [] },
	);
	const [saved, setSaved] = useState(() => drafts.current[key]?.saved ?? content);
	const [editing, setEditing] = useState(editMode);
	const [finding, setFinding] = useState(false);
	const [query, setQuery] = useState("");
	const [active, setActive] = useState(0);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState("");
	const root = useRef(null);
	const editor = useRef(null);
	const surface = useRef(null);
	const paint = useRef(null);
	const selection = useRef({ start: 0, end: 0, direction: "none", top: 0, left: 0 });
	const pendingSelection = useRef(null);
	const scrollPosition = useRef({ top: 0, left: 0 });
    useEffect(() => {
        if (!searchLocation) return;
        const line = Math.max(1, searchLocation.line);
        if (editing && editor.current) {
            const lines = history.text.split("\n");
            const offset = lines.slice(0, line - 1).reduce((sum, text) => sum + text.length + 1, 0) + searchLocation.column - 1;
            editor.current.focus();
            editor.current.setSelectionRange(offset, offset + searchLocation.length);
            editor.current.scrollTop = Math.max(0, (line - 1) * 18 - editor.current.clientHeight / 2);
            syncScroll();
        } else {
            const target = surface.current?.querySelector(`[data-workspace-line="${line}"]`);
            if (target && surface.current) {
                const root = surface.current;
                root.scrollTop += target.getBoundingClientRect().top - root.getBoundingClientRect().top - root.clientHeight / 2;
                const animation = target.animate([{ backgroundColor: "var(--accent)" }, { backgroundColor: "transparent" }], { duration: 1800 });
                return () => animation.cancel();
            }
        }
    }, [searchLocation, editing]);

	const lastFindNavigation = useRef(null);
	const dirty = history.text !== saved;
	useEffect(() => {
		// Only unsaved work needs to survive file switches. Browsing clean files
		// must not grow a permanent cache of file contents and undo snapshots.
		if (dirty) drafts.current[key] = { history, saved, dirty };
		else delete drafts.current[key];
	}, [history, saved, dirty, key, drafts]);
	const matches = useMemo(() => {
		const needle = query.trim().toLowerCase();
		if (!finding || !needle) return [];
		const source = history.text.toLowerCase();
		const result = [];
		for (
			let pos = source.indexOf(needle);
			pos !== -1 && result.length < MAX_FIND_MATCHES;
			pos = source.indexOf(needle, pos + needle.length)
		)
			result.push(pos);
		return result;
	}, [history.text, query, finding]);
	useEffect(() => {
		setActive(0);
	}, [query, history.text]);
	useEffect(() => {
		const root = paint.current;
		if (markdownPreview || !root || !CSS.highlights || !finding || !matches.length) return;
		const ranges = [];
		const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
			acceptNode: (node) =>
				node.parentElement.closest(".react-syntax-highlighter-line-number")
					? NodeFilter.FILTER_REJECT
					: NodeFilter.FILTER_ACCEPT,
		});
		const nodes = [];
		let offset = 0;
		while (walker.nextNode()) {
			const node = walker.currentNode;
			nodes.push({ node, start: offset });
			offset += node.length;
		}
		let firstIndex = 0;
		let lastIndex = 0;
		for (const start of matches) {
			const end = start + query.trim().length;
			while (
				firstIndex < nodes.length &&
				nodes[firstIndex].start + nodes[firstIndex].node.length <= start
			)
				firstIndex++;
			lastIndex = Math.max(firstIndex, lastIndex);
			while (lastIndex < nodes.length && nodes[lastIndex].start + nodes[lastIndex].node.length < end)
				lastIndex++;
			const first = nodes[firstIndex];
			const last = nodes[lastIndex];
			if (!first || !last) continue;
			const range = new Range();
			range.setStart(first.node, start - first.start);
			range.setEnd(last.node, end - last.start);
			ranges.push(range);
		}
		// Each editor owns its highlights, including when multiple chats are mounted.
		const id =
			root.dataset.highlightId || (root.dataset.highlightId = `file-find-${crypto.randomUUID()}`);
		const style = document.createElement("style");
		style.textContent = `::highlight(${id}) { background: var(--accent); color: var(--bg-primary); } ::highlight(${id}-active) { background: var(--warning, #e7ad44); color: var(--bg-primary); }`;
		document.head.append(style);
		CSS.highlights.set(id, new Highlight(...ranges));
		CSS.highlights.set(id + "-active", new Highlight(...(ranges[active] ? [ranges[active]] : [])));
		const range = ranges[active];
		const previous = lastFindNavigation.current;
		const navigate =
			!previous ||
			previous.matches !== matches ||
			previous.active !== active ||
			previous.finding !== finding;
		lastFindNavigation.current = { matches, active, finding };
		if (range && navigate) {
			const scroll = editing ? editor.current : surface.current;
			const rect = range.getBoundingClientRect();
			const bounds = scroll.getBoundingClientRect();
			scroll.scrollTop += rect.top - bounds.top - scroll.clientHeight / 2;
			if (!wrap) scroll.scrollLeft += rect.left - bounds.left - scroll.clientWidth / 2;
			if (editing) {
				editor.current.setSelectionRange(matches[active], matches[active] + query.trim().length);
				syncScroll();
			}
		}
		return () => {
			CSS.highlights.delete(id);
			CSS.highlights.delete(id + "-active");
			style.remove();
		};
	}, [matches, active, finding, query, editing, history.text, language, wrap, markdownPreview]);
	function syncScroll() {
		if (paint.current && editor.current) {
			paint.current.style.transform = `translate(${-editor.current.scrollLeft}px, ${-editor.current.scrollTop}px)`;
		}
	}

	useLayoutEffect(() => {
		const node = editor.current;
		if (!editing || !node) {
			paint.current.style.transform = "";
			paint.current.style.width = "";
			surface.current.scrollTop = scrollPosition.current.top;
			surface.current.scrollLeft = scrollPosition.current.left;
			return;
		}
		// Preview scrolls the surface; Edit scrolls the transparent input.
		// Only one may scroll at a time or their offsets would be applied twice.
		surface.current.scrollTop = 0;
		surface.current.scrollLeft = 0;
		node.scrollTop = scrollPosition.current.top;
		node.scrollLeft = scrollPosition.current.left;
		const resize = () => {
			paint.current.style.width = `${node.clientWidth}px`;
			syncScroll();
		};
		const observer = new ResizeObserver(resize);
		observer.observe(node);
		resize();
		return () => observer.disconnect();
	}, [editing]);
	useLayoutEffect(() => {
		if (editMode === editing) return;
		const node = editing ? editor.current : surface.current;
		if (node) scrollPosition.current = { top: node.scrollTop, left: node.scrollLeft };
		setEditing(editMode);
	}, [editMode, editing]);

	function captureSelection() {
		const node = editor.current;
		if (!node) return;
		selection.current = { start: node.selectionStart, end: node.selectionEnd,
			direction: node.selectionDirection, top: node.scrollTop, left: node.scrollLeft };
		const line = node.value.slice(0, node.selectionStart).split("\n").length;
		const root = paint.current;
		root?.querySelector(".file-active-line")?.classList.remove("file-active-line");
		root?.querySelector(`[data-workspace-line="${line}"]`)?.classList.add("file-active-line");
	}
	useLayoutEffect(() => {
		const node = editor.current;
		const restore = pendingSelection.current;
		if (node && restore) {
			pendingSelection.current = null;
			node.focus({ preventScroll: true });
			node.setSelectionRange(restore.start, restore.end, restore.direction);
			node.scrollTop = restore.top;
			node.scrollLeft = restore.left;
			syncScroll();
		}
		captureSelection();
	}, [history.text, editing]);
	function moveHistory(direction) {
		const source = direction === "undo" ? history.past : history.future;
		if (!source.length) return;
		const entry = direction === "undo" ? source.at(-1) : source[0];
		const snapshot = { text: history.text, ...selection.current };
		pendingSelection.current = typeof entry === "string" ? selection.current : entry;
		setHistory(direction === "undo"
			? { past: history.past.slice(0, -1), text: entry.text ?? entry, future: [snapshot, ...history.future] }
			: { past: retainHistory([...history.past, snapshot]), text: entry.text ?? entry, future: history.future.slice(1) });
	}
	function undo() { moveHistory("undo"); }
	function redo() { moveHistory("redo"); }
	function closeFind() {
		setFinding(false);
		editor.current?.focus({ preventScroll: true });
	}
	async function save() {
		if (!dirty || saving || truncated) return;
		setSaving(true);
		setError("");
		const text = history.text;
		try {
			await window.api.writeWorkspaceFile(projectId, path, text, saved);
			setSaved(text);
		} catch (error) {
			setError(error.message);
		} finally {
			setSaving(false);
		}
	}
	useActiveEffect(() => {
        const onKey = event => {
            if (!root.current?.getClientRects().length || event.defaultPrevented) return;
            if (event.target.closest?.('dialog[open], [role="dialog"], [aria-modal="true"]')) return;
            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
                event.preventDefault(); find();
            } else if (event.key === "Escape" && finding) {
                event.preventDefault(); closeFind();
            }
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [finding, onExitPreview]);
	function find() {
		onExitPreview?.();
		setFinding(true);
	}
	return (
		<div
			className="relative flex min-h-0 min-w-0 w-full flex-1 flex-col"
			data-file-editor
			ref={root}
			onKeyDown={(event) => {
				if (event.key === "Escape" && finding) {
					event.preventDefault();
					event.stopPropagation();
					closeFind();
					return;
				}
				if (!(event.ctrlKey || event.metaKey)) return;
				const key = event.key.toLowerCase();
				if (["f", "s", "z", "y"].includes(key)) {
					event.preventDefault();
					event.stopPropagation();
					if (key === "f") find();
					else if (key === "s") save();
					else if (key === "y" || event.shiftKey) redo();
					else undo();
				}
			}}
		>
			{editing && <div className="file-editor-toolbar-anchor shrink-0 flow-root">
			<div className="ui-control-tray file-editor-toolbar shrink-0 flex-wrap items-center text-xs">
				<div role="group" aria-label="Edit history" className="flex items-center gap-1">
					<button
						className={button}
						aria-label="Undo file edit"
						disabled={!history.past.length || truncated}
						onClick={undo}
					>
						<FiRotateCcw />
					</button>
					<button
						className={button}
						aria-label="Redo file edit"
						disabled={!history.future.length || truncated}
						onClick={redo}
					>
						<FiRotateCw />
					</button>
				</div>
				<button
					className={button}
					aria-label="Find in file"
					onClick={find}
				>
					<FiSearch />
				</button>
				{finding && matches.length === MAX_FIND_MATCHES && (
					<span className="text-[var(--text-muted)]">First 500 matches</span>
				)}
				<span
					role="status"
					className="text-[var(--text-muted)]"
				>
					{truncated
						? "Partial file · read only"
						: saving
							? "Saving…"
							: dirty
								? "Unsaved changes · Ctrl+S to save"
								: "Saved"}
				</span>
			</div>
			</div>}
			<FileSelectionMenu
				paint={paint}
				editor={editor}
				editing={editing}
				text={history.text}
				path={path}
				dirty={dirty}
				onAddToChat={markdownPreview ? undefined : onAddToChat}
			/>
			{error && (
				<p
					role="alert"
					className="px-3 py-2 text-xs text-[var(--danger)]"
				>
					{error}
				</p>
			)}
			<div className="relative flex min-h-0 flex-1 flex-col">
				{finding && !markdownPreview && (
					<ChatFindBar
						label="Find in file"
						className="ui-control-tray editor-find-bar"
						query={query}
						onQueryChange={setQuery}
						active={active}
						total={matches.length}
						onPrev={() => setActive((i) => (i - 1 + matches.length) % matches.length)}
						onNext={() => setActive((i) => (i + 1) % matches.length)}
						onClose={closeFind}
					/>
				)}
				<div
					ref={surface}
					className={`file-code-surface ${markdownPreview ? "is-markdown-preview" : ""} ${editing ? "is-editing" : ""} ${wrap ? "is-wrapped" : ""}`}
				>
					<div
						ref={paint}
						className="file-code-paint"
						style={markdownPreview ? { display: "none" } : undefined}
						aria-hidden={editing || undefined}
					>
						<HighlightedCode
							text={history.text}
							language={language}
							wrap={wrap}
						/>
					</div>
					{markdownPreview && <MarkdownPreview text={history.text} />}
					{editing && (
						<textarea
							ref={editor}
							aria-label={`Edit ${path}`}
							readOnly={truncated}
							spellCheck={false}
							wrap={wrap ? "soft" : "off"}
							value={history.text}
							onSelect={captureSelection}
							onBeforeInput={captureSelection}
							onScroll={() => { syncScroll(); captureSelection(); }}
							onChange={(event) => {
								const text = event.target.value;
								setHistory((h) => ({
									past: retainHistory([...h.past, { text: h.text, ...selection.current }]),
									text,
									future: [],
								}));
							}}
							className="file-code-input"
						/>
					)}
				</div>
			</div>
		</div>
	);
}

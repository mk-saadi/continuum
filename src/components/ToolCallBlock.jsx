import Tooltip from "./Tooltip.jsx";
import SavedToolRule from './SavedToolRule';
import React, { useEffect, useId, useRef, useState } from 'react';
import { FiChevronRight, FiTool } from 'react-icons/fi';
import { PrismAsync as SyntaxHighlighter } from 'react-syntax-highlighter';
import FileBrowserWidget from './FileBrowserWidget';
import { isDirectoryTool, parseDirectoryListing } from '../lib/directoryListing.mjs';
import { toolDisplayName, toolKind } from '../lib/executionEvents.mjs';
import { TOOL_DISPLAY_LIMIT } from '../lib/toolDisplay.mjs';
import SubagentTranscriptModal from './chat/SubagentTranscriptModal.jsx';
import SubagentLimitBadge from './chat/SubagentLimitBadge.jsx';
import { useRowUiState } from "../hooks/useRowUiState.js";
import ToolImagePreview from './chat/ToolImagePreview.jsx';

import lspLabels from '../lib/lspToolLabels.json';

const SUBAGENT_TOOL_NAMES = new Set(['delegate_task', 'spawn_sub_agent', 'extract_web_page_data']);

const codeTheme = {
  'pre[class*="language-"]': { background: 'transparent', color: 'var(--code-text)' },
  'code[class*="language-"]': { color: 'var(--code-text)' },
  property: { color: 'var(--code-key)' },
  string: { color: 'var(--code-string)' },
  number: { color: 'var(--code-literal)' },
  boolean: { color: 'var(--code-literal)' },
  null: { color: 'var(--code-literal)' },
  punctuation: { color: 'var(--code-muted)' },
};

function formatValue(value, fallback) {
  if (value === undefined) return { text: fallback, language: 'text' };
  if (typeof value === 'string') {
    if (value.length > TOOL_DISPLAY_LIMIT) return { text: `${value.slice(0, TOOL_DISPLAY_LIMIT)}\n… [truncated in chat]`, language: 'text' };
    try { return { text: JSON.stringify(JSON.parse(value), null, 2), language: 'json' }; }
    catch { return { text: value, language: 'text' }; }
  }
  const text = JSON.stringify(value, null, 2);
  return { text: text.length > TOOL_DISPLAY_LIMIT ? `${text.slice(0, TOOL_DISPLAY_LIMIT)}\n… [truncated in chat]` : text, language: 'json' };
}

function CodeSection({ title, value }) {
  return (
    <section className="min-w-0 space-y-1.5" aria-label={title}>
      <h4 className="font-medium text-[var(--text-secondary)]">{title}</h4>
      <div className="overflow-hidden ui-radius-control border border-[var(--code-border)] bg-[var(--code-bg)]">
        <SyntaxHighlighter language={value.language} style={codeTheme}
          customStyle={{ margin: 0, padding: '12px', background: 'transparent', fontSize: '12px', maxHeight: '320px', overflow: 'auto', fontFamily: 'var(--font-mono)' }}>
          {value.text}
        </SyntaxHighlighter>
      </div>
    </section>
  );
}

const ToolCallBlock = React.memo(function ToolCallBlock({ step }) {
  const detailsId = useId();
  const previewId = useId();
  const imageRead = toolKind(step) === "read" && step.status === "complete" && !step.error &&
    Array.isArray(step.toolImages) && step.toolImages.length > 0;
  const [imageExpanded, setImageExpanded] = useRowUiState(step.id != null ? `tool:${step.id}:image-expanded` : null, false);
  const [userExpanded, setUserExpanded] = useState(null);
  const preparing = step.status === 'preparing';
  const streamRef = useRef(null);
  useEffect(() => {
    if (preparing && streamRef.current) streamRef.current.scrollTop = streamRef.current.scrollHeight;
  }, [preparing, step.streamingArguments]);
  const running = preparing || step.status === 'running' || step.status === 'pending';
  // Follow execution status until the user explicitly chooses a view.
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const showTranscript = SUBAGENT_TOOL_NAMES.has(step.toolName) && typeof step.childSessionId === "string" && !!step.childSessionId;
  const lspLabel = lspLabels[step.toolName];
  let lspResult = step.result;
  if (lspLabel && typeof lspResult === 'string') { try { lspResult = JSON.parse(lspResult); } catch {} }
  const lspSummary = lspLabel ? [step.args?.path ?? step.args?.query, lspResult?.state ?? lspResult?.error?.code, lspResult?.returnedCount != null ? `${lspResult.returnedCount} results` : null, step.durationMs != null ? `${Math.round(step.durationMs)} ms` : null].filter(Boolean).join(' · ') : null;
  const directory = step.status === 'complete' && !step.error && isDirectoryTool(step.toolName);
  const expanded = imageRead ? imageExpanded : userExpanded ?? running;
  const listing = expanded && directory ? parseDirectoryListing(step.result, step.args) : null;
  const args = expanded && !imageRead ? formatValue(step.args ?? step.streamingArguments, 'No arguments') : null;
  const result = expanded && !imageRead ? formatValue(Object.hasOwn(step, 'result') ? step.result : step.error, running ? 'Waiting for result…' : 'No result') : null;
  const preview = value => {
    // Never stringify an entire nested result just to draw a one-line label.
    if (Array.isArray(value)) return value.length + ' items';
    if (value && typeof value === 'object') {
      return Object.keys(value).slice(0, 4).map(key => {
        const field = value[key];
        return typeof field === 'object' ? key : key + ': ' + String(field).slice(0, 60);
      }).join(', ').slice(0, 180);
    }
    const text = String(value ?? '');
    return text.slice(0, 180).replace(/\s+/g, ' ') + (text.length > 180 ? '…' : '');
  };
  return (
    <div aria-label="Tool executions" className="material-chat-detail sk-list min-w-0 overflow-hidden ui-radius-control text-xs">
      <SavedToolRule rule={step.savedRule} />
      <button type="button" aria-expanded={expanded} aria-controls={imageRead ? previewId : detailsId}
        onClick={() => imageRead ? setImageExpanded(!expanded) : setUserExpanded(!expanded)}
        className="flex w-full min-w-0 cursor-pointer items-center gap-2 px-3 py-2 text-left focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
        <FiChevronRight aria-hidden="true" className={`shrink-0 transition-transform ${expanded ? 'rotate-90' : ''}`} />
        <FiTool aria-hidden="true" className="shrink-0 text-[var(--accent)]" />
        <Tooltip content={step.toolName}><strong className="min-w-0 truncate text-[var(--accent-bright)]">{lspLabel ? `${lspLabel} (${step.toolName})` : toolDisplayName(step) || 'Tool'}</strong></Tooltip>
        <span className={`shrink-0 ${step.status === 'error' ? 'text-[var(--error)]' : 'text-[var(--text-muted)]'}`}>
          {preparing ? 'Preparing…' : running ? 'Executing…' : step.status}
        </span>
        {step.serverName && !["native", "playwright-native"].includes(step.serverName) && <Tooltip content={step.serverName}><span className="ml-auto max-w-[45%] truncate ui-radius-control border border-[var(--subtle-border)] bg-[var(--input)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]">{step.serverName}</span></Tooltip>}
      </button>
      {!expanded && !imageRead && <div className="flex min-w-0 gap-3 px-3 pb-2 pl-9 text-[var(--text-muted)]">
        <span className="min-w-0 flex-1 truncate"><span className="font-medium">Arguments:</span> {preview(step.args)}</span>
        <span className="min-w-0 flex-1 truncate"><span className="font-medium">Result:</span> {lspLabel ? lspSummary : preview(step.result ?? step.error)}</span>
      </div>}
      <div id={previewId} hidden={!expanded}>
        {expanded && <ToolImagePreview images={step.toolImages} compact={imageRead} />}
      </div>
      <div id={detailsId} hidden={imageRead || !expanded} className="space-y-3 border-t border-[var(--subtle-border)] p-3">
      {expanded && !imageRead && <>
      {showTranscript && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setTranscriptOpen(true)}
            className="cursor-pointer ui-radius-control border border-[var(--code-border)] bg-[var(--code-bg)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
          >
            Show sub-agent activity
          </button>
          <SubagentLimitBadge childSessionId={step.childSessionId} />
        </div>
      )}
        {expanded && preparing && <section aria-label="Streaming arguments">
          <p className="mb-2 text-[var(--text-muted)]">Preparing {step.toolName}… · {(step.streamingArguments || '').length.toLocaleString()} characters</p>
          <pre ref={streamRef} className="max-h-80 overflow-auto whitespace-pre-wrap break-words ui-radius-control bg-[var(--code-bg)] p-3 font-mono text-[var(--code-text)]">{step.streamingArguments || 'Waiting for arguments…'}</pre>
        </section>}
        {expanded && !preparing && <><CodeSection title="Arguments" value={args} />{listing
          ? <FileBrowserWidget items={listing.items} notice={listing.notice} />
          : <CodeSection title="Result" value={result} />}</>}

        {step.error && <p className="break-words text-[var(--error)]">{step.error}</p>}
      </>}
      </div>

      {transcriptOpen && showTranscript && (
        <SubagentTranscriptModal
          childSessionId={step.childSessionId}
          task={typeof step.args?.task === "string" ? step.args.task : typeof step.args?.task_description === "string" ? step.args.task_description : typeof step.args?.query === "string" ? step.args.query : ""}
          onClose={() => setTranscriptOpen(false)}
        />
      )}
    </div>
  );
});

export default ToolCallBlock;

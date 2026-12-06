import Tooltip from "../../Tooltip.jsx";
import React, { useEffect, useMemo, useState } from 'react';
import { formatUsd } from '../../../lib/costFormat.mjs';
import {
  costValue,
  coverageLabel,
  sourceLabel,
  tokenValue,
} from './usageDashboardFormat.mjs';
import { SelectField } from '../../FormControls';
import { SettingsButton, SettingsMessage } from '../SettingsSection';

const GROUPS = [
  { id: 'chat', label: 'Conversation' },
  { id: 'workspace', label: 'Workspace' },
  { id: 'agent', label: 'Main agent / subagent' },
  { id: 'provider', label: 'Provider' },
  { id: 'model', label: 'Model' },
];

const PAGE_SIZE = 25;
const ATTRIBUTION_PAGE_SIZE = 10;

function recordCost(row) {
  if (row.providerFamily === 'local') return '—';
  if (typeof row.cost_total !== 'number') return '—';
  return `${formatUsd(row.cost_total)}${row.cost_completeness === 'partial' ? ' (partial)' : ''}`;
}

export default function AttributionView({ filters, refreshToken = 0 }) {
  const [groupBy, setGroupBy] = useState('chat');
  const [attributionPaging, setAttributionPaging] = useState({ scope: '', page: 0 });
  const [attribution, setAttribution] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [recordsOpen, setRecordsOpen] = useState(false);
  const [records, setRecords] = useState(null);
  const [recordsError, setRecordsError] = useState('');
  const [recordsLoading, setRecordsLoading] = useState(false);
  const [page, setPage] = useState(0);
  const filterKey = useMemo(() => JSON.stringify(filters), [filters]);

  const attributionScope = `${filterKey}:${groupBy}`;
  const currentPage = attributionPaging.scope === attributionScope ? attributionPaging.page : 0;
  const setAttributionPage = page => setAttributionPaging({ scope: attributionScope, page });

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    window.api.getSpendingAttribution({ ...filters, groupBy, limit: ATTRIBUTION_PAGE_SIZE, offset: currentPage * ATTRIBUTION_PAGE_SIZE }).then(value => {
      if (!active) return;
      const lastPage = Math.max(0, Math.ceil(value.total / ATTRIBUTION_PAGE_SIZE) - 1);
      if (currentPage > lastPage) {
        setAttributionPaging({ scope: attributionScope, page: lastPage });
      } else {
        setAttribution(value);
      }
    }).catch(cause => { if (active) setError(cause.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [filterKey, groupBy, refreshToken, currentPage]);

  useEffect(() => {
    setPage(0);
  }, [filterKey, groupBy]);

  useEffect(() => {
    if (!recordsOpen) return undefined;
    let active = true;
    setRecordsLoading(true);
    setRecordsError('');
    window.api.getSpendingRecords({ ...filters, limit: PAGE_SIZE, offset: page * PAGE_SIZE }).then(value => {
      if (active) setRecords(value);
    }).catch(cause => { if (active) setRecordsError(cause.message); })
      .finally(() => { if (active) setRecordsLoading(false); });
    return () => { active = false; };
  }, [filterKey, recordsOpen, page, refreshToken]);

  const rows = attribution?.rows ?? [];
  const total = attribution?.total ?? 0;
  const attributionPageCount = Math.max(1, Math.ceil(total / ATTRIBUTION_PAGE_SIZE));
  const visibleRows = rows;
  return (
    <div className="space-y-3">
      <section className="material-panel sk-panel p-3" aria-labelledby="usage-attribution-title">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h3 id="usage-attribution-title" className="text-xs font-semibold">Where usage originated</h3>
            <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-muted)]">Sub-agent cost is attributed to its parent conversation and counted once.</p>
          </div>
          <SelectField className="w-48" label="Group by" value={groupBy} onChange={event => setGroupBy(event.target.value)}>
            {GROUPS.map(group => <option key={group.id} value={group.id}>{group.label}</option>)}
          </SelectField>
        </div>
        <SettingsMessage>{error}</SettingsMessage>
        {loading && !attribution ? <p role="status" className="mt-3 text-[11px] text-[var(--text-muted)]">Loading attribution…</p> : rows.length === 0 ? (
          <p className="mt-3 material-empty sk-empty material-fill sk-fill p-6 text-center text-[11px] text-[var(--text-muted)]">No usage to attribute for this selection.</p>
        ) : (
          <div className="material-flat sk-list mt-3 overflow-x-auto p-2" aria-busy={loading}>
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border)] text-[var(--text-muted)]">
                  <th scope="col" className="py-2 pr-3 font-medium">Name</th>
                  <th scope="col" className="py-2 pr-3 text-right font-medium">Turns</th>
                  <th scope="col" className="py-2 pr-3 text-right font-medium">Tokens</th>
                  <th scope="col" className="py-2 pr-3 text-right font-medium">Estimated</th>
                  <th scope="col" className="py-2 pr-3 text-right font-medium">Reported</th>
                  <th scope="col" className="py-2 pr-3 text-right font-medium">Total priced</th>
                  <th scope="col" className="py-2 font-medium">Coverage</th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map(row => {
                  const local = row.providerFamily === 'local';
                  return (
                    <tr key={row.key} className="border-b border-[var(--border)]/60">
                      <Tooltip content={row.label}><td className="max-w-64 truncate py-2 pr-3">{row.label}</td></Tooltip>
                      <td className="py-2 pr-3 text-right tabular-nums">{row.turns ?? 0}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{tokenValue(row.totalTokens, row.totalTokensCoverage, { local })}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{costValue(row.estimatedSpend, row.costCoverage, { local })}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{costValue(row.providerReportedSpend, row.providerReportedCoverage, { local })}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{costValue(row.combinedSpend, row.costCoverage, { local })}</td>
                      <td className="py-2">{coverageLabel(row.costCoverage)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {rows.length > 0 && (
          <nav aria-label="Usage attribution pagination" className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
            <span aria-live="polite">{currentPage * 10 + 1}–{currentPage * ATTRIBUTION_PAGE_SIZE + rows.length} of {total}</span>
            <div className="flex items-center gap-2">
              <SettingsButton disabled={currentPage === 0 || loading} onClick={() => setAttributionPage(currentPage - 1)}>Previous</SettingsButton>
              <span>Page {currentPage + 1} of {attributionPageCount}</span>
              <SettingsButton disabled={currentPage + 1 >= attributionPageCount || loading} onClick={() => setAttributionPage(currentPage + 1)}>Next</SettingsButton>
            </div>
          </nav>
        )}
        <p className="mt-3 text-[11px] text-[var(--text-muted)]">
          Missing or unknowable ownership is grouped as “Unattributed”. Deleted or renamed chats and workspaces keep their recorded IDs in the label; no relationship is guessed.
        </p>
      </section>

      <section className="material-panel sk-panel p-3" aria-labelledby="usage-records-title">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 id="usage-records-title" className="text-xs font-semibold">Detailed usage records</h3>
            <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-muted)]">One row per parent turn or completed sub-agent run. Message content is never loaded.</p>
          </div>
          <SettingsButton type="button" onClick={() => setRecordsOpen(open => !open)} aria-expanded={recordsOpen}>
            {recordsOpen ? 'Hide records' : 'Show records'}
          </SettingsButton>
        </div>
        {recordsOpen ? <div className="mt-3">
          <SettingsMessage>{recordsError}</SettingsMessage>
          {recordsLoading && !records ? <p role="status" className="text-[11px] text-[var(--text-muted)]">Loading records…</p> : null}
          {records ? <>
            <div className="material-flat sk-list h-[400px] overflow-auto p-2" aria-busy={recordsLoading}>
              <table className="w-full min-w-[860px] text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--border)] text-[var(--text-muted)]">
                    <th scope="col" className="py-2 pr-3 font-medium">Time (UTC)</th>
                    <th scope="col" className="py-2 pr-3 font-medium">Kind</th>
                    <th scope="col" className="py-2 pr-3 font-medium">Conversation</th>
                    <th scope="col" className="py-2 pr-3 font-medium">Workspace</th>
                    <th scope="col" className="py-2 pr-3 font-medium">Provider</th>
                    <th scope="col" className="py-2 pr-3 font-medium">Model</th>
                    <th scope="col" className="py-2 pr-3 text-right font-medium">Tokens</th>
                    <th scope="col" className="py-2 pr-3 text-right font-medium">Cost</th>
                    <th scope="col" className="py-2 font-medium">Source</th>
                  </tr>
                </thead>
                <tbody>
                  {records.rows.map((row, index) => (
                    <tr key={`${row.kind}:${row.occurred_at}:${index}`} className="border-b border-[var(--border)]/60">
                      <td className="whitespace-nowrap py-2 pr-3 tabular-nums">{row.occurred_at ? `${row.occurred_at.slice(0, 16).replace('T', ' ')}Z` : '—'}</td>
                      <td className="py-2 pr-3">{row.kind === 'subagent' ? 'Subagent' : 'Turn'}</td>
                      <Tooltip content={row.chatLabel}><td className="max-w-40 truncate py-2 pr-3">{row.chatLabel}</td></Tooltip>
                      <Tooltip content={row.workspaceLabel}><td className="max-w-40 truncate py-2 pr-3">{row.workspaceLabel}</td></Tooltip>
                      <td className="py-2 pr-3">{row.providerLabel}</td>
                      <Tooltip content={row.modelLabel}><td className="max-w-40 truncate py-2 pr-3">{row.modelLabel}</td></Tooltip>
                      <td className="py-2 pr-3 text-right tabular-nums">{typeof row.total_tokens === 'number' ? row.total_tokens.toLocaleString() : '—'}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{recordCost(row)}</td>
                      <td className="py-2">{sourceLabel(row.cost_source)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
              <span>Showing {records.rows.length === 0 ? 0 : records.offset + 1}–{records.offset + records.rows.length} of {records.total}.</span>
              <span className="flex gap-2">
                <SettingsButton type="button" disabled={page === 0 || recordsLoading} onClick={() => setPage(value => Math.max(0, value - 1))}>Previous</SettingsButton>
                <SettingsButton type="button" disabled={!records.hasMore || recordsLoading} onClick={() => setPage(value => value + 1)}>Next</SettingsButton>
              </span>
            </div>
          </> : null}
        </div> : null}
      </section>
    </div>
  );
}

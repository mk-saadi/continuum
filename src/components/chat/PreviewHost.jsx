import { resolveLocalPreviewTarget } from '../../lib/localPreviewTarget.mjs';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FiCopy, FiExternalLink, FiPlus, FiX } from 'react-icons/fi';
import PreviewModal from './PreviewModal.jsx';
import Tooltip from '../Tooltip.jsx';
import HtmlPreview from './HtmlPreview.jsx';

const control = 'ui-secondary-button material-control sk-button material-fill sk-fill';
const api = () => window.memoryPalace;

export default function PreviewHost() {
	const [tabs, setTabs] = useState([]);
	const [selected, select] = useState(null);
	const [adding, setAdding] = useState(false);
	const [url, setUrl] = useState('http://localhost:5173');
	const [notice, setNotice] = useState('');
	const tabsRef = useRef(tabs);
	tabsRef.current = tabs;
	const selectedRef = useRef(selected);
	selectedRef.current = selected;
	const layout = useRef(null);
	const liveIds = useRef(new Set());
	const lastPresentation = useRef(null);
	const active = tabs.find(tab => tab.id === selected);
	const update = useCallback(change => setTabs(items => items.map(tab => tab.id === change.id ? { ...tab, ...change } : tab)), []);
	const open = useCallback(async input => {
		if (liveIds.current.size >= 12) { setNotice('Close a preview tab before opening another (maximum 12).'); return; }
		const id = crypto.randomUUID();
		const tab = { ...input, id, label: input.kind === 'html' ? 'HTML preview' : 'Local project', token: crypto.randomUUID(), revision: 0, loading: input.kind !== 'html' };
		liveIds.current.add(id);
		setTabs(items => [...items, tab]); select(id); setAdding(false); setNotice('');
		if (input.kind === 'html') return;
		try {
			if (!api()?.createViewerTab) throw new Error('Localhost previews require the Continuum desktop app.');
			const target = input.commandId || input.duplicateOf ? input : await resolveLocalPreviewTarget(input.url, input.sessionId, api());
			if (!liveIds.current.has(id)) return;
			const result = input.duplicateOf ? await api().viewerTabAction({ id: input.duplicateOf, action: 'duplicate', newId: id }) : await api().createViewerTab({ id, sessionId: target.sessionId, url: target.url, commandId: target.commandId, destination: target.destination });
			if (!liveIds.current.has(id)) { api().closeViewerTab(id).catch(() => {}); return; }
			update({ ...result, nativeReady: true });
		} catch (error) { update({ id, error: error.message, loading: false }); }
	}, [update]);

	useEffect(() => {
		const request = event => open(event.detail);
		const invalidateLayout = () => { lastPresentation.current = null; };
		window.addEventListener('resize', invalidateLayout);
		window.addEventListener('continuum:open-preview', request);
		const offChange = api()?.onViewerChanged?.(update);
		const offEscape = api()?.onViewerEscape?.(({ id }) => {
			if (id === selectedRef.current) window.dispatchEvent(new Event('continuum:viewer-escape'));
		});
		return () => {
			window.removeEventListener('resize', invalidateLayout); window.removeEventListener('continuum:open-preview', request); offChange?.(); offEscape?.();
			liveIds.current.clear();
			for (const tab of tabsRef.current) if (tab.kind !== 'html') api()?.closeViewerTab?.(tab.id).catch(() => {});
		};
	}, [open, update]);

	const present = useCallback((bounds, resizing) => {
		layout.current = { bounds, resizing };
		const tab = tabsRef.current.find(item => item.id === selectedRef.current);
		// Resize the native surface in place: detaching it interrupts pointer capture.
		const input = { id: tab?.kind === 'local' && tab.nativeReady && !tab.error ? tab.id : null, bounds, suspended: adding || !!notice };
		const key = JSON.stringify(input);
		if (lastPresentation.current === key) return;
		lastPresentation.current = key;
		api()?.presentViewerTab?.(input)?.catch(error => { lastPresentation.current = null; setNotice(error.message); });
	}, [adding, notice]);
	useEffect(() => { if (layout.current) present(layout.current.bounds, layout.current.resizing); }, [selected, active?.error, active?.loading, active?.nativeReady, present]);
	const closeTab = id => {
		liveIds.current.delete(id);
		const tab = tabsRef.current.find(item => item.id === id);
		if (tab?.kind === 'local') api()?.closeViewerTab?.(id).catch(() => {});
		const remaining = tabsRef.current.filter(item => item.id !== id);
		setTabs(remaining);
		if (selected === id) select(remaining.at(-1)?.id || null);
	};
	const closeAll = () => {
		liveIds.current.clear();
		for (const tab of tabsRef.current) if (tab.kind === 'local') api()?.closeViewerTab?.(tab.id).catch(() => {});
		lastPresentation.current = null;
		setTabs([]); select(null); setAdding(false); setNotice('');
	};
	const action = async action => {
		if (!active) return;
		setNotice('');
		if (active.kind === 'html') {
			if (action === 'reload') update({ id: active.id, revision: active.revision + 1 });
			if (action === 'duplicate') open({ kind: 'html', code: active.code, sessionId: active.sessionId });
			return;
		}
		if (action === 'duplicate') { open({ kind: 'local', url: active.url, sessionId: active.sessionId, commandId: active.commandId, duplicateOf: active.id }); return; }
		try { update(await api().viewerTabAction({ id: active.id, action })); }
		catch (error) { setNotice(error.message); }
	};
	if (!tabs.length) return null;
	return <PreviewModal title={active?.kind === 'html' ? 'HTML preview' : 'Project preview'} onClose={closeAll}
		onReload={() => action('reload')} onFullView={() => { setAdding(false); setNotice(''); }} escapeToken={active?.token} onSurfaceChange={present}
		toolbar={<>
			<Tooltip content="Open localhost URL in a new tab"><button type="button" className={control} aria-label="New localhost tab" onClick={() => { setAdding(value => !value); setUrl(active?.url || 'http://localhost:5173'); }}><FiPlus /></button></Tooltip>
			<Tooltip content="Duplicate tab"><button type="button" className={control} aria-label="Duplicate preview tab" onClick={() => action('duplicate')}><FiCopy /></button></Tooltip>
			{active?.kind === 'local' && <Tooltip content="Open in desktop browser"><button type="button" className={control} aria-label="Open preview in browser" onClick={() => action('browser')}><FiExternalLink /></button></Tooltip>}
		</>}
		tabs={tabs.length > 1 ? <div role="tablist" aria-label="Open previews">{tabs.map(tab => <div key={tab.id} className={`continuum-preview-tab ui-secondary-button${tab.id === selected ? ' is-selected' : ''}`}>
			<Tooltip content={tab.url || tab.label}><button role="tab" type="button" aria-selected={tab.id === selected} aria-controls={`preview-${tab.id}`} id={`tab-${tab.id}`} tabIndex={tab.id === selected ? 0 : -1}
				onClick={() => select(tab.id)} onKeyDown={event => {
					if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
					event.preventDefault(); const index = tabs.findIndex(item => item.id === tab.id);
					const next = event.key === 'Home' ? tabs[0] : event.key === 'End' ? tabs.at(-1) : tabs[(index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
					select(next.id); document.getElementById(`tab-${next.id}`)?.focus();
				}} className="continuum-preview-tab-label">{tab.title || tab.label}</button></Tooltip>
			<Tooltip content="Close tab"><button type="button" aria-label={`Close tab ${tab.title || tab.label}`} onClick={() => closeTab(tab.id)}><FiX /></button></Tooltip>
		</div>)}</div> : null}>
		<div className="continuum-preview-pages">
			{adding && <form className="material-panel sk-panel continuum-preview-url" onSubmit={event => { event.preventDefault(); open({ kind: 'local', url, sessionId: active?.sessionId }); }}>
				<label htmlFor="preview-url">Localhost URL</label><input id="preview-url" className="material-well" value={url} onChange={event => setUrl(event.target.value)} placeholder="http://localhost:3000" autoFocus />
				<button type="submit" className={control}>Open</button><button type="button" className={control} onClick={() => setAdding(false)}>Cancel</button>
			</form>}
			{notice && <p role="alert" className="continuum-preview-notice">{notice}</p>}
			{tabs.map(tab => <div key={tab.id} id={`preview-${tab.id}`} role="tabpanel" aria-labelledby={tabs.length > 1 ? `tab-${tab.id}` : undefined}
				hidden={tab.id !== selected} className="continuum-preview-page">
				{tab.kind === 'html' ? <HtmlPreview code={tab.code} token={tab.token} revision={tab.revision} title={tab.label} active={tab.id === selected} /> : tab.error ? <p role="alert">{tab.error}</p> : <p role="status">{tab.loading ? 'Loading project…' : tab.url}</p>}
			</div>)}
		</div>
	</PreviewModal>;
}

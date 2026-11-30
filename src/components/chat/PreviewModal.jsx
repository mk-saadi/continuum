import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FiMaximize2, FiMinimize2, FiRefreshCw, FiX } from 'react-icons/fi';
import Tooltip from '../Tooltip.jsx';
import './previewModal.css';

// Viewer shell owns sizing and presentation, independently of the runner.
// Future server previews can supply their own isolated surface here. Server
// launch, authorization and browser handoff belong in a main-process adapter.
export default function PreviewModal({ title, onClose, onReload, children, escapeToken, toolbar, tabs, onSurfaceChange, onFullView }) {
	const dialog = useRef(null);
	const surface = useRef(null);
	const [fullView, setFullView] = useState(false);
	const [size, setSize] = useState(null);
	const drag = useRef(null);
	const [resizing, setResizing] = useState(false);
	const resize = (width, height) => setSize(previous => {
		const next = { width: Math.max(Math.min(320, innerWidth), Math.min(innerWidth, width)), height: Math.max(Math.min(240, innerHeight), Math.min(innerHeight, height)) };
		return previous?.width === next.width && previous?.height === next.height ? previous : next;
	});
	const fullViewRef = useRef(false);
	fullViewRef.current = fullView;
	const closeRef = useRef(onClose);
	const tokenRef = useRef(escapeToken);
	tokenRef.current = escapeToken;
	const layoutRef = useRef(onSurfaceChange);
	layoutRef.current = onSurfaceChange;
	closeRef.current = onClose;

	useEffect(() => {
		const previousFocus = document.activeElement;
		const element = dialog.current;
		// Keep initial focus off toolbar actions; Tab still reaches the controls.
		element.showModal();
		element.focus({ preventScroll: true });
		const escape = () => {
			if (fullViewRef.current) setFullView(false);
			else closeRef.current();
		};
		const cancel = event => { event.preventDefault(); escape(); };
		const message = event => {
			const frame = surface.current?.querySelector('iframe[data-preview-active="true"]') || surface.current?.querySelector('iframe');
			if (tokenRef.current && event.source === frame?.contentWindow &&
				event.data?.type === 'preview:escape' && event.data?.token === tokenRef.current) escape();
		};
		element.addEventListener('cancel', cancel);
		window.addEventListener('message', message);
		window.addEventListener('continuum:viewer-escape', escape);
		return () => {
			element.removeEventListener('cancel', cancel);
			window.removeEventListener('message', message);
			window.removeEventListener('continuum:viewer-escape', escape);
			element.close();
			previousFocus?.focus?.();
		};
	}, []);

	// Native view detachment can interrupt pointer capture. Finish from the
	// owner window as well, including cancelled drags.
	useEffect(() => {
		if (!resizing) return;
		const finish = () => { drag.current = null; setResizing(false); };
		window.addEventListener('pointerup', finish, true);
		window.addEventListener('mouseup', finish, true);
		window.addEventListener('pointercancel', finish, true);
		const move = event => {
			if (!event.buttons) { finish(); return; }
			if (drag.current) resize(drag.current.width + event.clientX - drag.current.x, drag.current.height + event.clientY - drag.current.y);
		};
		window.addEventListener('pointermove', move, true);
		return () => {
			window.removeEventListener('pointerup', finish, true);
			window.removeEventListener('mouseup', finish, true);
			window.removeEventListener('pointercancel', finish, true);
			window.removeEventListener('pointermove', move, true);
		};
	}, [resizing]);

	useEffect(() => {
		let frame;
		const report = () => {
			const bounds = surface.current?.getBoundingClientRect();
			if (bounds) layoutRef.current?.({ x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height }, resizing);
		};
		const update = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(report); };
		update();
		const observer = new ResizeObserver(update);
		observer.observe(surface.current);
		window.addEventListener('resize', update);
		return () => { cancelAnimationFrame(frame); observer.disconnect(); window.removeEventListener('resize', update); };
	}, [fullView, resizing, !!tabs, onSurfaceChange]);

	return createPortal(
		<dialog ref={dialog} tabIndex={-1} autoFocus className={`material-dialog sk-window sk-dialog sk-surface-floating continuum-preview-modal${fullView ? ' is-full-view' : ''}${resizing ? ' is-resizing' : ''}`}
			aria-label={title} aria-modal="true" style={!fullView && size ? { width: size.width, height: size.height } : undefined}>
			<header className="material-header sk-window-header sk-texture-grain continuum-preview-toolbar">
				{tabs ? <nav className="continuum-preview-tabs" aria-label="Preview tabs">{tabs}</nav> : <span>{title}</span>}
				{toolbar}
				<Tooltip content="Reload preview"><button type="button" className="ui-secondary-button material-control sk-button material-fill sk-fill" onClick={onReload} aria-label="Reload preview"><FiRefreshCw aria-hidden="true" /></button></Tooltip>
				<Tooltip content={fullView ? "Restore preview size" : "Fill app viewport · Escape to return"}><button type="button" className="ui-secondary-button material-control sk-button material-fill sk-fill" onClick={() => { if (!fullView) onFullView?.(); setFullView(value => !value); }} aria-label={fullView ? "Restore preview size" : "Fill app viewport"}>{fullView ? <FiMinimize2 aria-hidden="true" /> : <FiMaximize2 aria-hidden="true" />}</button></Tooltip>
				<Tooltip content="Close preview"><button type="button" className="ui-secondary-button material-control sk-button material-fill sk-fill" onClick={onClose} aria-label="Close preview"><FiX aria-hidden="true" /></button></Tooltip>
			</header>
			<div ref={surface} className="continuum-preview-surface">{children}</div>
			<footer className="material-footer sk-window-footer continuum-preview-footer">Drag the bottom-right corner to resize · Full view: Escape to return</footer>
			{!fullView && <button type="button" className="continuum-preview-resize" aria-label="Resize preview"
				onPointerDown={event => {
					event.preventDefault();
					setResizing(true);
					const bounds = dialog.current.getBoundingClientRect();
					drag.current = { x: event.clientX, y: event.clientY, width: bounds.width, height: bounds.height };
					event.currentTarget.setPointerCapture(event.pointerId);
				}}
					onPointerUp={() => { drag.current = null; setResizing(false); }}
				onKeyDown={event => {
					if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
					event.preventDefault();
					const bounds = dialog.current.getBoundingClientRect();
					resize(bounds.width + (event.key === 'ArrowRight' ? 20 : event.key === 'ArrowLeft' ? -20 : 0), bounds.height + (event.key === 'ArrowDown' ? 20 : event.key === 'ArrowUp' ? -20 : 0));
				}}>◢</button>}
		</dialog>, document.body,
	);
}

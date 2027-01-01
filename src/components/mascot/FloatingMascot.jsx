import { observeStatus } from '../../hooks/companionStatus';
import { hudCard, renderHud } from '../../lib/mascotHud.mjs';
import '../../main/companion/panel.css';
import { useComposerAnchor } from './useComposerAnchor';
import { useMascotGreeting } from './useMascotGreeting';
import { createPortal } from 'react-dom';
import { useMascotLayer } from './useMascotLayer';
import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
    getMascotSettings, subscribeMascotSettings, initializeMascotSettings,
    updateMascotSettings, DEFAULT_MASCOT_SETTINGS,
} from '../../lib/mascotStore.mjs';
import { getMascotActivity, subscribeMascotActivity, shouldSleep } from '../../lib/mascotActivity.mjs';
import { getWelcomeMascotVisible, subscribeWelcomeMascot } from '../../lib/mascotPresentation.mjs';
import { point, normalized, mascotInsets } from '../../lib/mascotGeometry.mjs';
import { useModalActions } from '../../context/UIStateContext.jsx';
import MascotArtwork from './MascotArtwork';
import { label } from './catalog';

const reducedQuery = '(prefers-reduced-motion: reduce)';
const readMotionPreference = () => window.matchMedia(reducedQuery).matches;
const subscribeMotionPreference = notify => {
    const media = window.matchMedia(reducedQuery);
    media.addEventListener('change', notify);
    return () => media.removeEventListener('change', notify);
};
export function useReducedAnimation(mode) {
    const system = useSyncExternalStore(subscribeMotionPreference, readMotionPreference);
    return mode === 'reduced' || (mode === 'system' && system);
}

function StatusHud({tab, activity, color, reduced, position, size, viewport}) {
    const host = useRef(null);
    const [status, setStatus] = useState({});
    const id = tab?.sessionId;
    useEffect(() => {
        if (id) return observeStatus(id, setStatus, {reminders:false});
    }, [id]);
    useLayoutEffect(() => {
        const card = hudCard({...status, busy:activity.busy, approval:tab?.status === 'awaiting_approval'},
            tab?.title || 'Continuum');
        if (activity.id === 'attention' && tab?.status !== 'awaiting_approval') {
            card.tag = 'WAIT';
            card.label = 'Waiting for input…';
        }
        return renderHud(host.current,card);
    }, [status, activity, tab?.title, tab?.status]);
    const width = Math.min(302, viewport.width);
    const center = position.x + size / 2;
    const left = Math.max(0, Math.min(center - width / 2, viewport.width - width));
    const below = position.y < 140 && position.y + size / 2 < viewport.height / 2;
    return <div ref={host} role="status" className={`mascot-hud${below ? ' below' : ''}${reduced ? ' reduced' : ''}`}
        style={{position:'absolute', width, left:left-position.x, [below ? 'top' : 'bottom']:size,
            '--anchor':Math.max(24,Math.min(width-24,center-left))+'px', '--face':color}} />;
}

export default function FloatingMascot({tab}) {
    const { settings, ready } = useSyncExternalStore(subscribeMascotSettings, getMascotSettings);
    const activity = useSyncExternalStore(subscribeMascotActivity, getMascotActivity);
    const [viewport, setViewport] = useState(() => ({ width: innerWidth, height: innerHeight }));
    const [visible, setVisible] = useState(!document.hidden);
    const [asleep, setAsleep] = useState(false);
    const [menu, setMenu] = useState(false);
    const [pinned, setPinned] = useState(false);
    const [hover, setHover] = useState(false);
    const [moving, setMoving] = useState(false);
    const [color, setColor] = useState();
    function toggleHud() {
        setHover(false);
        setPinned(value => !value);
    }
    const node = useRef(null);
    const drag = useRef(null);
    const artwork = useRef(null);
    const location = useRef(null);
    const lastActivity = useRef(Date.now());
    const actions = useModalActions();
    const {host: layer, modalOpen, previewOpen} = useMascotLayer();
    const welcomeVisible = useSyncExternalStore(subscribeWelcomeMascot, getWelcomeMascotVisible);
    const showFloating = ready && settings.enabled && visible && !previewOpen && (!welcomeVisible || modalOpen);
    const reduced = useReducedAnimation(settings.animation);
    const size = Math.max(1, Math.min(settings.size, viewport.width, viewport.height));

    const restingState = asleep && !activity.busy && activity.state === 'idle' ? 'sleepy' : activity.state;
    const insets = settings.glassSphere ? undefined : mascotInsets(size, settings.shape);
    const anchor = useComposerAnchor(settings.positionMode === 'composer');
    const position = anchor
        ? point(normalized({x:anchor.x - size / 2,y:anchor.y - size / 2}, viewport, size, insets), viewport, size, insets)
        : point(settings.position, viewport, size, insets);

    useEffect(() => { initializeMascotSettings(); }, []);
    useEffect(() => {
        const resize = () => setViewport({ width: innerWidth, height: innerHeight });
        const visibility = () => setVisible(!document.hidden);
        window.addEventListener('resize', resize);
        document.addEventListener('visibilitychange', visibility);
        return () => {
            window.removeEventListener('resize', resize);
            document.removeEventListener('visibilitychange', visibility);
        };
    }, []);
    useEffect(() => {
        lastActivity.current = Date.now();
        setAsleep(false);
    }, [activity]);
    useEffect(() => {
        if (!settings.enabled || !visible) return;
        const wake = () => { lastActivity.current = Date.now(); setAsleep(false); };
        window.addEventListener('pointerdown', wake);
        window.addEventListener('keydown', wake);
        const timer = setInterval(() => {
            setAsleep(shouldSleep(activity, Date.now() - lastActivity.current, settings.sleep));
        }, 1000);
        return () => {
            clearInterval(timer);
            window.removeEventListener('pointerdown', wake);
            window.removeEventListener('keydown', wake);
        };
    }, [activity, settings.sleep, settings.enabled, visible]);

    useEffect(() => {
        if (!showFloating) { setMenu(false); setHover(false); setMoving(false); }
    }, [showFloating]);
    useEffect(() => {
        if (!menu || !showFloating) return;
        const outside = event => {
            if (!node.current?.contains(event.target)) setMenu(false);
        };
        const escape = event => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            event.stopPropagation();
            setMenu(false);
        };
        const blur = () => setMenu(false);
        document.addEventListener('pointerdown', outside, true);
        document.addEventListener('focusin', outside, true);
        document.addEventListener('keydown', escape, true);
        window.addEventListener('blur', blur);
        return () => {
            document.removeEventListener('pointerdown', outside, true);
            document.removeEventListener('focusin', outside, true);
            document.removeEventListener('keydown', escape, true);
            window.removeEventListener('blur', blur);
        };
    }, [menu, showFloating]);

    // Pointer moves update only this DOM node. Chat never subscribes to position.
    function place(position) {
        location.current = position;
        if (node.current) node.current.style.transform = `translate3d(${position.x}px,${position.y}px,0)`;
    }
    useEffect(() => { place(position); }, [position.x, position.y]);

    function startDrag(event) {
        if (event.button !== 0) return;
        if (menu) { setMenu(false); return; }
        event.currentTarget.setPointerCapture(event.pointerId);
        const rect = event.currentTarget.getBoundingClientRect();
        if (!settings.locked) artwork.current?.beginDrag((event.clientX - rect.left) * 300 / size - 150,
            (event.clientY - rect.top) * 300 / size - 150);
        drag.current = {
            id: event.pointerId, x: event.clientX, y: event.clientY,
            origin: location.current || position, moved: false,
        };
    }
    function moveDrag(event) {
        const current = drag.current;
        if (!current || settings.locked || current.id !== event.pointerId) return;
        const dx = event.clientX - current.x, dy = event.clientY - current.y;
        if (!current.moved && Math.hypot(dx, dy) < 5) return;
        if (!current.moved) setMoving(true);
        current.moved = true;
        const next = point(normalized({ x: current.origin.x + dx, y: current.origin.y + dy }, viewport, size, insets), viewport, size, insets);
        const previous = location.current || current.origin;
        artwork.current?.moveDrag((next.x - previous.x) * 300 / size, (next.y - previous.y) * 300 / size);
        place(next);
    }
    function finishDrag(event, cancelled = false) {
        const current = drag.current;
        if (!current || event.pointerId !== current.id) return;
        drag.current = null;
        artwork.current?.endDrag();
        setMoving(false);
        if (cancelled) place(position);
        else if (current.moved) updateMascotSettings({ positionMode: 'custom', position: normalized(location.current, viewport, size, insets) });
        else toggleHud();
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    }
    function reposition(event) {
        if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) { event.preventDefault(); setMenu(open => !open); return; }
        if (settings.locked || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
        event.preventDefault();
        const currentPosition = location.current || position;
        const step = event.shiftKey ? 32 : 8;
        updateMascotSettings({ positionMode: 'custom', position: normalized({
            x: currentPosition.x + (event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0),
            y: currentPosition.y + (event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0),
        }, viewport, size, insets) });
    }

    const {state, onPointerEnter: greet, onPointerLeave: leaveGreeting, onPointerCancel: cancelGreeting} = useMascotGreeting(activity, showFloating, restingState);
    if (!showFloating) return null;
    return createPortal(
        <div ref={node} className="continuum-mascot"
            style={{ position: 'fixed', left: 0, top: 0, width: size, height: size, zIndex: 1, pointerEvents: 'none',
                transform: `translate3d(${position.x}px,${position.y}px,0)`, userSelect: 'none' }}>
            {(pinned || hover) && !menu && !moving && <StatusHud key={tab?.sessionId} tab={tab} activity={activity}
                color={color} reduced={reduced} position={position} size={size} viewport={viewport} />}
            <button type="button"
                aria-label={`Continuum mascot: ${label(state)}. ${settings.locked ? 'Position locked.' : 'Drag or use arrow keys to move.'}`}
                aria-expanded={menu} aria-pressed={pinned}
                onClick={event => { if (event.detail === 0) toggleHud(); }}
                onPointerEnter={event => { greet(event); if (event.pointerType !== 'touch') setHover(true); }}
                onPointerLeave={() => { leaveGreeting(); setHover(false); }} onPointerDown={startDrag} onPointerMove={moveDrag}
                onPointerUp={finishDrag} onPointerCancel={event => { cancelGreeting(); setHover(false); finishDrag(event, true); }} onKeyDown={reposition}
                onContextMenu={event => { event.preventDefault(); setMenu(open => !open); }}
                style={{ display: 'block', width: '100%', height: size, padding: 0, border: 0,
                    background: 'transparent', pointerEvents: 'auto', WebkitAppRegion: 'no-drag', touchAction: 'none', cursor: settings.locked ? 'pointer' : 'grab' }}>
                <MascotArtwork onFaceColor={setColor} ref={artwork} {...settings} state={state} reduced={reduced} />
            </button>
            {menu && (
                <div role="group" aria-label="Mascot actions" onContextMenu={event => { event.preventDefault(); setMenu(false); }} style={{ position: 'absolute',
                    top: Math.max(8 - (location.current?.y ?? position.y), Math.min(size / 2, viewport.height - 144 - (location.current?.y ?? position.y))),
                    left: (location.current?.x ?? position.x) < 168 - size ? Math.max(0, 8 - (location.current?.x ?? position.x)) : undefined,
                    right: (location.current?.x ?? position.x) < 168 - size ? undefined : Math.max(0, (location.current?.x ?? position.x) + size - viewport.width + 8),
                    width: Math.min(168, viewport.width - 16), maxHeight: viewport.height - 16, overflowY: 'auto', padding: 8, borderRadius: "var(--ui-radius-control)",
                    background: 'var(--surface-raised)', color: 'var(--text-primary)',
                    boxShadow: '0 4px 20px #0006', pointerEvents: 'auto', WebkitAppRegion: 'no-drag', display: 'grid', gap: 8 }}>
                    <button onClick={() => { setMenu(false); actions?.openSettings('mascot'); }}>Mascot settings</button>
                    <button onClick={() => { updateMascotSettings({ positionMode: DEFAULT_MASCOT_SETTINGS.positionMode, position: DEFAULT_MASCOT_SETTINGS.position }); setMenu(false); }}>Reset position</button>
                    <button onClick={() => { setMenu(false); updateMascotSettings({ enabled: false }); }}>Hide mascot</button>
                </div>
            )}
        </div>, layer
    );
}

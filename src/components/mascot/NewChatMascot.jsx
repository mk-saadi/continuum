import { useComposerGaze } from './useComposerGaze';
import React, { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { getMascotSettings, subscribeMascotSettings, initializeMascotSettings } from '../../lib/mascotStore.mjs';
import { getMascotActivity, subscribeMascotActivity } from '../../lib/mascotActivity.mjs';
import { useViewActive } from '../../context/ViewActivity.jsx';
import { registerWelcomeMascot } from '../../lib/mascotPresentation.mjs';
import MascotArtwork from './MascotArtwork';
import { useReducedAnimation } from './FloatingMascot';
import { useMascotGreeting } from './useMascotGreeting';
import { label } from './catalog';

// The welcome illustration is independent of the floating companion's enable switch.
export default function NewChatMascot() {
    const root = useRef(null), artwork = useRef(null);
    const {settings, ready} = useSyncExternalStore(subscribeMascotSettings, getMascotSettings);
    const activity = useSyncExternalStore(subscribeMascotActivity, getMascotActivity);
    const active = useViewActive();
    useLayoutEffect(() => active && ready ? registerWelcomeMascot() : undefined, [active, ready]);
    useComposerGaze(root, artwork, active && ready);
    const reduced = useReducedAnimation(settings.animation);
    const greeting = useMascotGreeting(activity, ready && active);
    useEffect(() => { initializeMascotSettings(); }, []);
    return <div ref={root} className="casual-empty-mascot" data-new-chat-mascot=""
        role="img" aria-label={`Continuum mascot: ${label(greeting.state)}`}
        onPointerEnter={greeting.onPointerEnter} onPointerLeave={greeting.onPointerLeave} onPointerCancel={greeting.onPointerCancel}
        style={{width:settings.size,height:settings.size,maxWidth:'100%'}}>
        {ready && <MascotArtwork ref={artwork} {...settings} state={greeting.state} reduced={reduced} />}
    </div>;
}

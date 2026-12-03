import React, { useEffect, useRef } from 'react';
import { createParticleMascot } from '../../lib/particleMascot.mjs';

export default function MascotArtwork({ state = 'idle', reduced = false, hue = 0,
    shape = 'circle', particleStyle = 'dot', particleCount = 900, eyeSize = 100, shade = 'original' }) {
    const canvas = useRef(null), renderer = useRef(null);
    const options = useRef(null);
    options.current = { state, reduced, hue, shape, particleStyle, particleCount, eyeSize, shade };
    useEffect(() => {
        renderer.current = createParticleMascot(canvas.current, options.current);
        return () => { renderer.current?.dispose(); renderer.current = null; };
    }, []);
    useEffect(() => { renderer.current?.update(options.current); },
        [state, reduced, hue, shape, particleStyle, particleCount, eyeSize, shade]);
    return <canvas ref={canvas} aria-hidden="true" className="mascot-particle-canvas"
        style={{ display: 'block', width: '100%', height: '100%', pointerEvents: 'none' }} />;
}

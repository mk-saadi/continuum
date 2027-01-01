import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { createParticleMascot } from '../../lib/particleMascot.mjs';

import { mascotTheme, hudColors } from '../../lib/mascotSphere.mjs';

const MascotArtwork = forwardRef(function MascotArtwork({ state = 'idle', reduced = false, colorMode = 'expression',
    glassSphere = false, glassMode = 'black', shape = 'cat', depth = 65, particleStyle = 'dot', particleCount = 500, eyeSize = 100, shade = 'original', onHudColors }, ref) {
    const canvas = useRef(null), renderer = useRef(null);
    useImperativeHandle(ref, () => ({
        beginDrag: (x, y) => renderer.current?.beginDrag(x, y),
        moveDrag: (dx, dy) => renderer.current?.moveDrag(dx, dy),
        endDrag: () => renderer.current?.endDrag(),
        setGazeTarget: target => renderer.current?.setGazeTarget(target),
    }), []);
    const [theme, setTheme] = useState(() => mascotTheme(colorMode, glassMode));
    useEffect(() => {
        const refresh = () => {
            const next = mascotTheme(colorMode, glassMode);
            setTheme(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
        };
        refresh();
        if (colorMode !== 'theme' && glassMode !== 'theme') return;
        const observer = new MutationObserver(refresh);
        observer.observe(document.documentElement, {attributes:true,
            attributeFilter:['data-theme','data-theme-mode','data-appearance','style','class']});
        return () => observer.disconnect();
    }, [colorMode, glassMode]);
    const options = useRef(null);
    options.current = { state, reduced, colorMode, ...theme, glassSphere, shape, depth, particleStyle, particleCount, eyeSize, shade };
    useEffect(() => {
        renderer.current = createParticleMascot(canvas.current, options.current);
        return () => { renderer.current?.dispose(); renderer.current = null; };
    }, []);
    useEffect(() => {
        renderer.current?.update(options.current);
        onHudColors?.(hudColors(renderer.current?.faceRgb, theme.glassPalette));
    },
        [onHudColors, state, reduced, colorMode, theme, glassSphere, shape, depth, particleStyle, particleCount, eyeSize, shade]);
    return <canvas ref={canvas} aria-hidden="true" className="mascot-particle-canvas"
        style={{ display: 'block', width: '100%', height: '100%', pointerEvents: 'none' }} />;
});
export default MascotArtwork;

import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { createParticleMascot } from '../../lib/particleMascot.mjs';

const MascotArtwork = forwardRef(function MascotArtwork({ state = 'idle', reduced = false, colorMode = 'expression',
    glassSphere = false, shape = 'cat', depth = 65, particleStyle = 'dot', particleCount = 500, eyeSize = 100, shade = 'original', onFaceColor }, ref) {
    const canvas = useRef(null), renderer = useRef(null);
    useImperativeHandle(ref, () => ({
        beginDrag: (x, y) => renderer.current?.beginDrag(x, y),
        moveDrag: (dx, dy) => renderer.current?.moveDrag(dx, dy),
        endDrag: () => renderer.current?.endDrag(),
        setGazeTarget: target => renderer.current?.setGazeTarget(target),
    }), []);
    const [themeColor, setThemeColor] = useState(null);
    useEffect(() => {
        if (colorMode !== 'theme') { setThemeColor(null); return; }
        const probe = document.createElement('canvas');
        probe.width = probe.height = 1;
        const context = probe.getContext('2d', {willReadFrequently: true});
        const refresh = () => {
            const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
            context.clearRect(0, 0, 1, 1);
            context.fillStyle = accent || '#5b9bff';
            context.fillRect(0, 0, 1, 1);
            const rgb = Array.from(context.getImageData(0, 0, 1, 1).data).slice(0, 3);
            setThemeColor(previous => previous?.every((v, i) => v === rgb[i]) ? previous : rgb);
        };
        refresh();
        const observer = new MutationObserver(refresh);
        observer.observe(document.documentElement, {attributes:true,
            attributeFilter:['data-theme','data-theme-mode','data-appearance','style','class']});
        return () => observer.disconnect();
    }, [colorMode]);
    const options = useRef(null);
    options.current = { state, reduced, colorMode, color: colorMode === 'theme' ? themeColor : null, glassSphere, shape, depth, particleStyle, particleCount, eyeSize, shade };
    useEffect(() => {
        renderer.current = createParticleMascot(canvas.current, options.current);
        return () => { renderer.current?.dispose(); renderer.current = null; };
    }, []);
    useEffect(() => {
        renderer.current?.update(options.current);
        onFaceColor?.(renderer.current?.faceColor);
    },
        [onFaceColor, state, reduced, colorMode, themeColor, glassSphere, shape, depth, particleStyle, particleCount, eyeSize, shade]);
    return <canvas ref={canvas} aria-hidden="true" className="mascot-particle-canvas"
        style={{ display: 'block', width: '100%', height: '100%', pointerEvents: 'none' }} />;
});
export default MascotArtwork;

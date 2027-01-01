// Browser ESM entry point. Keep behavior aligned with mascotSettings.cjs.
export const DEFAULT_MASCOT_SETTINGS = Object.freeze({ enabled: true, glassSphere: false, glassMode: 'black', size: 156, hue: 0, colorMode: 'expression', shape: 'cat', depth: 65, particleStyle: 'dot', particleCount: 500, eyeSize: 100, shade: 'original', automaticFacing: true, facing: 'left', animation: 'system', sleep: 5, locked: false, positionMode: 'composer', position: { x: .5, y: 1 }, desktopPosition: null });
export function normalizeMascotSettings(value) {
    const v = value && typeof value === 'object' ? value : {};
    const number = (n, min, max, fallback) => Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
    const bool = (key) => typeof v[key] === 'boolean' ? v[key] : DEFAULT_MASCOT_SETTINGS[key];
    const desktopPosition = v.desktopPosition && Number.isFinite(v.desktopPosition.displayId) && Number.isFinite(v.desktopPosition.x) && Number.isFinite(v.desktopPosition.y) ? {displayId:v.desktopPosition.displayId,x:number(v.desktopPosition.x,0,1,1),y:number(v.desktopPosition.y,0,1,.75)} : null;
    return { desktopPosition, glassSphere: bool('glassSphere'),
        glassMode: v.glassMode === 'theme' ? 'theme' : 'black',
        positionMode: v.positionMode === 'composer' || (!v.positionMode && !v.position) ? 'composer' : 'custom',
        colorMode: v.colorMode === 'theme' ? 'theme' : 'expression',
        shape: ['circle', 'pill', 'squircle', 'robot', 'cloud', 'cat', 'bear', 'ghost', 'frog', 'star', 'crystal'].includes(v.shape) ? v.shape : 'cat',
        particleStyle: ['dot', 'asterisk', 'squircle', 'mixed'].includes(v.particleStyle) ? v.particleStyle : 'dot',
        particleCount: Math.round(number(v.particleCount, 200, 2400, 500)),
        depth: number(v.depth, 0, 100, 65),
        eyeSize: number(v.eyeSize, 60, 150, 100),
        shade: ['soft', 'original', 'bright'].includes(v.shade) ? v.shade : 'original',
        enabled: bool('enabled'), size: number(v.size, 80, 240, 156), hue: number(v.hue, 0, 360, 0), automaticFacing: bool('automaticFacing'), facing: v.facing === 'right' ? 'right' : 'left', animation: ['system', 'full', 'reduced'].includes(v.animation) ? v.animation : 'system', sleep: [0, 1, 5, 15].includes(v.sleep) ? v.sleep : 5, locked: bool('locked'), position: { x: number(v.position?.x, 0, 1, .5), y: number(v.position?.y, 0, 1, 1) } };
}


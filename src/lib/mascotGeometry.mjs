// Transparent canvas margins may leave the viewport; the visible face stays in it.
// Extents match particle silhouettes, with room for gaze, movement and glyph tips.
export function mascotInsets(size, shape = 'cat') {
    const extents = {
        circle: [116, 116, 116, 116], pill: [134, 134, 90, 90],
        squircle: [112, 112, 112, 112], robot: [125, 125, 112, 96],
        cloud: [110, 112, 82, 78],
        cat: [108, 108, 120, 108], bear: [116, 116, 106, 116],
        ghost: [138, 138, 122, 126], frog: [116, 116, 98, 116],
        star: [138, 138, 138, 138], crystal: [112, 112, 142, 142],
    };
    const extent = Object.hasOwn(extents, shape) ? extents[shape] : extents.cat;
    const margin = value => Math.max(0, 150 - value - 14) * size / 300;
    return {left:margin(extent[0]),right:margin(extent[1]),top:margin(extent[2]),bottom:margin(extent[3])};
}
export function bounds(viewport, size, insets = {}) {
    const left = -(insets.left || 0), top = -(insets.top || 0);
    return {left, top, right:Math.max(left, viewport.width - size + (insets.right || 0)),
        bottom:Math.max(top, viewport.height - size + (insets.bottom || 0))};
}
export function point(position, viewport, size, insets) {
    const b = bounds(viewport, size, insets);
    return {x:b.left + Math.max(0,b.right-b.left)*position.x, y:b.top + Math.max(0,b.bottom-b.top)*position.y};
}
export function normalized(p, viewport, size, insets) {
    const b = bounds(viewport, size, insets);
    return {x:Math.max(0,Math.min(1,(p.x-b.left)/Math.max(1,b.right-b.left))),
        y:Math.max(0,Math.min(1,(p.y-b.top)/Math.max(1,b.bottom-b.top)))};
}
export function facing(x, width, previous = 'left') { return x < width / 2 - 24 ? 'right' : x > width / 2 + 24 ? 'left' : previous; }
export function mayMirror(state) { return !['terminal', 'error-nan'].includes(state); }

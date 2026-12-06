// A small shared spring keeps the face cohesive; distance from the grab point
// changes how much each particle lags. Coordinates use the 300-unit artwork.
export function createParticleDrag() {
    let active = false, grabX = 0, grabY = 0, vx = 0, vy = 0;
    const limit = () => {
        const scale = Math.min(1, 24 / (Math.hypot(motion.x, motion.y) || 1));
        motion.x *= scale; motion.y *= scale;
    };
    const motion = {
        x:0, y:0,
        get animating() { return active || motion.x !== 0 || motion.y !== 0 || vx !== 0 || vy !== 0; },
        reset() { active = false; motion.x = motion.y = vx = vy = 0; },
        begin(x, y) { motion.reset(); active = true; grabX = x; grabY = y; },
        move(dx, dy) { if (active) { motion.x -= dx; motion.y -= dy; limit(); } },
        end() { active = false; },
        weight(x, y) {
            const t = Math.max(0, Math.min(1, (Math.hypot(x - grabX, y - grabY) - 18) / 120));
            return t * t * (3 - 2 * t);
        },
        step(dt) {
            // Slightly underdamped, with only a tiny overshoot on release.
            const omega = 32, damping = .76, decay = Math.exp(-damping * omega * dt);
            const wd = omega * Math.sqrt(1 - damping * damping);
            const c = Math.cos(wd * dt), s = Math.sin(wd * dt);
            const advance = (x, v) => [decay * (x * c + (v + damping * omega * x) / wd * s),
                decay * (v * c - (damping * omega * v + omega * omega * x) / wd * s)];
            [motion.x, vx] = advance(motion.x, vx);
            [motion.y, vy] = advance(motion.y, vy);
            limit();
            if (Math.hypot(motion.x, motion.y, vx / omega, vy / omega) < .002) motion.x = motion.y = vx = vy = 0;
        },
    };
    return motion;
}

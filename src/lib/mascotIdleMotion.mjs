export const IDLE_MOTION_DELAY = 10000;
export const IDLE_MOTIONS = Object.freeze(['bob','sway','tilt','breathe','drift']);

// One coherent body pose, rather than independent particle jitter.
export function createMascotIdleMotion(now = 0, random = Math.random) {
    let lastMoved = now, pointer = null, active = false, chosen = -1, phase = 0, amount = 0;
    const pose = {x:0,y:0,angle:0,scale:1,mode:''};
    function reset(time, immediate = false) {
        lastMoved = time;active = false;
        if (immediate) { amount = 0;phase = 0;pose.x = pose.y = pose.angle = 0;pose.scale = 1;pose.mode = ''; }
    }
    return {
        reset,
        pointerMove(x, y, time) {
            if (!pointer || pointer.x !== x || pointer.y !== y) { pointer = {x,y};reset(time); }
        },
        sample(time, dt, enabled = true) {
            if (!enabled) { reset(time, true);return pose; }
            if (!active && time - lastMoved >= IDLE_MOTION_DELAY) {
                const count = IDLE_MOTIONS.length;
                chosen = chosen < 0 ? Math.min(count - 1, Math.floor(random() * count))
                    : (chosen + 1 + Math.min(count - 2, Math.floor(random() * (count - 1)))) % count;
                active = true;phase = 0;
            }
            amount += ((active ? 1 : 0) - amount) * (1 - Math.exp(-dt * 6));
            phase += dt;
            const t = phase * 1.6, wave = Math.sin(t), slow = Math.sin(t * .7);
            pose.x = pose.y = pose.angle = 0;pose.scale = 1;
            switch (chosen) {
                case 0: pose.y = wave * 2.6 * amount;break;
                case 1: pose.x = slow * 2.2 * amount;pose.angle = slow * .008 * amount;break;
                case 2: pose.angle = wave * .014 * amount;pose.y = Math.sin(t * .5) * amount;break;
                case 3: pose.scale = 1 + wave * .008 * amount;pose.y = -wave * .8 * amount;break;
                case 4: pose.x = wave * 1.6 * amount;pose.y = Math.sin(t * .65) * 2 * amount;break;
            }
            pose.mode = active ? IDLE_MOTIONS[chosen] : '';
            return pose;
        },
    };
}

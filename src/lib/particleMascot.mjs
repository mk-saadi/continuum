import { createMascotIdleMotion } from './mascotIdleMotion.mjs';
import { glassLayers } from './mascotSphere.mjs';
import { createParticleDrag } from './particleDrag.mjs';
// Canvas particle mascot, adapted from the finalized standalone prototype.
// Every renderer owns its own clock, geometry, listeners and drawing buffers.
export const MASCOT_STATES = Object.freeze({
    idle: 'idle', thinking: 'thinking', 'thinking-scan': 'thinkscan',
    files:'files', 'file-process':'scanfile', subagents:'subagents', crew:'crew',
    working: 'processing', analytical: 'analytical', terminal: 'terminal',
    listening: 'listening', happy: 'happy', excited: 'excited', annoyed: 'annoyed', confused: 'confused',
    sleepy: 'sleep', laughing: 'laughing', 'error-nan': 'nan',
    'error-xx': 'error', 'error-alt': 'error_alt'
});

// Critically damped blending keeps both value and velocity continuous when
// another expression arrives before the previous transition has finished.
export function stepMascotBlend(channel, target, dt) {
    const frequency = 10;
    const offset = channel.value - target;
    const momentum = channel.velocity + frequency * offset;
    const decay = Math.exp(-frequency * dt);
    channel.value = target + (offset + momentum * dt) * decay;
    channel.velocity = (channel.velocity - frequency * momentum * dt) * decay;
    return channel.value;
}

// Keep a distant cursor's light facing the viewer enough to illuminate about
// half the curved body, instead of grazing only its outer edge.
export function mascotLightDirection(x, y) {
    const lx = -.46 + x * 2.2, ly = -.46 + y * 2.2;
    return {x:lx, y:ly, z:Math.max(.8, Math.hypot(lx, ly) * .72)};
}

// Geometry is immutable and shared by the floating face and settings preview.
const gridCache = new Map();

export function createParticleMascot(canvas, initial = {}) {
    const ctx = canvas.getContext('2d');
    if (!ctx) return { update() {}, dispose() {}, beginDrag() {}, moveDrag() {}, endDrag() {}, setGazeTarget() {} };
    let rafId = 0, ready = false, disposed = false, reduced = false, inView = true;
    let depth = .65;
    let eyeScale = 1, shade = 'original', expressionColor = null;
    let particleStyle = 'dot', particleType = 0;
    const PARTICLE_KEYS = ['dot', 'asterisk', 'squircle', 'mixed'];
    const SHADES = {
        soft: { tint: -.16, brightness: .86 },
        original: { tint: 0, brightness: 1 },
        bright: { tint: .25, brightness: 1.12 }
    };
    let glassSphere = false, glass = null, glassPalette;
    const dragMotion = createParticleDrag();
    const idleMotion = createMascotIdleMotion(performance.now());
    let gazeTarget = null;
    const eyeLook = {x:0, y:0};
    const pointer = {x: 0, y: 0}, look = {x: 0, y: 0};
    function requestRender() {
        if (ready && !disposed && inView && !document.hidden && !rafId) rafId = requestAnimationFrame(frame);
    }
    const SIZE = 300;
    const CENTER = SIZE / 2;
    const RADIUS = 120;
    const DEFAULT_COUNT = 500;
    let particleCount = DEFAULT_COUNT;
    const DOT = 2.1;
    let particleRadius = DOT;
    const TAU = Math.PI * 2;

    const STATES = {
        idle: {
            label: "Idle",
            desc: "Waiting for input",
            color: [155,195,255],
            brightness: .72,
            speed: 1,
            tracking: 1
        },
        thinking: {
            label: "Thinking",
            desc: "Working it out",
            color: [183,161,255],
            brightness: .66,
            speed: 1,
            tracking: .15
        },
        thinkscan: {
            label: "Thinking scan",
            desc: "Scanning for context",
            color: [140,150,255],
            brightness: .62,
            speed: 1,
            tracking: .1
        },
        processing: {
            label: "Working",
            desc: "Running your request",
            color: [110,220,240],
            brightness: .5,
            speed: 1,
            tracking: .3
        },
        files: {label:'Files',desc:'Ready for a drop',color:[125,210,255],brightness:.64,speed:1,tracking:0},
        scanfile: {label:'Processing files',desc:'Preparing attachments',color:[255,192,90],brightness:.66,speed:1,tracking:0},
        subagents: {label:'Subagents',desc:'Delegating work',color:[130,220,245],brightness:.65,speed:1,tracking:0},
        crew: {label:'Crew',desc:'Coordinating members',color:[205,160,255],brightness:.65,speed:1,tracking:0},
        analytical: {
            label: "Analytical",
            desc: "Checking the details",
            color: [200,230,110],
            brightness: .6,
            speed: 1,
            tracking: .3
        },
        terminal: {
            label: "Terminal",
            desc: "Running a command",
            color: [90,230,120],
            brightness: .55,
            speed: 1,
            tracking: 0
        },
        listening: {
            label: "Listening",
            desc: "Hearing you out",
            preview: true,
            color: [255,150,190],
            brightness: .7,
            speed: 1,
            tracking: 1
        },
        happy: {
            label: "Happy",
            desc: "All done",
            color: [140,240,185],
            brightness: .8,
            speed: 1,
            tracking: .7
        },
        excited: {
            label: "Excited",
            desc: "Can\u2019t wait",
            preview: true,
            color: [255,170,90],
            brightness: .76,
            speed: 1,
            tracking: .8
        },
        annoyed: {
            label: "Annoyed",
            desc: "A little personal space, please",
            color: [235,152,126],
            brightness: .7,
            speed: .6,
            tracking: .35
        },
        confused: {
            label: "Confused",
            desc: "Not following",
            color: [235,150,235],
            brightness: .68,
            speed: 1,
            tracking: .2
        },
        sleep: {
            label: "Sleepy",
            desc: "Resting",
            color: [120,145,195],
            brightness: .38,
            speed: .4,
            tracking: 0
        },
        laughing: {
            label: "Laughing",
            desc: "Cracking up",
            preview: true,
            color: [255,225,110],
            brightness: .82,
            speed: 1,
            tracking: 0
        },
        nan: {
            label: "Technical issue",
            desc: "NaN",
            color: [255,180,60],
            brightness: .7,
            speed: 1,
            tracking: 0
        },
        error: {
            label: "Request failed",
            desc: "X X eyes",
            color: [255,100,115],
            brightness: .78,
            speed: 1,
            tracking: 0
        },
        error_alt: {
            label: "Request failed (! !)",
            desc: "Something went wrong",
            color: [255,100,115],
            brightness: .78,
            speed: 1,
            tracking: 0
        },

    };

    const NAMES = [
        "idle", "thinking", "thinkscan", "processing",
        "files", "scanfile", "subagents", "crew",
        "analytical", "terminal", "listening", "happy",
        "excited", "annoyed", "confused", "sleep", "laughing",
        "nan", "error", "error_alt"
    ];

    let state = "idle";


    const weights = Object.fromEntries(
        NAMES.map(n => [n, n === "idle" ? 1 : 0])
    );

    const blend = {
        weights: Object.fromEntries(NAMES.map(name => [name, {value: weights[name], velocity: 0}])),
        brightness: {value: STATES.idle.brightness, velocity: 0},
        tracking: {value: 1, velocity: 0},
        speed: {value: STATES.idle.speed, velocity: 0},
        color: STATES.idle.color.map(value => ({value, velocity: 0}))
    };

    const cur = {
        brightness: STATES.idle.brightness,
        tracking: 1,
        color: [...STATES.idle.color]
    };


    const lerp = (a, b, t) => a + (b - a) * t;

    const clamp = (n, lo, hi) =>
        Math.max(lo, Math.min(hi, n));

    const smoothstep = (lo, hi, v) => {
        const t = clamp((v - lo) / (hi - lo), 0, 1);
        return t * t * (3 - 2 * t);
    };

    const hash = n => {
        const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
        return s - Math.floor(s);
    };

    const ellipse = (x, y, rx, ry) =>
        smoothstep(.8, 1.2,
            Math.hypot(x / rx, y / Math.max(ry, 2)));

    function seg(px, py, ax, ay, bx, by) {
        const dx = bx - ax;
        const dy = by - ay;

        const t = clamp(
            ((px - ax) * dx + (py - ay) * dy) /
            (dx * dx + dy * dy),
            0, 1
        );

        return Math.hypot(
            px - ax - dx * t,
            py - ay - dy * t
        );
    }

    const box = (x, y, cx, cy, hx, hy, r) => {
        const qx = Math.abs(x - cx) - (hx - r);
        const qy = Math.abs(y - cy) - (hy - r);

        return Math.hypot(
            Math.max(qx, 0),
            Math.max(qy, 0)
        ) + Math.min(Math.max(qx, qy), 0) - r;
    };

    const circ = (x, y, cx, cy, r) =>
        Math.hypot(x - cx, y - cy) - r;


    // ============================================================
    // FACE SHAPES
    // ============================================================

    const capsule = (x, y, ax, ay, bx, by, r) => seg(x, y, ax, ay, bx, by) - r;
    const smin = (a, b, k) => {
        const h = clamp(.5 + .5 * (b - a) / k, 0, 1);
        return lerp(b, a, h) - k * h * (1 - h);
    };

    // 5-pointed rounded star SDF
    function star5(x, y, ro, ri, r) {
        const sector = TAU / 5;
        const a = Math.atan2(y, x) + Math.PI / 2;
        const ha = Math.abs(((a % sector) + sector) % sector - sector / 2);
        const len = Math.hypot(x, y);
        const px = len * Math.cos(ha);
        const py = len * Math.sin(ha);
        const bx = ri * Math.cos(sector / 2);
        const by = ri * Math.sin(sector / 2);
        const d = seg(px, py, ro, 0, bx, by);
        // Sign test: cross product against edge from (ro, 0) to (bx, by)
        const cross = (px - ro) * by - py * (bx - ro);
        return (cross < 0 ? -d : d) - r;
    }

    const SHAPES = {
        cat: {
            label: "Cat",
            ext: [118, 114],
            sdf: (x, y) => {
                const ax = Math.abs(x);
                const head = smin(
                    circ(x, y, 0, 8, 92),
                    circ(ax, y, 34, 24, 66),
                    24
                );
                const ear = Math.min(
                    capsule(ax, y, 42, -52, 86, -104, 13),
                    capsule(ax, y, 86, -104, 82, -26, 13),
                    circ(ax, y, 66, -60, 22)
                );
                return smin(head, ear, 10);
            }
        },
        bear: {
            label: "Bear",
            ext: [118, 114],
            sdf: (x, y) => {
                const ax = Math.abs(x);
                const head = smin(
                    circ(x, y, 0, 14, 94),
                    box(x, y, 0, 34, 86, 58, 46),
                    18
                );
                const ear = circ(ax, y, 74, -64, 34);
                return smin(head, ear, 10);
            }
        },
        ghost: {
            label: "Ghost",
            ext: [116, 118],
            sdf: (x, y) => {
                const ax = Math.abs(x);
                const dome = Math.min(
                    circ(x, y, 0, -22, 92),
                    box(x, y, 0, 24, 92, 52, 10)
                );
                const skirt = Math.min(
                    circ(x, y, 0, 84, 34),
                    circ(ax, y, 60, 76, 32)
                );
                const arms = capsule(ax, y, 78, 8, 114, 24, 17);
                return smin(Math.min(dome, skirt), arms, 14);
            }
        },
        frog: {
            label: "Frog",
            ext: [122, 110],
            sdf: (x, y) => {
                const ax = Math.abs(x);
                const body = smin(
                    circ(x, y, 0, 22, 86),
                    box(x, y, 0, 28, 108, 60, 56),
                    18
                );
                const bumps = circ(ax, y, 52, -48, 42);
                return smin(body, bumps, 14);
            }
        },
        star: {
            label: "Star",
            ext: [122, 122],
            sdf: (x, y) => star5(x, -y, 122, 74, 10)
        },
        crystal: {
            label: "Crystal",
            ext: [108, 122],
            sdf: (x, y) => {
                const ax = Math.abs(x);
                const ay = Math.abs(y);
                return Math.max(
                    ax - 98,
                    ax * 0.54 + ay * 0.84 - 114
                ) - 6;
            }
        },
        circle: {
            label: "Circle",
            ext: [120, 120],
            icon: '<circle cx="8" cy="8" r="6"/>',
            sdf: (x, y) => circ(x, y, 0, 0, 116)
        },

        pill: {
            label: "Pill",
            ext: [134, 90],
            icon: '<rect x="1" y="4" width="14" height="8" rx="4"/>',
            sdf: (x, y) => box(x, y, 0, 0, 134, 90, 90)
        },

        squircle: {
            label: "Squircle",
            ext: [115, 115],
            icon: '<rect x="2" y="2" width="12" height="12" rx="4"/>',
            sdf: (x, y) =>
                (Math.pow((x / 112) ** 4 + (y / 112) ** 4, .25) - 1) * 112
        },

        robot: {
            label: "Robot",
            ext: [120, 105],
            icon: '<rect x="2" y="5" width="12" height="9" rx="2"/><path d="M8 5V3"/><circle cx="8" cy="2" r="1"/>',

            ant: (x, y) => Math.min(
                box(x, y, 0, -84, 5, 16, 2),
                circ(x, y, 0, -102, 10)
            ),

            solid: (x, y) => Math.min(
                circ(x, y, -116, 12, 9),
                circ(x, y, 116, 12, 9),
                box(x, y, 0, -84, 5, 16, 2),
                circ(x, y, 0, -102, 10)
            ),

            sdf: (x, y) => Math.min(
                box(x, y, 0, 12, 108, 84, 26),
                circ(x, y, -116, 12, 9),
                circ(x, y, 116, 12, 9),
                box(x, y, 0, -84, 5, 16, 2),
                circ(x, y, 0, -102, 10)
            )
        },

        cloud: {
            label: "Cloud",
            ext: [115, 100],
            icon: '<path d="M4.5 12.5a3 3 0 0 1-.4-5.97A4 4 0 0 1 11.700 5.600 3.200 3.200 0 0 1 11.500 12.500z"/>',

            sdf: (x, y) => Math.min(
                box(x, y, 0, 38, 84, 40, 40),
                circ(x, y, -62, 18, 48),
                circ(x, y, -28, -22, 58),
                circ(x, y, 34, -24, 54),
                circ(x, y, 66, 16, 46)
            )
        }
    };

    let dots = [];
    let shape = "cat";
    let shapeSince = performance.now() / 1000;

    function buildDots(name) {
        const cacheKey = `${name}:${particleCount}`;
        const cached = gridCache.get(cacheKey);
        if (cached) {
            dots = cached.dots;
            particleRadius = cached.radius;
            canvas.dataset.particles = String(dots.length);
            return;
        }
        const S = SHAPES[name];
        dots = [];

        // Match the requested density by changing spacing, never by deleting cells.
        // A complete regular grid may differ slightly from the requested count.
        const contains = (x, y) => {
            const solid = !!S.solid && S.solid(x, y) < 0;
            return S.sdf(x, y) <= (solid ? -2 : 6);
        };
        let lo = 2, hi = 24;
        let spacing = 7, bestDifference = Infinity;
        for (let pass = 0; pass < 18; pass++) {
            const trial = (lo + hi) / 2;
            const limit = Math.ceil(140 / trial);
            let count = 0;
            for (let j = -limit; j <= limit; j++) {
                for (let i = -limit; i <= limit; i++) {
                    if (contains(i * trial, j * trial)) count++;
                }
            }
            const difference = Math.abs(count - particleCount);
            if (difference < bestDifference) {
                spacing = trial;
                bestDifference = difference;
            }
            if (count > particleCount) lo = trial;
            else hi = trial;
        }
        const limit = Math.ceil(140 / spacing);
        for (let j = -limit; j <= limit; j++) {
            for (let i = -limit; i <= limit; i++) {
                const x = i * spacing;
                const y = j * spacing;
                const v = S.sdf(x, y);
                const sol = !!S.solid && S.solid(x, y) < 0;
                if (v > (sol ? -2 : 6)) continue;
                const h = Math.hypot(x, y);
                const t = clamp(-v / 55, 0, 1);
                dots.push({
                    x, y, row: j, col: i,
                    d: Math.hypot(x / S.ext[0], y / S.ext[1]) * RADIUS,
                    ux: h ? x / h : 0, uy: h ? y / h : 0,
                    a: Math.atan2(y, x) + Math.PI,
                    mixedType: Math.floor(hash(i * 13.7 + j * 71.3 + 900) * 3),
                    edge: 1 - (1 - t) ** 2,
                    ant: !!S.ant && S.ant(x, y) < 1,
                    fade: sol ? 1 : smoothstep(-6, 20, -v)
                });
            }
        }
        particleRadius = DOT * clamp(spacing / 7, .6, 1.7);
        canvas.dataset.particles = String(dots.length);
        if (gridCache.size >= 12) gridCache.delete(gridCache.keys().next().value);
        gridCache.set(cacheKey, {dots, radius: particleRadius});
    }

    const cutBox = (x, y, hx, hy, r = 3) =>
        smoothstep(-2, 2,
            box(x, y, 0, 0, hx, hy, Math.min(r, hx, hy)));

    const cutCircle = (x, y, r) =>
        smoothstep(r - 2, r + 2, Math.hypot(x, y));

    const lineCut = (distance, width = 4) =>
        smoothstep(width - 2, width + 2, distance);

    const arcCut = (x, y, cy, radius, halfWidth, upper) =>
        Math.max(
            lineCut(Math.abs(Math.hypot(x, y - cy) - radius), 3.8),
            smoothstep(halfWidth - 2, halfWidth + 2, Math.abs(x)),
            upper
                ? smoothstep(-2, 3, y - cy)
                : smoothstep(-2, 3, cy - y)
        );

    // ============================================================
    // EXPRESSION-SPECIFIC GAZE
    // ============================================================

    const OFFS = {
        thinking:t=>[12+Math.sin(t*.8)*14,-19],
        thinkscan:t=>[Math.sin(t*1.7)*24,-4],
        confused: t => [
            Math.sin(t * .43) * 5, -4
        ],
        annoyed: () => [0, 3],
        analytical: t => [0, 4],
        listening: t => [0, 2]
    };


    // ============================================================
    // EXPRESSION EYE GEOMETRY
    // ============================================================

    function eyeShape(n, x, y, side, time, blink) {
        switch (n) {

            // 01 — IDLE
            // Softly rounded rectangular eyes.
            case "idle": {
                const h = 18 * (1 - blink * .88);

                return cutBox(
                    x, y, 16, Math.max(2.4, h), 10
                );
            }


            // 02 — THINKING
            // Heavy-lidded eyes.
            case "thinking":return Math.max(ellipse(x,y+4,16,14),smoothstep(-2,-6,y)); // heavy lids


            // 03 — THINKING SCAN
            // Narrow horizontal scanning slits.
            case "thinkscan":return ellipse(x,y,21,5.5);                               // narrow slits


            // 04 — WORKING
            // Softly pulsing horizontal eyes.
            case "processing": return ellipse(x, y, 17, 6 + Math.sin(time * 3) * 1.5);


            // 05 — ANALYTICAL
            // Two focus brackets.
            case "analytical": {
                const a = seg(
                    x, y,
                    side * 9, -15,
                    -side * 9, -15
                );

                const b = seg(
                    x, y,
                    side * 9, -15,
                    side * 9, 15
                );

                const c = seg(
                    x, y,
                    side * 9, 15,
                    -side * 9, 15
                );

                return lineCut(Math.min(a, b, c), 4);
            }


            // 06 — TERMINAL
            // Chevron and blinking underscore.
            case "terminal": {
              if (side === -1) return smoothstep(3, 7, Math.min(seg(x, y, -9, -13, 8, 0), seg(x, y, 8, 0, -9, 13)));
              return Math.floor(time * 1.6) % 2 === 0 ? smoothstep(3, 6, seg(x, y, -10, 12, 10, 12)) : 1;
            }


            // Listening: open, pupil-free eyes with a gentle synchronized breath.
            case "listening": {
                const openness = 1 + Math.sin(time * 1.7) * .035;
                return cutBox(x, y, 12.5, lerp(20 * openness, 2, blink), 10);
            }


            // 08 — HAPPY
            // Pulsing heart eyes.
            case "happy":{const k=13*(1+Math.sin(time*3.5)*.07),u=x/k,v=-(y+2)/k,q=u*u+v*v-1; // heart eyes
            return smoothstep(-.2,.2,q*q*q-u*u*v*v*v)}


            // 09 — EXCITED
            // Pulsing four-pointed star eyes.
            case "excited":{const sc=1+Math.sin(time*2.4)*.1+Math.max(0,Math.sin(time*5.3))*.06;
            return smoothstep(.85,1.15,Math.pow(Math.abs(x)/(16*sc),.8)+Math.pow(Math.abs(y)/(25*sc),.8))}


            // Half-lidded eyes with inward-sloping lids: mildly irritated, pupil-free.
            case "annoyed": {
                const slit = smoothstep(-2, 2, Math.max(
                    box(x, y, 0, 3, 18, 8, 5),
                    -3 - side * x * .35 - y
                ));
                return lerp(slit, cutBox(x, y, 17, 2, 2), blink);
            }

            // 10 — CONFUSED
            // One ring and one tilted square.
            case "confused": {
                if (side === -1) {
                    return smoothstep(
                        3, 7,
                        Math.abs(Math.hypot(x, y + 7) - 13)
                    );
                }

                const xx = x * .94 + y * .34;
                const yy = y * .94 - x * .34;

                return cutBox(xx, yy - 4, 13, 11, 3);
            }


            // 11 — SLEEPY
            // Nearly horizontal closed eyelids.
            case "sleep": {
                const yy =
                    y - 5 -
                    x * side * .11 -
                    Math.sin(time * .5) * .7;

                return cutBox(x, yy, 21, 6, 4);
            }


            // 12 — LAUGHING
            // Large closed-eye arches.
            case "laughing": {
                return arcCut(
                    x, y + side * 2,
                    12, 21, 18, true
                );
            }


            // 13 — TECHNICAL ISSUE
            // N-shaped eyes with intermittent horizontal glitches.
            case "nan": {
              if (hash(Math.floor(time * 8) + side) > .88) return ellipse(x, y, 13, 3);
              const a = seg(x, y, -9, 13, -9, -13), b = seg(x, y, -9, -13, 9, 13), c = seg(x, y, 9, 13, 9, -13);
              return smoothstep(2.5, 6, Math.min(a, b, c));
            }


            // 14 — REQUEST FAILED
            // Segmented X eyes.
            case "error": {
                let m = 1;

                for (const sx of [-1, 1]) {
                    for (const sy of [-1, 1]) {
                        m = Math.min(
                            m,
                            lineCut(
                                seg(
                                    x, y,
                                    sx * 4, sy * 4,
                                    sx * 15, sy * 15
                                ),
                                4
                            )
                        );
                    }
                }

                return m;
            }


            // Alternate request failure — exclamation mark eyes.
            case "error_alt":
                return Math.min(
                    ellipse(x, y + 5, 4.5, 13),
                    ellipse(x, y - 17, 5, 5)
                );

            default:
                return 1;
        }
    }


    // ============================================================
    // PARTICLE ANIMATION ENGINE
    //
    // b  = brightness
    // s  = size
    // r  = radial displacement
    // dx = horizontal displacement
    // dy = vertical displacement
    // tg = tangential displacement
    // ============================================================

    const fx = {
        b: 0,
        s: 0,
        r: 0,
        dx: 0,
        dy: 0,
        tg: 0
    };

    const pulse = (v, width) =>
        Math.exp(-((v / width) ** 2));


    // ============================================================
    // EXPRESSION PARTICLE ANIMATIONS
    // ============================================================

    const effects = {


        // --------------------------------------------------------
        // 01 — IDLE
        // Steady illumination with a subtle shared breathing displacement.
        // --------------------------------------------------------
        idle(d, t) {
            fx.r = Math.sin(t * .43) * .25 * d.edge;
        },


        // --------------------------------------------------------
        // 02 — THINKING
        // Three dots blink in sequence near the chin.
        // --------------------------------------------------------
        thinking(d,t){let v=0;
            for(let k=0;k<3;k++)v+=Math.exp(-(((d.x-(k-1)*30)**2+(d.y-72)**2)/90))*Math.max(0,Math.sin(t*3-k*1.1));
            fx.b=v*.6;fx.s=v*.7},


        // --------------------------------------------------------
        // 03 — THINKING SCAN
        // Vertical beam with a fading echo.
        // --------------------------------------------------------
        thinkscan(d,t){const a=Math.exp(-(((d.x-Math.sin(t*1.5)*100)/10)**2)),e=Math.exp(-(((d.x-Math.sin((t-.25)*1.5)*100)/10)**2));
            fx.b=(a+e*.4)*.5;fx.s=a*.3},


        // --------------------------------------------------------
        // 04 — WORKING
        // Radar sweep with a fading trail.
        // --------------------------------------------------------
        processing(d, t) {
          const behind = (((t * 3.2 - d.a) % TAU) + TAU) % TAU;
          const trail = Math.exp(-behind * 1.5);
          fx.b = trail * .5;
          fx.s = trail * .35;
          fx.r = 0;
        },


        // --------------------------------------------------------
        // 05 — ANALYTICAL
        // Sequential analysis of four quadrants.
        // --------------------------------------------------------
        analytical(d, t) {
            const q =
                (d.x >= 0 ? 1 : 0) +
                (d.y >= 0 ? 2 : 0);

            const beat =
                .5 + .5 * Math.cos(t * 1.4 - q * Math.PI / 2);

            const intersection =
                d.col % 3 === 0 && d.row % 3 === 0;

            fx.b = intersection
                ? .09 + beat * .30
                : beat * .055 - .07;

            fx.s = intersection ? beat * .14 : 0;
        },


        // --------------------------------------------------------
        // 06 — TERMINAL
        // Columns of code fall like rain.
        // --------------------------------------------------------
        terminal(d, t) {
          const head = (t * 4 + hash(d.col) * 30) % 22;
          const behind = (((head - (d.row + 10)) % 22) + 22) % 22;
          const trail = behind < 9 ? Math.exp(-behind * .45) : 0;
          fx.b = trail * .45 - .08;
          fx.s = trail * .25;
        },


        // --------------------------------------------------------
        // 07 — LISTENING
        // Two symmetrical echo pulses.
        // --------------------------------------------------------
        listening(d, t) {
            const distance = Math.hypot(
                Math.abs(d.x) - 43,
                d.y + 10
            );

            const r = 13 + (t * 19) % 55;

            const envelope =
                Math.sin(Math.PI * (r - 13) / 55);

            const echo = pulse(distance - r, 7) * envelope;

            fx.b = echo * .26;
            fx.s = echo * .09;
        },


        // --------------------------------------------------------
        // 08 — HAPPY
        // Champagne bubbles drift up the face.
        // --------------------------------------------------------
        happy(d,t){const h=hash(d.col*1.3),ph=(t*(.25+h*.2)+h*3)%1,by=115-ph*230,
            v=h>.7?Math.exp(-(((d.y-by)/7)**2))*Math.sin(ph*Math.PI):0;fx.b=v*.5+.04;fx.s=v*.6},


        // --------------------------------------------------------
        // 09 — EXCITED
        // Small expanding fireworks.
        // --------------------------------------------------------
        annoyed() {},
        excited(d,t){let v=0;
            for(let k=0;k<3;k++){const c=t*.45+k/3,id=Math.floor(c),ph=c-id,
            cx=(hash(id*3.1+k*7.7)-.5)*170,cy=(hash(id*5.3+k*2.9)-.5)*170;
            v+=Math.exp(-(((Math.hypot(d.x-cx,d.y-cy)-ph*60)/7)**2))*(1-ph)}
            fx.b=v*.55;fx.s=v*.6},


        // --------------------------------------------------------
        // 10 — CONFUSED
        // Alternating hesitation between the two halves.
        // --------------------------------------------------------
        confused(d, t) {
            const p = Math.sin(t * .95);
            const half = Math.tanh(d.x / 25);

            fx.b = half * p * .13;
            fx.dy = half * p * .65 * d.edge;
            fx.s = half * p * .07;
        },


        // --------------------------------------------------------
        // 11 — SLEEPY
        // Slow breathing gradient.
        // --------------------------------------------------------
        sleep(d, t) {
            const p = .5 + .5 * Math.cos(t * .85);
            const upper = 1 - smoothstep(-85, 85, d.y);

            fx.b =
                -upper * (.04 + p * .09) +
                (1 - upper) * p * .055;

            fx.s = -p * .08;
            fx.dy = p * .38 * d.edge;
        },


        // --------------------------------------------------------
        // 12 — LAUGHING
        // Two brief chuckles with subtle vertical compression.
        // --------------------------------------------------------
        laughing(d, t) {
            const cycle = (t * .68) % 1;

            const beat =
                pulse(cycle - .13, .085) +
                pulse(cycle - .32, .09) * .65;

            const center = pulse(d.y - 10, 78);

            fx.b = beat * (.06 + center * .19);
            fx.s = beat * .12;
            fx.dy = -d.y / RADIUS * beat * .85;
        },


        // --------------------------------------------------------
        // 13 — TECHNICAL ISSUE
        // Corrupted blocks drop out or flash; rows tear sideways.
        // --------------------------------------------------------
        nan(d, t) {
          const step = Math.floor(t * 8);
          const h = hash(Math.floor(d.col / 3) * 13.7 + Math.floor(d.row / 3) * 7.3 + step);
          fx.b = h > .92 ? -.5 : h > .84 ? .4 : 0;
          fx.s = h > .84 ? .25 : 0;
          fx.dx = hash(d.row * 3.1 + step) > .93 ? (hash(d.row + step * 7) - .5) * 12 : 0;
        },


        // --------------------------------------------------------
        // 14 — REQUEST FAILED
        // Expanding warning rings.
        // --------------------------------------------------------
        error(d, t) {
            const phase = (t * .70) % 1;
            const radius = 22 + phase * 108;

            const ring =
                pulse(d.d - radius, 10) * (1 - phase);

            fx.b = ring * .34 - .035;
            fx.s = ring * .16;
        },


        // Alternate request failure — opposite rotating siren beams.
        error_alt(d, t) {
            const a = d.a - t * 5;
            const beam = Math.pow(Math.max(0, Math.cos(a)), 10) +
                Math.pow(Math.max(0, -Math.cos(a)), 10);
            fx.b = beam * .55 - .05;
            fx.s = beam * .4;
            fx.dx = hash(d.row + Math.floor(t * 14)) > .97 ? 5 : 0;
        },

    };

    // ============================================================
    // ROBOT ANTENNA
    // ============================================================

    function antenna(t) {
        const working =
            weights.processing * (.15 + .45 * Math.sin(t * 6));

        const thinking =
            weights.thinking * (.1 + .3 * Math.sin(t * 3));

        const cheerful =
            weights.excited * .35 +
            weights.happy * .3;

        const fault =
            weights.error *
            (hash(Math.floor(t * 6)) > .5 ? .3 : -.2);

        const alternateFault = weights.error_alt *
            (hash(Math.floor(t * 9)) > .5 ? .4 : -.4);

        return working + thinking + cheerful +
            fault + alternateFault - weights.sleep * .12;
    }


    // ============================================================
    // BATCHED CANVAS RENDERING
    // ============================================================

    // Precompute the outline of a six-spoked asterisk once.
    // Each arm has a flat tip and a narrow base, rather than a star-shaped point.
    const ASTERISK_POINTS = [];
    for (let i = 0; i < 6; i++) {
        const a = -Math.PI / 2 + i * TAU / 6;
        for (const [angle, radius] of [
            [a - .16, 1.15],
            [a + .16, 1.15],
            [a + TAU / 12, .36]
        ]) {
            ASTERISK_POINTS.push([
                Math.cos(angle) * radius,
                Math.sin(angle) * radius
            ]);
        }
    }

    function traceParticle(x, y, r, type, context = ctx) {
        if (type === 0) {
            // Original circle rendering.
            context.moveTo(x + r, y);
            context.arc(x, y, r, 0, TAU);
        } else if (type === 1) {
            // Filled asterisk path, batched at the same opacity as dots.
            const first = ASTERISK_POINTS[0];
            context.moveTo(x + first[0] * r, y + first[1] * r);
            for (let i = 1; i < ASTERISK_POINTS.length; i++) {
                const p = ASTERISK_POINTS[i];
                context.lineTo(x + p[0] * r, y + p[1] * r);
            }
            context.closePath();
        } else {
            // Four cubic curves approximate an exponent-4 superellipse.
            const h = r * .91;
            context.moveTo(x + r, y);
            context.bezierCurveTo(x + r, y + h, x + h, y + r, x, y + r);
            context.bezierCurveTo(x - h, y + r, x - r, y + h, x - r, y);
            context.bezierCurveTo(x - r, y - h, x - h, y - r, x, y - r);
            context.bezierCurveTo(x + h, y - r, x + r, y - h, x + r, y);
            context.closePath();
        }
    }

    // Cache each particle silhouette once per color, rather than rebuilding
    // thousands of vector paths every frame. Oversampling keeps small glyphs crisp.
    const sprite = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(96, 32) : null;
    const spriteContext = sprite?.getContext('2d');
    function colorSprites(rgb) {
        if (!spriteContext) return;
        spriteContext.clearRect(0, 0, 96, 32);
        spriteContext.fillStyle = `rgb(${rgb})`;
        for (let type = 0; type < 3; type++) {
            spriteContext.beginPath();
            traceParticle(type * 32 + 16, 16, 12, type, spriteContext);
            spriteContext.fill();
        }
    }
    // Full-face symbols on a fixed dot grid keep the silhouettes legible
    // even with low particle density or a narrow mascot shape.
    const symbols = {
        files(x, y, t) {
            const edge = (x === -8 || y === 10 || (x === 8 && y >= -4)
                || (y === -10 && x <= 2) || x - y === 12);
            if (Math.abs(x) > 8 || Math.abs(y) > 10) return 0;
            if (edge || (x >= 2 && y <= -4 && (x === 2 || y === -4))) return 1;
            if (x >= -5 && x <= (y === 6 ? 1 : 5) && [0,3,6].includes(y))
                return .8 + .2 * Math.cos(t * 3 - y * .4);
            return 0;
        },
        scanfile(x, y, t) {
            const a = Math.abs(x), b = Math.abs(y);
            const beam = Math.abs(y - 6 * Math.sin(t * 2.5));
            if (a <= 12 && beam < 1) return 1;
            if ((a === 10 && b >= 5 && b <= 9) || (b === 9 && a >= 6 && a <= 10)) return .9;
            return a <= 6 && b <= 6 && y % 3 === 0 ? .35 : 0;
        },
        subagents(x, y, t) {
            const a = Math.abs(x);
            if (a <= 3 && Math.abs(y + 8) <= 2) return 1;
            if ((x === 0 && y > -6 && y <= 0) || (y === 0 && a <= 9)
                || (a % 9 === 0 && a <= 9 && y > 0 && y < 5)) return .82;
            if (Math.abs(y - 7) <= 2 && Math.abs(x - 9 * Math.round(x / 9)) <= 2)
                return .8 + .2 * Math.cos(t * 4 - Math.round(x / 9) * 2);
            return 0;
        },
        crew(x, y, t) {
            const a = Math.abs(x);
            if (x*x + (y+6)**2 <= 10 || (y >= 0 && y <= 8 && x*x + (y-7)**2 <= 36))
                return .9 + .1 * Math.cos(t * 3);
            if ((a-9)**2 + (y+3)**2 <= 5 || (a >= 8 && y <= 7 && (a-9)**2 + (y-6)**2 <= 16))
                return .72 + .18 * Math.cos(t * 3 - Math.sign(x) * 2);
            return 0;
        }
    };

    const symbolExtent = [RADIUS, RADIUS];

    const LEVELS = 32;

    const buckets = Array.from(
        { length: LEVELS },
        () => []
    );


    // ============================================================
    // ANIMATION LOOP
    // ============================================================

    let last = performance.now();
    let waveTime = 0;
    let blinkStart = -Infinity;
    let nextBlink = last + 2500;
    let lastRgb = "";
    const fillColors = new Array(LEVELS);

    function frame(now) {
        rafId = 0;
        // Use 60 fps only while dragging/settling; idle animation remains capped at 30.
        const frameRate = dragMotion.animating ? 60 : 30;
        if (!reduced && now - last < 1000 / frameRate - .5) {
            requestRender();
            return;
        }

        const dt = Math.min(
            Math.max((now - last) / 1000, 0),
            .05
        );

        last = now;
        if (reduced) dragMotion.reset();
        else dragMotion.step(dt);

        const time = now / 1000;
        const k = 1 - Math.exp(-dt * 7);
        const target = STATES[state];
        const calm = reduced ? 0 : 1;
        const idlePose = idleMotion.sample(now, dt, !reduced);
        if (canvas.dataset.idleMotion !== idlePose.mode) canvas.dataset.idleMotion = idlePose.mode;
        const bodyCos = Math.cos(idlePose.angle) * idlePose.scale;
        const bodySin = Math.sin(idlePose.angle) * idlePose.scale;
        const shadeConfig = SHADES[shade];
        const targetBrightness = target.brightness * shadeConfig.brightness;


        // A soft start/finish without restarting the blend on interruption.
        for (const name of NAMES) {
            weights[name] = stepMascotBlend(blend.weights[name], name === state ? 1 : 0, dt);
        }
        cur.brightness = stepMascotBlend(blend.brightness, targetBrightness, dt);
        cur.tracking = stepMascotBlend(blend.tracking, target.tracking, dt);
        const speed = stepMascotBlend(blend.speed, target.speed, dt);

        let colorSettled = true;
        for (let i = 0; i < 3; i++) {
            const base = (expressionColor || target.color)[i];
            const channel = shadeConfig.tint < 0
                ? base * (1 + shadeConfig.tint)
                : base + (255 - base) * shadeConfig.tint;
            cur.color[i] = stepMascotBlend(blend.color[i], channel, dt);
            if (Math.abs(cur.color[i] - channel) > .1 || Math.abs(blend.color[i].velocity) > .1) colorSettled = false;
        }

        const rgb = cur.color.map(Math.round).join(",");

        if (rgb !== lastRgb) {
            canvas.style.setProperty("--mascot-rgb", rgb);
            for (let i = 0; i < LEVELS; i++) fillColors[i] = `rgba(${rgb},${i / (LEVELS - 1)})`;
            colorSprites(rgb);
            lastRgb = rgb;
        }


        // Animation time and pointer interpolation.

        waveTime += dt * speed * calm;

        look.x = calm ? lerp(look.x, pointer.x, k) : 0;
        look.y = calm ? lerp(look.y, pointer.y, k) : 0;


        const gaze = gazeTarget || pointer;
        eyeLook.x = calm ? lerp(eyeLook.x, gaze.x, k) : 0;
        eyeLook.y = calm ? lerp(eyeLook.y, gaze.y, k) : 0;

        // Natural blinking.

        if (now > nextBlink) {
            blinkStart = now;
            nextBlink = now + 2500 + Math.random() * 4000;
        }

        const bp = (now - blinkStart) / 220;

        const blink = reduced
            ? 0
            : (bp >= 0 && bp < 1
                ? Math.sin(bp * Math.PI)
                : 0);


        // Gaze offsets.

        const gx = eyeLook.x * 26 * (gazeTarget ? 1 : cur.tracking);
        const gy = eyeLook.y * 22 * (gazeTarget ? 1 : cur.tracking);

        let thX = 0;
        let thY = 0;

        for (const n of NAMES) {
            const w = weights[n];

            if (w > .001 && OFFS[n]) {
                const o = OFFS[n](waveTime);

                thX += o[0] * w;
                thY += o[1] * w;
            }
        }

        const hop = (
            -Math.abs(Math.sin(time * 4)) * 3.5 * weights.happy
            -Math.abs(Math.sin(time * 3.2)) * 2.5 * weights.excited
        ) * calm;

        const active = NAMES.filter(
            n => weights[n] > .001 && !symbols[n]
        );


        // Empty reusable rendering buckets.

        for (const bucket of buckets) {
            bucket.length = 0;
        }


        // Icons keep their own grid, but use the same surface, lighting and camera.
        const lightDirection = mascotLightDirection(look.x, look.y);
        const projection = {};
        function project(x, y, extent) {
            const u = x / (extent[0] * 1.12), v = y / (extent[1] * 1.12);
            const bend = depth * .9;
            const surfaceX = x * (1 - bend) + Math.sin(u * 1.15) * extent[0] * 1.02 * bend;
            const surfaceY = y * (1 - bend) + Math.sin(v * 1.15) * extent[1] * 1.02 * bend;
            const nx = Math.sin(u * 1.2), ny = Math.sin(v * 1.2);
            const nz = Math.max(.08, Math.cos(u * 1.2) * Math.cos(v * 1.2));
            const {x:lx, y:ly, z:lz} = lightDirection;
            const lambert = Math.max(0, (nx * lx + ny * ly + nz * lz) /
                (Math.hypot(nx, ny, nz) * Math.hypot(lx, ly, lz)));
            // Keep directional highlights, but ambient fill prevents the unlit side
            // from losing more than 20% of its expression brightness (especially Sleepy).
            const light = Math.max(-cur.brightness * .2,
                (lambert * .96 - .46) * (.35 + depth * .65));
            const yaw = look.x * .065 * depth, pitch = -look.y * .05 * depth;
            const z = (nz - .4) * 115 * depth;
            const rx = surfaceX * Math.cos(yaw) + z * Math.sin(yaw);
            const rz = -surfaceX * Math.sin(yaw) + z * Math.cos(yaw);
            const ry = surfaceY * Math.cos(pitch) - rz * Math.sin(pitch);
            const pz = surfaceY * Math.sin(pitch) + rz * Math.cos(pitch);
            const perspective = 750 / (750 - pz);
            projection.rx = rx;
            projection.ry = ry;
            projection.perspective = perspective;
            projection.light = light;
            return projection;
        }

        let faceOpacity = 1;
        for (const name of Object.keys(symbols)) {
            if (weights[name] <= .001) continue;
            for (let row = -10; row <= 10; row++) {
                for (let col = -13; col <= 13; col++) {
                    const strength = symbols[name](col, row, time * calm);
                    if (!strength) continue;
                    const {rx, ry, perspective, light} = project(col * 8.6, row * 8.6, symbolExtent);
                    const opacity = strength * weights[name] * clamp(1 + light, .08, 1);
                    const level = Math.round(opacity * (LEVELS - 1));
                    buckets[level].push(
                        CENTER + (rx * bodyCos - ry * bodySin) * perspective + idlePose.x,
                        CENTER + (rx * bodySin + ry * bodyCos) * perspective + idlePose.y,
                        3.8 * perspective * idlePose.scale,
                        particleType === 3 ? (col + row + 24) % 3 : particleType
                    );
                }
            }
            faceOpacity -= weights[name];
        }

        const antennaBrightness = shape === "robot" ? antenna(waveTime) : 0;

        // Evaluate particle animation and eye geometry.

        if (faceOpacity > .01) for (const d of dots) {

            let b = 0;
            let s = 0;
            let r = 0;
            let ox = 0;
            let oy = 0;
            let tg = 0;


            // Blend effects from active expressions.

            for (const n of active) {
                const w = weights[n];

                fx.b = fx.s = fx.r =
                fx.dx = fx.dy = fx.tg = 0;

                effects[n](d, waveTime);

                b += fx.b * w;
                s += fx.s * w;
                r += fx.r * w;
                ox += fx.dx * w;
                oy += fx.dy * w;
                tg += fx.tg * w;
            }

            r *= calm;
            ox *= calm;
            oy *= calm;
            tg *= calm;

            if (d.ant) {
                b += antennaBrightness;
            }


            // Final particle position.

            const x =
                d.x +
                d.ux * r -
                d.uy * tg +
                ox +
                gx * .22 * d.edge;

            const y =
                d.y +
                d.uy * r +
                d.ux * tg +
                oy +
                gy * .22 * d.edge +
                hop * d.edge;


            // Eye mask interpolation.

            let mask = 0;

            for (const n of active) {
                let m = 1;

                for (const side of [-1, 1]) {
                    const ex = (x - (side * 34 + gx + thX)) / eyeScale;
                    const ey = (y - (-10 + gy + thY)) / eyeScale;
                    // All eye masks are fully illuminated outside this bound.
                    // Most face particles never need the expensive geometry.
                    const e = Math.abs(ex) > 40 || Math.abs(ey) > 50
                        ? 1 : eyeShape(n, ex, ey, side, waveTime, blink);

                    if (e < m) m = e;
                }

                mask += m * weights[n];
            }


            const {rx, ry, perspective, light} = project(x, y, SHAPES[shape].ext);

            // Shape appearance transition.

            const rv = !calm ? 1 : clamp(
                (time - shapeSince) * 3 -
                d.d / RADIUS * .9,
                0, 1
            );


            // Final particle brightness.

            const op =
                clamp(cur.brightness + b + light, .08, 1) *
                mask * rv * d.fade * faceOpacity;

            if (op < .03) continue;


            // Final particle radius.

            const rad = Math.max(
                .3,
                particleRadius *
                (1 + s) *
                (.3 + mask * .7) *
                (.4 + .6 * rv) *
                (.45 + .55 * d.fade)
            );


            // Assign particle to an opacity bucket.

            const bucket = buckets[
                Math.min(
                    LEVELS - 1,
                    Math.round(op * (LEVELS - 1))
                )
            ];

            const dragWeight = dragMotion.x || dragMotion.y ? dragMotion.weight(d.x, d.y) * (glassSphere ? .08 : 1) : 0;
            bucket.push(
                CENTER + (rx * bodyCos - ry * bodySin) * perspective + idlePose.x + dragMotion.x * dragWeight,
                CENTER + (rx * bodySin + ry * bodyCos) * perspective + idlePose.y + dragMotion.y * dragWeight,
                rad * perspective * idlePose.scale,
                particleType === 3 ? d.mixedType : particleType
            );
        }


        // Render all particles in batches.

        ctx.clearRect(0, 0, SIZE, SIZE);
        if (glassSphere) {
            const pixels = Math.round(canvas.width * .84);
            if (glass?.pixels !== pixels) glass = glassLayers(pixels, glassPalette);
            ctx.save();
            // The window already follows the pointer. Let the shell give a
            // little under the existing drag spring, with the face trailing.
            const give = v => 21 * Math.tanh(v / 21);
            ctx.translate(CENTER + give(dragMotion.x), CENTER + give(dragMotion.y));
            ctx.scale(.84, .84);
            ctx.translate(-CENTER, -CENTER);
            ctx.drawImage(glass.body, -SIZE*.09, -SIZE*.09, SIZE*1.18, SIZE*1.18);
            ctx.save();
            ctx.beginPath();
            ctx.arc(CENTER, CENTER, CENTER, 0, Math.PI * 2);
            ctx.clip();
            ctx.translate(.02 * SIZE, .02 * SIZE);
            ctx.scale(.96, .96);
        }

        for (let i = 0; i < LEVELS; i++) {
            const bk = buckets[i];

            if (!bk.length) continue;

            if (spriteContext) {
                ctx.globalAlpha = i / (LEVELS - 1);
                for (let j = 0; j < bk.length; j += 4) {
                    const size = bk[j + 2] * 32 / 12;
                    ctx.drawImage(sprite, bk[j + 3] * 32, 0, 32, 32,
                        bk[j] - size / 2, bk[j + 1] - size / 2, size, size);
                }
            } else {
                ctx.beginPath();
                for (let j = 0; j < bk.length; j += 4) {
                    traceParticle(bk[j], bk[j + 1], bk[j + 2], bk[j + 3]);
                }
                ctx.fillStyle = fillColors[i];
                ctx.fill();
            }
        }

        ctx.globalAlpha = 1;
        if (glassSphere) {
            ctx.restore();
            ctx.drawImage(glass.gloss, 0, 0, SIZE, SIZE);
            ctx.restore();
        }

        // Reduced motion settles to a static image and wakes only for user changes.
        const settled = NAMES.every(n => Math.abs(weights[n] - (n === state ? 1 : 0)) < .0001 && Math.abs(blend.weights[n].velocity) < .001);
        if (calm || !settled || !colorSettled || Math.abs(cur.brightness - targetBrightness) > .0001) requestRender();
    }



    function resize() {
        const width = canvas.getBoundingClientRect().width;
        if (!width || disposed) return;
        const pixels = Math.max(1, Math.round(width * (window.devicePixelRatio || 1)));
        if (canvas.width !== pixels || canvas.height !== pixels) {
            canvas.width = canvas.height = pixels;
            ctx.setTransform(pixels / SIZE, 0, 0, pixels / SIZE, 0, 0);
        }
        requestRender();
    }
    let desktopTracking = false;
    function resetGaze() { if (desktopTracking) return; pointer.x = pointer.y = 0; requestRender(); }
    function move(event) {
        idleMotion.pointerMove(event.clientX, event.clientY, performance.now());
        if (reduced) return;
        const rect = canvas.getBoundingClientRect();
        const x = event.clientX - rect.left - rect.width / 2;
        const y = event.clientY - rect.top - rect.height / 2;
        const distance = Math.max(180, Math.hypot(x, y));
        pointer.x = x / distance; pointer.y = y / distance;
        requestRender();
    }
    function release(event) { if (event.pointerType !== 'mouse') resetGaze(); }
    function visibility() {
        cancelAnimationFrame(rafId); rafId = 0;
        last = performance.now();
        idleMotion.reset(last, true);
        if (!document.hidden) requestRender();
    }
    function update(options = {}) {
        const nextState = Object.hasOwn(MASCOT_STATES, options.state) ? MASCOT_STATES[options.state] : 'idle';
        state = nextState;
        glassSphere = options.glassSphere === true;
        if (!glassSphere || glassPalette !== options.glassPalette) glass = null;
        glassPalette = options.glassPalette;
        expressionColor = Array.isArray(options.color) && options.color.length === 3 && options.color.every(Number.isFinite)
            ? options.color.map(value => Math.max(0, Math.min(255, value))) : null;
        canvas.dataset.colorMode = options.colorMode === 'theme' ? 'theme' : 'expression';
        canvas.dataset.state = Object.hasOwn(MASCOT_STATES, options.state) ? options.state : 'idle';
        depth = Math.max(0, Math.min(1, (options.depth ?? 65) / 100));
        canvas.dataset.depth = String(Math.round(depth * 100));
        if (reduced !== !!options.reduced) idleMotion.reset(performance.now(), true);
        reduced = !!options.reduced;
        if (reduced) dragMotion.reset();
        canvas.dataset.playback = reduced ? 'static' : 'animated';
        eyeScale = Math.max(.6, Math.min(1.5, (options.eyeSize ?? 100) / 100));
        shade = Object.hasOwn(SHADES, options.shade) ? options.shade : 'original';
        particleStyle = PARTICLE_KEYS.includes(options.particleStyle) ? options.particleStyle : 'dot';
        particleType = PARTICLE_KEYS.indexOf(particleStyle);
        const nextCount = Math.round(Math.max(200, Math.min(2400, options.particleCount ?? 500)));
        const nextShape = Object.hasOwn(SHAPES, options.shape) ? options.shape : 'cat';
        if (!dots.length || nextCount !== particleCount || nextShape !== shape) {
            const changedShape = nextShape !== shape;
            particleCount = nextCount; shape = nextShape;
            if (changedShape) shapeSince = performance.now() / 1000;
            buildDots(shape);
        }
        canvas.dataset.shape = shape;
        canvas.dataset.particleStyle = particleStyle;
        canvas.dataset.eyeSize = String(Math.round(eyeScale * 100));
        canvas.dataset.shade = shade;
        canvas.style.filter = 'none';
        resize(); requestRender();
    }
    const intersection = typeof IntersectionObserver === 'function'
        ? new IntersectionObserver(entries => {
            inView = entries[0]?.isIntersecting ?? true;
            cancelAnimationFrame(rafId); rafId = 0;
            if (inView) { last = performance.now(); idleMotion.reset(last, true); requestRender(); }
        }) : null;
    intersection?.observe(canvas);
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(resize) : null;
    observer?.observe(canvas);
    window.addEventListener('resize', resize);
    window.addEventListener('pointermove', move, {passive: true});
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', resetGaze);
    window.addEventListener('blur', resetGaze);
    document.documentElement.addEventListener('mouseleave', resetGaze);
    document.addEventListener('visibilitychange', visibility);
    ready = true;
    update(initial);
    return {
        update,
        get faceRgb() {
            const tint = SHADES[shade].tint;
            return (expressionColor || STATES[state].color).map(base =>
                Math.round(tint < 0 ? base * (1 + tint) : base + (255 - base) * tint));
        },
        setDesktopTracking(enabled) {
            desktopTracking = enabled;
            if (!enabled) resetGaze();
        },
        trackCursor(x, y) {
            if (desktopTracking) move({clientX:x, clientY:y});
        },
        setGazeTarget(target) {
            if (target) {
                const rect = canvas.getBoundingClientRect();
                const x = target.x - rect.left - rect.width / 2, y = target.y - rect.top - rect.height / 2;
                const distance = Math.max(180, Math.hypot(x, y));
                gazeTarget = {x:x / distance,y:y / distance};
            } else gazeTarget = null;
            canvas.dataset.gazeSource = gazeTarget ? 'composer' : 'cursor';
            if (gazeTarget) { canvas.dataset.gazeX = String(gazeTarget.x);canvas.dataset.gazeY = String(gazeTarget.y); }
            requestRender();
        },
        beginDrag(x, y) { idleMotion.reset(performance.now()); if (!reduced) dragMotion.begin(x, y); },
        moveDrag(dx, dy) { if (!reduced) { dragMotion.move(dx, dy); requestRender(); } },
        endDrag() { dragMotion.end(); requestRender(); },
        dispose() {
            disposed = true;
            cancelAnimationFrame(rafId);
            observer?.disconnect();
            intersection?.disconnect();
            window.removeEventListener('resize', resize);
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', release);
            window.removeEventListener('pointercancel', resetGaze);
            window.removeEventListener('blur', resetGaze);
            document.documentElement.removeEventListener('mouseleave', resetGaze);
            document.removeEventListener('visibilitychange', visibility);
        }
    };
}

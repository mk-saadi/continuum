function luminance(rgb) {
    return rgb.reduce((sum, value, i) => {
        const c = value / 255;
        return sum + [.2126,.7152,.0722][i] * (c <= .04045 ? c/12.92 : ((c+.055)/1.055)**2.4);
    }, 0);
}

// Resolve the same CSS colors in the app and the isolated companion renderer.
export function mascotTheme(colorMode, glassMode) {
    if (colorMode !== 'theme' && glassMode !== 'theme') return {};
    const style = getComputedStyle(document.documentElement);
    const probe = document.createElement('canvas');
    probe.width = probe.height = 1;
    const ctx = probe.getContext('2d', {willReadFrequently:true});
    function read(name, fallback) {
        ctx.clearRect(0,0,1,1);
        ctx.fillStyle = fallback;
        ctx.fillStyle = style.getPropertyValue('--' + name).trim() || fallback;
        ctx.fillRect(0,0,1,1);
        return Array.from(ctx.getImageData(0,0,1,1).data);
    }
    const accent = read('accent','#5b9bff').slice(0,3);
    const color = colorMode === 'theme' ? accent : null;
    if (glassMode !== 'theme') return {color};
    const backgrounds = ['bg-primary','bg-secondary','bg-tertiary','bg-input'];
    const surface = backgrounds
        .filter(name => style.getPropertyValue('--' + name).trim())
        .map(name => read(name,'transparent'))
        .filter(rgb => rgb[3] === 255)
        .map(rgb => rgb.slice(0,3))
        .reduce((best, rgb) => !best || luminance(rgb) < luminance(best) ? rgb : best, null) || [24,28,34];
    const raised = read('surface-raised','#272c32').slice(0,3);
    const border = read('border','#525866');
    const shadow = read('shadow','#0006');
    const mix = (a,b,t) => a.map((v,i) => Math.round(v*(1-t)+b[i]*t));
    const light = mix([255,255,255],accent,.12);
    const dark = mix(surface,shadow,.78);
    const rim = mix(mix(raised,border,border[3]/255),accent,.32);
    const stops = [mix(surface,light,.08),surface,surface,mix(surface,dark,.12),mix(surface,dark,.24)];
    return {color, glassPalette:{stops,light,dark,rim,opacity:shadow[3]/255,ink:read('text-primary','#eee').slice(0,3)}};
}

const rgba = (rgb,a=1) => 'rgba('+rgb.join(',')+','+a+')';

// Keep indicators at the particle color. Tint only low-contrast lettering toward theme ink.
function readableText(face, surface, ink) {
    const background = luminance(surface) + .05;
    for (let step = 0; step < 10; step++) {
        const tint = face.map((v,i) => Math.round(v + (ink[i]-v)*step/10));
        const ratio = (luminance(tint)+.05)/background;
        if (ratio >= 4.5 || ratio <= 1/4.5) return rgba(tint);
    }
    return rgba(ink);
}

export function hudColors(rgb, palette) {
    const face = rgb ? rgba(rgb) : undefined;
    const vars = {'--face':face};
    if (!palette) return vars;
    const {stops,light,dark,rim,opacity,ink} = palette;
    return {...vars, '--glass-text':rgb && readableText(rgb,stops[2],ink), '--glass-stops':stops.map((rgb,i)=>rgba(rgb)+' '+[0,29,64,92,100][i]+'%').join(','),
        '--glass-rim':rgba(rim), '--glass-light':rgba(light,.36), '--glass-line':rgba(light,.055),
        '--glass-shadow':rgba(dark,opacity), '--glass-ink':rgba(ink)};
}

// Glass layers from Particle Mascot. Rasterize once per backing size so the
// animated particles can move between the shell and its reflection.
export function glassLayers(pixels, palette) {
    const light = palette?.light || [255,255,255];
    const dark = palette?.dark || [0,0,0];
    function layer(padding = 0) {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = Math.round(pixels * (100 + 2 * padding) / 100);
        const g = canvas.getContext('2d');
        const scale = canvas.width / (100 + 2 * padding);
        g.scale(scale, scale);
        g.translate(padding, padding);
        if (padding) {
            // A cast shadow needs room outside the circular clipping path.
            const shadow = g.createRadialGradient(50, 53, 45, 50, 53, 56);
            paint(g, shadow, palette ? [0,.36,.62,.84,1].map((at,i) =>
                [at,rgba(dark, Math.min(1,palette.opacity*1.5)*[1,.72,.35,.08,0][i])]) : [[0,'#000e'],[.36,'#000a'],[.62,'#0005'],[.84,'#0001'],[1,'#0000']], padding);
        }
        g.beginPath();
        g.arc(50, 50, 50, 0, Math.PI * 2);
        g.clip();
        return g;
    }
    function paint(g, gradient, stops, padding = 0) {
        for (const [offset, color] of stops) gradient.addColorStop(offset, color);
        g.fillStyle = gradient;
        g.fillRect(-padding, -padding, 100 + 2*padding, 100 + 2*padding);
    }
    const body = layer(9), gloss = layer();
    paint(body, body.createRadialGradient(34,25,0,50,50,50),
        palette ? palette.stops.map((rgb,i)=>[[0,.29,.64,.92,1][i],rgba(rgb)]) : [[0,'#303036'],[.29,'#16161a'],[.64,'#09090b'],[.92,'#020203'],[1,'#000']]);

    // Light from above left. Fade the rim out on the unlit side.
    paint(gloss, gloss.createRadialGradient(50,50,40,50,50,50),
        palette ? [[0,rgba(light,0)],[.5,rgba(light,.06)],[.9,rgba(light,.32)],[1,rgba(palette.rim,.95)]] :
        [[0,'#ffffff00'],[.5,'#ffffff0a'],[.9,'#ffffff28'],[1,'#ffffff48']]);
    gloss.globalCompositeOperation = 'destination-in';
    paint(gloss, gloss.createLinearGradient(12,12,78,78),
        [[0,'#fff'],[.42,'#ffffff88'],[.75,'#ffffff14'],[1,'#ffffff00']]);
    gloss.globalCompositeOperation = 'source-over';
    paint(gloss, gloss.createRadialGradient(31,26,0,50,50,50),
        palette ? [[0,rgba(dark,0)],[.62,rgba(dark,0)],[.92,rgba(dark,.12)],[1,rgba(palette.rim,.65)]] :
        [[0,'#0000'],[.62,'#0000'],[.92,'#0004'],[1,'#0006']]);

    // Broad softbox reflection with a brighter core, without adding particles.
    function reflection(x, y, width, height, alpha) {
        gloss.save();
        gloss.translate(x, y);
        gloss.rotate(-.63);
        gloss.scale(width, height);
        const reflectionGradient = gloss.createRadialGradient(0,0,0,0,0,1);
        for (const [offset, intensity] of [[0,1],[.2,.85],[.48,.4],[.76,.09],[1,0]])
            reflectionGradient.addColorStop(offset, rgba(light,alpha*intensity));
        gloss.fillStyle = reflectionGradient;
        gloss.fillRect(-1,-1,2,2);
        gloss.restore();
    }
    reflection(32,25,30,19,.13);
    reflection(32,23,16,9,.25);
    reflection(33,22,7,4,.13);
    return {pixels, body:body.canvas, gloss:gloss.canvas};
}

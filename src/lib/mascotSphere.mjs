// Glass layers from Particle Mascot. Rasterize once per backing size so the
// animated particles can move between the shell and its reflection.
export function glassLayers(pixels) {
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
            paint(g, shadow, [[0,'#000e'],[.36,'#000a'],[.62,'#0005'],[.84,'#0001'],[1,'#0000']], padding);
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
        [[0,'#303036'],[.29,'#16161a'],[.64,'#09090b'],[.92,'#020203'],[1,'#000']]);

    // Light from above left. Fade the rim out on the unlit side.
    paint(gloss, gloss.createRadialGradient(50,50,40,50,50,50),
        [[0,'#ffffff00'],[.5,'#ffffff0a'],[.9,'#ffffff28'],[1,'#ffffff48']]);
    gloss.globalCompositeOperation = 'destination-in';
    paint(gloss, gloss.createLinearGradient(12,12,78,78),
        [[0,'#fff'],[.42,'#ffffff88'],[.75,'#ffffff14'],[1,'#ffffff00']]);
    gloss.globalCompositeOperation = 'source-over';
    paint(gloss, gloss.createRadialGradient(31,26,0,50,50,50),
        [[0,'#0000'],[.62,'#0000'],[.92,'#0004'],[1,'#0006']]);

    // Broad softbox reflection with a brighter core, without adding particles.
    function reflection(x, y, width, height, alpha) {
        gloss.save();
        gloss.translate(x, y);
        gloss.rotate(-.63);
        gloss.scale(width, height);
        const light = gloss.createRadialGradient(0,0,0,0,0,1);
        for (const [offset, intensity] of [[0,1],[.2,.85],[.48,.4],[.76,.09],[1,0]])
            light.addColorStop(offset, 'rgba(255,255,255,' + alpha*intensity + ')');
        gloss.fillStyle = light;
        gloss.fillRect(-1,-1,2,2);
        gloss.restore();
    }
    reflection(32,25,30,19,.13);
    reflection(32,23,16,9,.25);
    reflection(33,22,7,4,.13);
    return {pixels, body:body.canvas, gloss:gloss.canvas};
}

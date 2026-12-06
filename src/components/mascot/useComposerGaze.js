import { useEffect } from 'react';

// Watch the local welcome composer's caret without publishing its draft to React
// parents or the global mascot activity store. A text mirror handles real wrapping.
export function useComposerGaze(root, artwork, enabled) {
    useEffect(() => {
        if (!enabled) return;
        const body = root.current?.closest('.chat-conversation-body');
        const input = body?.querySelector('.modern-composer textarea[aria-label="Message"]');
        if (!input) return;
        const mirror = document.createElement('div');
        mirror.setAttribute('aria-hidden', 'true');
        mirror.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;white-space:pre-wrap;overflow-wrap:break-word;min-height:0;max-height:none;height:auto;overflow:visible;';
        const before = document.createTextNode(''), caret = document.createElement('span');
        mirror.append(before, caret);
        document.body.append(mirror);
        let frame, idleTimer;
        let lastDraft = input.value, lastInputAt = -Infinity;
        const update = () => {
            frame = null;
            if (document.activeElement !== input || document.hidden || !input.value.trim() || performance.now() - lastInputAt >= 15000) {
                artwork.current?.setGazeTarget(null);
                return;
            }
            const style = getComputedStyle(input), rect = input.getBoundingClientRect();
            for (const property of ['fontFamily','fontSize','fontWeight','fontStyle','letterSpacing','lineHeight',
                'textIndent','textTransform','tabSize','wordSpacing','direction','boxSizing',
                'paddingTop','paddingRight','paddingBottom','paddingLeft',
                'borderTopWidth','borderRightWidth','borderBottomWidth','borderLeftWidth','borderStyle']) {
                mirror.style[property] = style[property];
            }
            mirror.style.left = `${rect.left}px`;mirror.style.top = `${rect.top}px`;
            mirror.style.width = `${rect.width}px`;
            const position = input.selectionStart ?? input.value.length;
            before.textContent = input.value.slice(0, position);
            caret.textContent = input.value.slice(position) || '\u200b';
            const location = caret.getClientRects()[0] || caret.getBoundingClientRect();
            const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.5;
            artwork.current?.setGazeTarget({
                x:Math.max(rect.left, Math.min(rect.right, location.left - input.scrollLeft)),
                y:Math.max(rect.top, Math.min(rect.bottom, location.top + lineHeight / 2 - input.scrollTop)),
            });
        };
        const schedule = () => { if (frame == null) frame = requestAnimationFrame(update); };
        const typed = event => {
            if (event.type === 'continuum:composer-draft' && input.value === lastDraft) { schedule(); return; }
            lastDraft = input.value;
            clearTimeout(idleTimer);
            lastInputAt = input.value.trim() ? performance.now() : -Infinity;
            if (input.value.trim()) idleTimer = setTimeout(() => {
                lastInputAt = -Infinity;
                artwork.current?.setGazeTarget(null);
            }, 15000);
            schedule();
        };
        input.addEventListener('input', typed);
        input.addEventListener('continuum:composer-draft', typed);
        const events = ['focus','blur','select','keyup','click','scroll'];
        for (const event of events) input.addEventListener(event, schedule);
        const selection = () => { if (document.activeElement === input) schedule(); };
        document.addEventListener('selectionchange', selection);
        document.addEventListener('visibilitychange', schedule);
        window.addEventListener('resize', schedule);
        document.addEventListener('scroll', schedule, true);
        const observer = new ResizeObserver(schedule);observer.observe(input);
        schedule();
        return () => {
            cancelAnimationFrame(frame);clearTimeout(idleTimer);observer.disconnect();mirror.remove();
            input.removeEventListener('input', typed);
            input.removeEventListener('continuum:composer-draft', typed);
            for (const event of events) input.removeEventListener(event, schedule);
            document.removeEventListener('selectionchange', selection);
            document.removeEventListener('visibilitychange', schedule);
            window.removeEventListener('resize', schedule);
            document.removeEventListener('scroll', schedule, true);
            artwork.current?.setGazeTarget(null);
        };
    }, [enabled, root, artwork]);
}

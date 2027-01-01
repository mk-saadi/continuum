// Shared by the React artwork and the standalone companion window.
export function createMascotGreeting(change) {
    let timer, hovering = false, reaction = '';
    function show(next) {
        if (reaction === next) return;
        reaction = next;
        change(next);
    }
    function clear() {
        hovering = false;
        clearTimeout(timer);
        show('');
    }
    return {
        clear,
        get reaction() { return reaction; },
        enter(event, state, busy) {
            if (hovering || event.pointerType === 'touch' || busy || !['idle','sleepy'].includes(state)) return;
            hovering = true;
            clearTimeout(timer);
            if (reaction === 'annoyed') return;
            show('excited');
            timer = setTimeout(() => show('annoyed'), 3000);
        },
        leave() {
            if (!hovering) return;
            hovering = false;
            clearTimeout(timer);
            timer = setTimeout(clear, 2000);
        },
    };
}

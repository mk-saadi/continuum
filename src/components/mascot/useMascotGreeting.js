import { useEffect, useRef, useState } from 'react';

export function useMascotGreeting(activity, enabled = true, restingState = activity.state) {
    const [greeting, setGreeting] = useState('');
    const timer = useRef(null);
    const hovering = useRef(false);
    function clearGreeting() {
        hovering.current = false;
        clearTimeout(timer.current);
        setGreeting('');
    }
    useEffect(() => {
        clearGreeting();
        const visibility = () => { if (document.hidden) clearGreeting(); };
        document.addEventListener('visibilitychange', visibility);
        return () => {
            clearTimeout(timer.current);
            document.removeEventListener('visibilitychange', visibility);
        };
    }, [activity.state, activity.busy, activity.id, enabled, restingState]);
    function onPointerEnter(event) {
        if (!enabled || event.pointerType === 'touch' || activity.busy || !['idle','sleepy'].includes(restingState) || hovering.current) return;
        clearTimeout(timer.current);
        hovering.current = true;
        if (greeting === 'annoyed') return;
        setGreeting('excited');
        timer.current = setTimeout(() => {
            if (hovering.current) setGreeting('annoyed');
        }, 3000);
    }
    function onPointerLeave() {
        if (!hovering.current) return;
        hovering.current = false;
        clearTimeout(timer.current);
        // Let the reaction finish before the renderer eases back to rest.
        timer.current = setTimeout(() => setGreeting(''), 2000);
    }
    const state = greeting && enabled && !activity.busy && ['idle','sleepy'].includes(restingState) ? greeting : restingState;
    return {state, onPointerEnter, onPointerLeave, onPointerCancel: clearGreeting};
}

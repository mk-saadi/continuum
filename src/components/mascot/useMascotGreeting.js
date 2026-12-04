import { useEffect, useRef, useState } from 'react';

export function useMascotGreeting(activity, enabled = true, restingState = activity.state) {
    const [greeting, setGreeting] = useState(false);
    const timer = useRef(null);
    useEffect(() => {
        clearTimeout(timer.current);
        setGreeting(false);
        return () => clearTimeout(timer.current);
    }, [activity.state, activity.busy, activity.id, enabled]);
    function onPointerEnter(event) {
        if (!enabled || event.pointerType === 'touch' || activity.busy || !['idle','sleepy'].includes(restingState)) return;
        clearTimeout(timer.current);
        setGreeting(true);
        timer.current = setTimeout(() => setGreeting(false), 3000);
    }
    const state = greeting && enabled && !activity.busy && ['idle','sleepy'].includes(restingState) ? 'excited' : restingState;
    return {state, onPointerEnter};
}

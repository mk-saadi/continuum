import { useEffect, useState } from 'react';
import { createMascotGreeting } from '../../lib/mascotGreeting.mjs';

export function useMascotGreeting(activity, enabled = true, restingState = activity.state) {
    const [reaction, setReaction] = useState('');
    const [greeting] = useState(() => createMascotGreeting(setReaction));
    useEffect(() => {
        const visibility = () => { if (document.hidden) greeting.clear(); };
        document.addEventListener('visibilitychange', visibility);
        return () => {
            greeting.clear();
            document.removeEventListener('visibilitychange', visibility);
        };
    }, [greeting, activity.state, activity.busy, activity.id, enabled, restingState]);
    const state = reaction && enabled && !activity.busy && ['idle','sleepy'].includes(restingState) ? reaction : restingState;
    return {
        state,
        onPointerEnter: event => { if (enabled) greeting.enter(event, restingState, activity.busy); },
        onPointerLeave: greeting.leave,
        onPointerCancel: greeting.clear,
    };
}

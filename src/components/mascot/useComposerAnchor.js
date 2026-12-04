import { useLayoutEffect, useState } from 'react';

// Follow only layout changes, not streaming text or pointer movement.
export function useComposerAnchor(enabled) {
    const [anchor, setAnchor] = useState(null);
    useLayoutEffect(() => {
        if (!enabled) return;
        let composers = [];
        const measure = () => {
            const composer = composers.find(node => node.checkVisibility());
            const rect = composer?.getBoundingClientRect();
            const next = rect?.width && rect?.height ? {x:rect.left + rect.width / 2,y:rect.top + rect.height / 2} : null;
            setAnchor(old => old?.x === next?.x && old?.y === next?.y ? old : next);
        };
        const resize = new ResizeObserver(measure);
        const discover = () => {
            resize.disconnect();
            composers = [...document.querySelectorAll('.modern-composer')];
            resize.observe(document.body);
            for (const composer of composers) {
                resize.observe(composer);
                if (composer.parentElement) resize.observe(composer.parentElement);
            }
            measure();
        };
        const mutations = new MutationObserver(records => {
            if (records.some(record => record.type === 'attributes' ||
                [...record.addedNodes, ...record.removedNodes].some(node => node.nodeType === 1 &&
                    (node.matches('.modern-composer') || node.querySelector('.modern-composer'))))) discover();
        });
        mutations.observe(document.body, {subtree:true,childList:true,attributes:true,attributeFilter:['aria-hidden']});
        window.addEventListener('resize', measure);
        document.addEventListener('scroll', measure, true);
        discover();
        return () => {
            resize.disconnect(); mutations.disconnect();
            window.removeEventListener('resize', measure);
            document.removeEventListener('scroll', measure, true);
        };
    }, [enabled]);
    return enabled ? anchor : null;
}

import { useLayoutEffect, useState } from 'react';

// A stable portal host keeps the canvas alive while native dialogs open/close.
// Nesting inside the active modal avoids its inert background; a manual popover
// lifts the mascot above the dialog and its backdrop without taking focus.
export function useMascotLayer() {
    const [modalOpen, setModalOpen] = useState(false);
    const [previewOpen, setPreviewOpen] = useState(false);
    const [host] = useState(() => {
        const element = document.createElement('div');
        element.className = 'continuum-mascot-layer';
        element.setAttribute('popover', 'manual');
        element.style.cssText = 'position:fixed;inset:0;margin:0;padding:0;border:0;width:100vw;height:100vh;max-width:none;max-height:none;background:transparent;color:inherit;overflow:visible;pointer-events:none;z-index:2147483647';
        return element;
    });
    useLayoutEffect(() => {
        let dialogs = [];
        function reconcile(records = []) {
            dialogs = dialogs.filter(dialog => dialog.isConnected && dialog.matches(':modal'));
            for (const dialog of document.querySelectorAll('dialog:modal')) {
                if (!dialogs.includes(dialog)) dialogs.push(dialog);
            }
            for (const record of records) {
                const dialog = record.target;
                if (record.attributeName === 'open' && dialog.matches('dialog:modal')) {
                    dialogs = [...dialogs.filter(item => item !== dialog), dialog];
                }
            }
            setModalOpen(dialogs.length > 0);
            // Preview content owns the entire viewer surface, including full view.
            setPreviewOpen(dialogs.some(dialog => dialog.classList.contains('continuum-preview-modal')));
            const parent = dialogs.at(-1) || document.body;
            if (host.parentNode !== parent) {
                if (host.matches(':popover-open')) host.hidePopover();
                parent.appendChild(host);
            }
            if (!host.matches(':popover-open')) host.showPopover();
        }
        reconcile();
        const observer = new MutationObserver(records => {
            const relevant = records.filter(record => {
                if (record.type === 'attributes') return record.target.tagName === 'DIALOG';
                return [...record.addedNodes, ...record.removedNodes].some(node =>
                    node.nodeType === 1 && (node.tagName === 'DIALOG' || node.querySelector('dialog')));
            });
            if (relevant.length) reconcile(relevant);
        });
        observer.observe(document.body, {subtree: true, childList: true, attributes: true, attributeFilter: ['open']});
        return () => {
            observer.disconnect();
            if (host.matches(':popover-open')) host.hidePopover();
            host.remove();
        };
    }, [host]);
    return {host, modalOpen, previewOpen};
}

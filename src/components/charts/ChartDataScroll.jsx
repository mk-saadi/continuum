import React, { useEffect, useRef } from 'react';

function scrollParent(element) {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    if (parent.scrollHeight > parent.clientHeight + 1 && /^(auto|scroll)$/.test(getComputedStyle(parent).overflowY)) return parent;
  }
  return document.scrollingElement;
}

export default function ChartDataScroll({ children }) {
  const container = useRef(null);
  useEffect(() => {
    const element = container.current;
    const wheel = event => {
      // Horizontal table navigation stays native. At a vertical boundary, hand
      // the gesture back to the containing transcript instead of trapping it.
      if (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY) || !event.deltaY) return;
      const unit = event.deltaMode === 1 ? parseFloat(getComputedStyle(element).lineHeight) || 16
        : event.deltaMode === 2 ? element.clientHeight : 1;
      const delta = event.deltaY * unit;
      const atEdge = delta < 0 ? element.scrollTop <= 0.5
        : element.scrollTop + element.clientHeight >= element.scrollHeight - 0.5;
      if (!atEdge) return;
      const parent = scrollParent(element);
      if (!parent || (delta < 0 ? parent.scrollTop <= 0 : parent.scrollTop + parent.clientHeight >= parent.scrollHeight - 0.5)) return;
      event.preventDefault();
      parent.scrollBy({ top: delta, behavior: 'auto' });
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, []);
  return <div ref={container} className="chart-table-scroll">{children}</div>;
}

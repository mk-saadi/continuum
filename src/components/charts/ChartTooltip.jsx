import React, { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { chartTooltipPosition } from '../../lib/charts/chartInteraction.mjs';

export default function ChartTooltip({ id, anchor, bounds, children }) {
  const element = useRef(null);
  const [position, setPosition] = useState(null);
  useLayoutEffect(() => {
    const measure = () => {
      const rect = element.current.getBoundingClientRect();
      const next = chartTooltipPosition(anchor, rect, bounds);
      setPosition(previous => previous?.left === next.left && previous?.top === next.top ? previous : next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element.current);
    return () => observer.disconnect();
  }, [anchor.x, anchor.y, bounds.left, bounds.top, bounds.right, bounds.bottom, children]);
  return createPortal(
    <div className="native-chart chart-tooltip-layer">
      <div id={id} ref={element} className="chart-tooltip material-panel sk-panel" role="tooltip" style={{
        position: 'fixed', maxWidth: Math.min(300, Math.max(0, bounds.right - bounds.left)), left: position?.left ?? 0, top: position?.top ?? 0,
        visibility: position ? 'visible' : 'hidden',
      }}>{children}</div>
    </div>,
    document.body,
  );
}

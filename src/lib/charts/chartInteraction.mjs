// Viewport pixels in and out. Keep tooltips adjacent to the inspection point,
// flipping sides only when the measured tooltip would cross a visible edge.
export function chartTooltipPosition(anchor, size, bounds, gap = 12) {
  const width = Math.max(0, size.width), height = Math.max(0, size.height);
  let left = anchor.x + gap, top = anchor.y + gap;
  if (left + width > bounds.right) left = anchor.x - width - gap;
  if (top + height > bounds.bottom) top = anchor.y - height - gap;
  return {
    left: Math.max(bounds.left, Math.min(left, Math.max(bounds.left, bounds.right - width))),
    top: Math.max(bounds.top, Math.min(top, Math.max(bounds.top, bounds.bottom - height))),
  };
}

export function radarAxisAt(radar, x, y) {
  const dx = x - radar.cx, dy = y - radar.cy;
  if (Math.hypot(dx, dy) > radar.radius + 24) return null;
  const angle = (Math.atan2(dx, -dy) + Math.PI * 2) % (Math.PI * 2);
  return Math.round(angle / (Math.PI * 2) * radar.count) % radar.count;
}

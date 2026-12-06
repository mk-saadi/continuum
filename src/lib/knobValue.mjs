// Snap the continuous drag position before rounding to the field's own step.
// Keyboard changes keep their native step for precise adjustments.
export function knobDragValue(raw, { min, max, step, snapStep = 0, fine = false }) {
  let next = raw;
  if (!fine && snapStep > 0) {
    const point = Math.round(next / snapStep) * snapStep;
    if (point >= min && point <= max && Math.abs(next - point) <= snapStep * 0.22 + 1e-10) next = point;
  }
  const quantum = step === 'any' ? 0 : Number(step);
  if (quantum > 0) next = min + Math.round((next - min) / quantum) * quantum;
  return Number(Math.max(min, Math.min(max, next)).toFixed(10));
}

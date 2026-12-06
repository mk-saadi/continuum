'use strict';
// Process-local, bounded history. No timers, disk writes or network requests.
function createEngineTimingHistory({ limit = 3600, intervalMs = 1000, wallNow = Date.now } = {}) {
  const phases = { input: [], output: [] };
  return {
    record(phase, speed, sampleAt, { final = false } = {}) {
      if (!Number.isFinite(speed) || speed < 0) return;
      const points = phases[phase];
      const point = { time: wallNow(), sampleAt, speed };
      const previous = points.at(-1);
      // Coalesce rapid progress, but retain each completed request's timing.
      if (!final && previous && !previous.final && Math.floor(point.time / intervalMs) === Math.floor(previous.time / intervalMs)) {
        points[points.length - 1] = { ...point, final };
      } else {
        points.push({ ...point, final });
        if (points.length > limit) points.splice(0, points.length - limit);
      }
    },
    snapshot: () => Object.fromEntries(Object.entries(phases).map(([phase, points]) =>
      [phase, points.map(({ final, ...point }) => point)])),
  };
}
module.exports = { createEngineTimingHistory };

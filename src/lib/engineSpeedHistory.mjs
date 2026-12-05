// Only new engine timing samples become points; polling an idle model does
// not fabricate a flat speed history. Histories belong to a process lifetime.
export function updateEngineSpeedHistory(previous, readings, timestamp, limit = 60) {
  const next = {};
  for (const reading of readings) {
    const key = JSON.stringify([reading.modelPath, reading.pid]);
    const old = previous[key] ?? { input: [], output: [] };
    next[key] = {};
    for (const phase of ['input', 'output']) {
      const suffix = phase === 'input' ? 'Input' : 'Output';
      const at = reading[`last${suffix}At`];
      const value = reading[`${reading[`${phase}Live`] ? 'live' : 'last'}${suffix}Speed`];
      const points = old[phase];
      next[key][phase] = Number.isFinite(value) && at != null && (points.at(-1)?.sampleAt !== at || points.at(-1)?.speed !== value)
        ? [...points, { time: timestamp, sampleAt: at, speed: value }].slice(-limit) : points;
    }
  }
  return next;
}

// Page-owned polling may stop and the dashboard may unmount. Keep its bounded
// samples for navigation, but discard them when that model process disappears.
export function createEngineSpeedHistoryStore() {
  let snapshot = {};
  return {
    getSnapshot: () => snapshot,
    retain(engines) {
      const keys = new Set(engines.map(engine => JSON.stringify([engine.modelPath, engine.pid])));
      snapshot = Object.fromEntries(Object.entries(snapshot).filter(([key]) => keys.has(key)));
      return snapshot;
    },
    record(readings, timestamp) {
      snapshot = updateEngineSpeedHistory(snapshot, readings, timestamp);
      return snapshot;
    },
  };
}
export const engineSpeedHistoryStore = createEngineSpeedHistoryStore();

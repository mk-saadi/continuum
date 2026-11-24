'use strict';
// Durations are monotonic. Wall timestamps identify lifecycle entry/return,
// not process spawn/exit. Await windows overlap these stages and are not additive.
function create(now = () => performance.now()) {
  const started = now(), startedAt = new Date().toISOString();
  const stages = { queue_wait_ms: null, preparation_ms: null, recovery_pre_capture_ms: null,
    execution_envelope_ms: null, subprocess_ms: null, result_assembly_ms: null, recovery_finalization_ms: null };
  const add = (key, ms) => { stages[key] = (stages[key] ?? 0) + ms; };
  async function measure(key, work) {
    const began = now();
    try { return await work(); } finally { add(key, now() - began); }
  }
  return { now, started, add, measure, snapshot() {
    return { clock: 'monotonic', scope: 'Native dispatcher entry through operation finalization; upstream approval/model queue not measured. queue_wait_ms covers recovery maintenance admission only.', lifecycle_started_at: startedAt, lifecycle_observed_at: new Date().toISOString(),
      ...Object.fromEntries(Object.entries(stages).map(([key, value]) => [key, value === null ? null : Math.round(value * 1000) / 1000])),
      total_ms: Math.round((now() - started) * 1000) / 1000,
      subprocess_semantics: 'Process runner duration, including spawn, output drain and cancellation cleanup; null when unavailable. Execution envelope includes runner/setup and may overlap it.' };
  } };
}
module.exports = { create };

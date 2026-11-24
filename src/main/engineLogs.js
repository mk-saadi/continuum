// Bounded engine output history. Hidden pages receive no log IPC.
function createEngineLogs({ limit = 2000 } = {}) {
  let entries = [];
  const consumers = new Set();
  const observed = new WeakSet();
  function send(sender, payload) {
    if (sender.isDestroyed()) { consumers.delete(sender); return; }
    sender.send('terminal:output', payload);
  }
  return {
    append(entry) {
      const value = { ...entry, timestamp: entry.timestamp ?? Date.now() };
      entries.push(value);
      if (entries.length > limit) entries.splice(0, entries.length - limit);
      for (const sender of consumers) send(sender, value);
    },
    subscribe(sender) {
      if (!consumers.has(sender)) {
        consumers.add(sender);
        if (!observed.has(sender)) {
          observed.add(sender);
          sender.once('destroyed', () => consumers.delete(sender));
        }
      }
      // Snapshot and subsequent output share one ordered IPC channel.
      send(sender, { entries: entries.slice() });
    },
    unsubscribe(sender) { consumers.delete(sender); },
    clear() {
      entries = [];
      for (const sender of consumers) send(sender, { entries: [] });
    },
  };
}
module.exports = { createEngineLogs };

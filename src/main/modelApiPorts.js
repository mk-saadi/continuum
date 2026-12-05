'use strict';
function validatePort(port) {
  if (port !== null && (!Number.isInteger(port) || port < 1 || port > 65535))
    throw new Error('API port must be an integer from 1 to 65535, or blank for automatic.');
}
function createModelApiPorts({ getEngines = () => [] } = {}) {
  let preferences = {}, database;
  function assertAvailable(modelPath, port) {
    validatePort(port);
    if (port === null) return;
    const engines = [...getEngines()];
    const live = engines.find(engine => engine.modelPath !== modelPath && engine.port === port);
    const reserved = Object.entries(preferences).find(([other, value]) => other !== modelPath && value === port && engines.some(engine => engine.modelPath === other));
    if (live || reserved) throw Object.assign(new Error(`Port ${port} is already used or reserved by another model. Choose a different port.`), { code: 'MODEL_API_PORT_CONFLICT' });
  }
  return {
    load(db) {
      database = db;
      const row = db.prepare("SELECT value_json FROM app_settings WHERE key = ?").get('model-api-ports');
      const stored = row ? JSON.parse(row.value_json) : {};
      preferences = {};
      for (const [key, value] of Object.entries(stored)) {
        try { validatePort(value); preferences[key] = value; } catch { /* Ignore obsolete invalid entries. */ }
      }
    },
    get(modelPath) { return Object.hasOwn(preferences, modelPath) ? preferences[modelPath] : undefined; },
    snapshot() { return { ...preferences }; },
    async allocate(modelPath, defaultPort, probe) {
      const saved = this.get(modelPath);
      let reassigned = false;
      if (saved !== undefined || defaultPort === null) {
        const requested = saved !== undefined ? saved : null;
        try { assertAvailable(modelPath, requested); }
        catch (error) {
          if (error.code !== 'MODEL_API_PORT_CONFLICT') throw error;
          reassigned = true;
        }
        if (!reassigned) return probe(requested);
      }
      // Saved ports from a different loading order may now belong to another
      // model. Reassign only that collision; manual saves stay strict.
      const basePort = defaultPort ?? 8080;
      for (let candidate = basePort; candidate <= 65535; candidate += 1010) {
        try { assertAvailable(modelPath, candidate); }
        catch (error) {
          if (error.code !== 'MODEL_API_PORT_CONFLICT') throw error;
          continue;
        }
        try {
          const port = await probe(candidate);
          if (reassigned) this.save(modelPath, port);
          return port;
        }
        catch (error) {
          // Preserve the configured primary-port error; skip busy secondary ports.
          if ((!reassigned && candidate === basePort) || error.code !== 'EADDRINUSE') throw error;
        }
      }
      throw new Error('No free API port remains in the default sequence. Configure a different port.');
    },
    assertAvailable,
    save(modelPath, port) {
      assertAvailable(modelPath, port);
      if (!database) throw new Error('API settings are not ready.');
      const next = { ...preferences, [modelPath]: port };
      database.prepare('INSERT INTO app_settings(key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json').run('model-api-ports', JSON.stringify(next));
      preferences = next;
      return { port };
    },
  };
}
module.exports = { createModelApiPorts, validatePort };

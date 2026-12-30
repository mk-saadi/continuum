'use strict';
const { randomUUID } = require('node:crypto');
const { modes, labels } = require('../lib/permissionModes.json');
const custom = id => typeof id === 'string' && /^permission-[a-f0-9-]{36}$/.test(id);
const actions = ['inherit', 'allow', 'ask', 'deny'];
const externalKey = (server, name) => JSON.stringify([server, name]);
// One snapshot per open settings database. The main process owns all edits.
let cached;
function list() {
  const store = require('./db');
  if (!store.isInitialized?.()) return [];
  if (cached?.connection.open) return cached.rows;
  const statement = store.db.prepare("SELECT value_json FROM app_settings WHERE key='permission_modes'");
  const rows = JSON.parse(statement.get()?.value_json ?? '[]');
  const connection = statement.database;
  if (connection) cached = { connection, rows };
  return rows;
}
function find(id) { return custom(id) && list().find(entry => entry.id === id); }
const valid = id => modes.includes(id) || !!find(id);
function catalog() {
  const tools = require('./toolProfileCatalog').catalog('workspace').tools.map(t => t.name).filter(name => name !== 'ask_user').sort();
  const external = [];
  for (const [server, connection] of require('./mcpManager').servers ?? [])
    for (const tool of connection.tools ?? []) external.push({ key:externalKey(server, tool.name), label:server+' / '+tool.name });
  return { modes:list(), tools, external };
}
function write(rows, id) {
  require('./db').db.prepare("INSERT INTO app_settings(key,value_json) VALUES('permission_modes',?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json").run(JSON.stringify(rows));
  cached = null;
  require('./lspExecutionContext').invalidateCustom(id);
}
function save(input) {
  const rows = list();
  const { id = 'permission-'+randomUUID(), base, defaults, perTool } = input;
  const label = typeof input.label === 'string' && input.label.trim();
  const existing = rows.find(row => row.id === id);
  if (!label || label.length > 60 || /[\x00-\x1f]/.test(label) || !modes.includes(base) ||
      (input.id !== undefined && !existing) || (!existing && rows.length >= 50) ||
      [...Object.values(labels), ...rows.filter(row=>row.id!==id).map(row=>row.label)].some(l=>l.toLowerCase()===label.toLowerCase()) ||
      !actions.includes(defaults?.native) || !actions.includes(defaults?.external) ||
      !perTool || Object.getPrototypeOf(perTool) !== Object.prototype)
    throw Error('Choose a unique mode name, built-in preset and valid defaults.');
  const { tools, external } = catalog();
  const keys = new Set([...tools,...external.map(t=>t.key),...Object.keys(existing?.perTool ?? {})]);
  for (const [key,value] of Object.entries(perTool))
    if (!keys.has(key) || !actions.includes(value)) throw Error('Unknown tool or permission rule.');
  const entry = { id,label,base,defaults:{native:defaults.native,external:defaults.external},perTool };
  write([...rows.filter(row=>row.id!==id),entry],id);
  return entry;
}
function remove(id) {
  if (!find(id)) throw Error('Unknown custom mode.');
  write(list().filter(row=>row.id!==id),id);
}
// Keep the selected ID on grants. Only the tool being evaluated gets this preset.
function resolve(id, name, native=true, server, root, args) {
  if (!custom(id)) return { mode:id };
  const entry = find(id);
  if (!entry) return { mode:'read_only' };
  const key = native && ['apply_patch','str_replace_editor'].includes(name) ? 'edit_project_files'
    : native && name === 'manage_mcp_servers' && ['inspect','search','activate'].includes(args?.action) ? 'mcp_tools'
    : native ? require('./consolidatedTools').migratedNames([name])[0] ?? name : externalKey(server,name);
  const rule = Object.hasOwn(entry.perTool,key) ? entry.perTool[key] : entry.defaults[native?'native':'external'];
  let mode = entry.base;
  if (rule === 'allow' || rule === 'ask') {
    if (mode !== 'full_access') mode = root ? 'workspace_write' : 'ask_approval';
    if (native && name === 'delete_project_file' && rule === 'ask') mode = 'ask_approval';
  }
  if (mode === 'workspace_write' && !root) mode = 'ask_approval';
  return { mode, rule };
}
function crewWritable(id) {
  const {mode,rule} = resolve(id,'manage_crew',true,null,true);
  return mode !== 'read_only' && rule !== 'deny';
}
function lsp(id) {
  const {rule,mode} = resolve(id,'code_intelligence',true,null,true);
  return rule !== 'deny' && ['workspace_write','full_access'].includes(mode);
}
function shell(id, root) {
  const {rule,mode} = resolve(id,'execute_command',true,null,root);
  return rule === 'deny' ? 'read_only' : mode;
}
module.exports = { crewWritable, lsp, shell, custom, list, valid, find, catalog, save, remove, resolve };

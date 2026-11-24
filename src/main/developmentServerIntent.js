'use strict';
// A deliberately small shell lexer, not a security policy. Unsupported shell
// expansion/grouping is left unclassified rather than guessing at its effects.
function tokens(command) {
  if (typeof command !== 'string' || command.length > 200000) return null;
  const out = []; let word = '', started = false, quote = null;
  const flush = () => { if (started) out.push({word}); word = ''; started = false; };
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (c === '\\' && quote !== "'") { if (++i >= command.length) return null; word += command[i]; started = true; continue; }
    if (quote) { if (c === quote) quote = null; else { if (quote === '"' && /[$`]/.test(c) && !(c === '$' && command[i + 1] === '!')) return null; word += c; } continue; }
    if (c === "'" || c === '"') { quote = c; started = true; continue; }
    if (/[$`(){}]/.test(c) && !(c === '$' && command[i + 1] === '!')) return null;
    if (c === '#' && !started) { while (i < command.length && command[i] !== '\n') i++; flush(); out.push({op:';'}); continue; }
    if (c === '\n' || /[;&|<>]/.test(c)) {
      if (/[<>]/.test(c) && started && /^\d+$/.test(word)) { word = ''; started = false; }
      flush(); let op = c === '\n' ? ';' : c;
      if (command[i + 1] === c && /[&|<>]/.test(c)) op += command[++i];
      else if (/[<>]/.test(c) && command[i + 1] === '&') op += command[++i];
      if (op === '<<') return null; // Here-document contents are data, not launch intent.
      out.push({op}); continue;
    }
    if (/\s/.test(c)) flush(); else { word += c; started = true; }
  }
  if (quote) return null; flush(); return out;
}
function inspect(command) {
  const lexed = tokens(command); if (!lexed) return null;
  let segment = [], found = [];
  function consume(op) {
    // Strip only simple redirections, including fd duplication (2>&1).
    const words = [];
    for (let i = 0; i < segment.length; i++) {
      if (segment[i].op && /^[<>]/.test(segment[i].op)) { i++; continue; }
      if (segment[i].op) return;
      words.push(segment[i].word);
    }
    let wrapped = false;
    while (['nohup', 'setsid'].includes(words[0])) { wrapped = true; words.shift(); while (words[0]?.startsWith('-')) words.shift(); }
    let args;
    if (['vite', './node_modules/.bin/vite'].includes(words[0])) args = words.slice(1);
    else if (['npx', 'pnpm', 'yarn', 'bun'].includes(words[0]) && words[1] === 'vite') args = words.slice(2);
    else if (['npm', 'pnpm', 'yarn', 'bun'].includes(words[0]) && ((words[1] === 'run' && ['dev', 'serve', 'start'].includes(words[2])) || ['dev', 'serve', 'start'].includes(words[1]))) args = words.slice(words[1] === 'run' ? 3 : 2);
    if (!args || args.some(a => ['--help', '-h', '--version', '-v', 'build'].includes(a))) return;
    const ports = args.flatMap((a, i) => a === '--port' ? [args[i + 1]] : a.startsWith('--port=') ? [a.slice(7)] : []).filter(p => /^\d+$/.test(p || '') && +p > 0 && +p <= 65535).map(Number);
    found.push({kind:'development_server', ports:[...new Set(ports)], detached: wrapped || op === '&'});
  }
  for (const token of lexed) {
    if (token.op && [';', '&', '&&', '||', '|'].includes(token.op)) { consume(token.op); segment = []; }
    else segment.push(token);
  }
  consume(null);
  return found.length === 1 ? found[0] : null;
}
const recovery = 'Start the server directly with background:true, survive_run_completion:true, wait_for_completion:false. Remove inner shell detachment and keep the managed operation alive. Use the returned command ID, wait for readiness, then navigate. Do not retry raw localhost, sandbox IPs, or browser resets until the server lifecycle is corrected.';
function validate(args) {
  const intent = inspect(args.command);
  if (!intent?.detached) return null;
  return {success:false, code:'INVALID_SERVER_LIFECYCLE', stage:'argument_validation', executionStarted:false, executionStatus:'validation_error', error:'A detached development-server shell wrapper can complete without retaining managed preview authority.', suggested_action:recovery, example:{command:'cd <project-directory> && npm run dev -- --port <port> --strictPort', background:true, survive_run_completion:true, wait_for_completion:false}};
}
module.exports = {inspect, validate, recovery};

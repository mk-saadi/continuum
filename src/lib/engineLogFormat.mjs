const ansi = /\x1b\[[0-?]*[ -/]*[@-~]/g;
export function engineLogLevel(text) {
  const explicit = text.match(/^(?:\d[\d.: -]*\s+)?(?:\[(TRACE|DEBUG|INFO|WARN(?:ING)?|ERROR|FATAL)\]|([TDIWEF])\s)/i);
  const level = explicit?.[1]?.toUpperCase() || ({ T: 'TRACE', D: 'DEBUG', I: 'INFO', W: 'WARN', E: 'ERROR', F: 'FATAL' })[explicit?.[2]?.toUpperCase()];
  if (level) return level === 'WARNING' ? 'WARN' : level;
  if (/(?:^\[error\]|\bfatal error\b|\berror:|\bfailed to\b|\bexception:)/i.test(text)) return 'ERROR';
  if (/\bwarning:/i.test(text)) return 'WARN';
  return 'INFO'; // llama.cpp writes ordinary diagnostics to stderr too.
}
export function formatEngineLogs(entries) {
  const rows = [];
  const pending = new Map();
  for (const entry of entries) {
    const source = JSON.stringify([entry.modelPath, entry.pid, entry.stream]);
    const parts = entry.data.replace(ansi, '').split(/\r\n|\n|\r/);
    parts.forEach((text, index) => {
      if (index === parts.length - 1 && !text) return;
      const previous = pending.get(source);
      if (index === 0 && previous && !previous.complete && previous.stream === entry.stream) {
        previous.text += text;
        previous.complete = parts.length > 1;
        previous.level = engineLogLevel(previous.text);
      } else {
        const row = { text, timestamp: entry.timestamp, stream: entry.stream, modelPath: entry.modelPath, modelName: entry.modelName, pid: entry.pid, level: engineLogLevel(text), complete: index < parts.length - 1 };
        rows.push(row);
        pending.set(source, row);
      }
    });
  }
  return rows;
}
export function engineLogTime(timestamp) {
  return Number.isFinite(timestamp) ? new Date(timestamp).toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—';
}

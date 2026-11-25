// Unwrap MCP text blocks without discarding the original result used by Raw result.
export function readableToolResult(result) {
  let value = result;
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch { return null; }
  }
  if (!value || typeof value !== 'object' || !Array.isArray(value.content)) return null;
  const text = value.content.filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => block.text).join('\n\n');
  return text.trim() ? text : null;
}

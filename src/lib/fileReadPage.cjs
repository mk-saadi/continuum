'use strict';

// Workspace text pages only. The wire allowance covers worst-case JSON escaping
// plus range metadata; full-request context-fit checks remain authoritative.
const DEFAULT_LINES = 600;
const MAX_LINES = 1200;
const MAX_TEXT_CHARS = 60000; // UTF-16 units; char_start uses Unicode code points.
const MAX_WIRE_CHARS = MAX_TEXT_CHARS * 8 + 20000;
function parseFilePage(value) {
  try {
    const page = typeof value === 'string' ? JSON.parse(value) : value;
    if (!page || typeof page !== 'object' || typeof page.content !== 'string' ||
        !Number.isSafeInteger(page.total_lines) || !Number.isSafeInteger(page.actual_start_line) ||
        !Number.isSafeInteger(page.actual_end_line)) return null;
    return page;
  } catch { return null; }
}

// A contiguous prefix with truthful source coordinates. Never manufacture a
// head/tail excerpt while retaining the original page's continuation cursor.
function boundFilePage(content, fits, notice = '') {
  const page = parseFilePage(content);
  if (!page) return null;
  if (fits(content)) return content;
  const source = page.content;
  const wrap = count => {
    let text = source.slice(0, count);
    if (/[\uD800-\uDBFF]$/.test(text)) text = text.slice(0, -1);
    // Prefer complete lines; if even one line cannot fit, use the existing
    // code-point continuation contract for that line instead.
    const newline = text.lastIndexOf('\n');
    if (newline >= 0) text = text.slice(0, newline + 1);
    const complete = text.endsWith('\n');
    const lines = text ? (text.match(/\n/g)?.length ?? 0) + (complete ? 0 : 1) : 0;
    const end = lines ? page.actual_start_line + lines - 1 : null;
    const partial = !complete;
    return JSON.stringify({ ...page, content: text,
      actual_start_line: lines ? page.actual_start_line : null, actual_end_line: end, end_line: end,
      line_numbers: Array.from({ length: lines }, (_, i) => page.actual_start_line + i),
      has_more: true, next_start_line: partial ? page.actual_start_line : end + 1,
      char_start: page.char_start ?? 0,
      next_char_start: partial ? (page.char_start ?? 0) + Array.from(text).length : null,
      partial_line: partial || (page.char_start ?? 0) > 0,
      content_truncated: true, truncated: true, context_excerpt: true, context_trimmed: true,
      character_limit_applied: true, truncation_reason: 'context_limit',
      continuation: 'Use next_start_line; when next_char_start is non-null, read that single line with char_start=next_char_start.',
      ...(notice ? { source_evidence: notice.trim() } : {}),
    });
  };
  if (!fits(wrap(0))) return null;
  let low = 0, high = source.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (fits(wrap(middle))) low = middle; else high = middle - 1;
  }
  if (low === 0 && source.length) return JSON.stringify({
    success: false, code: 'FILE_PAGE_CONTEXT_TOO_SMALL', content_truncated: true,
    requested_start_line: page.requested_start_line ?? page.start_line,
    requested_end_line: page.requested_end_line ?? page.end_line,
    error: 'The output guard cannot fit source content with its pagination metadata. Increase available context or request a narrower range; do not repeat this page unchanged.',
  });
  return wrap(low);
}
// Child IPC preview only; source coordinates describe the original result.
function previewFilePage(value, limit) {
  const page = parseFilePage(value);
  if (!page) return null;
  const metadata = { ...page, content: '', display_preview: true };
  delete metadata.line_numbers; // range metadata suffices for display
  const fits = text => JSON.stringify({ ...metadata, content: text }).length <= limit;
  if (!fits('')) return null;
  let low = 0, high = page.content.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (fits(page.content.slice(0, middle))) low = middle; else high = middle - 1;
  }
  let text = page.content.slice(0, low);
  if (/[\uD800-\uDBFF]$/.test(text)) text = text.slice(0, -1);
  return JSON.stringify({ ...metadata, content: text, display_preview: text.length < page.content.length });
}
module.exports = { DEFAULT_LINES, MAX_LINES, MAX_TEXT_CHARS, MAX_WIRE_CHARS, parseFilePage, boundFilePage, previewFilePage };

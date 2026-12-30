'use strict';
const mcp = require('./googleMcp');

// Keep the batch reference out of normal prompts. Only these document-local
// requests can be issued. The target and write control belong to Continuum.
const edits = new Set([
  'insertText', 'deleteContentRange', 'replaceAllText', 'updateTextStyle',
  'updateParagraphStyle', 'createParagraphBullets', 'deleteParagraphBullets',
  'insertInlineImage', 'replaceImage', 'insertPageBreak', 'insertTable',
  'insertTableRow', 'insertTableColumn', 'deleteTableRow', 'deleteTableColumn',
  'updateTableCellStyle', 'updateTableColumnProperties', 'updateTableRowStyle',
  'mergeTableCells', 'unmergeTableCells', 'addDocumentTab', 'deleteTab',
  'updateDocumentTabProperties',
]);

function help() {
  const range = { tabId: 'TAB', startIndex: 1, endIndex: 6 };
  const location = { tabId: 'TAB', index: 1 };
  return {
    usage: 'Get doc_structure first. Send edit_doc with id, revisionId and requests. Each example is independent. Indexes are UTF-16, end exclusive. Use actual tab IDs inside each request. Changes run in order. Apply later ranges first to avoid shifting earlier indexes.',
    supported: [...edits],
    examples: [
      { insertText: { location, text: 'Hello' } },
      { deleteContentRange: { range } },
      { replaceAllText: { containsText: { text: 'old', matchCase: true }, replaceText: 'new', tabsCriteria: { tabIds: ['TAB'] } } },
      { updateTextStyle: { range, textStyle: { bold: true, italic: true, underline: true, fontSize: { magnitude: 12, unit: 'PT' } }, fields: 'bold,italic,underline,fontSize' } },
      { updateParagraphStyle: { range, paragraphStyle: { namedStyleType: 'HEADING_1' }, fields: 'namedStyleType' } },
      { createParagraphBullets: { range, bulletPreset: 'BULLET_DISC_CIRCLE_SQUARE' } },
      { createParagraphBullets: { range, bulletPreset: 'NUMBERED_DECIMAL_ALPHA_ROMAN' } },
      { insertTable: { location, rows: 2, columns: 3 } },
      { insertInlineImage: { location, uri: 'https://example.org/image.png' } },
      { addDocumentTab: { tabProperties: { title: 'Notes' } } },
    ],
  };
}

function batch(requests) {
  if (!Array.isArray(requests) || !requests.length)
    throw Error('Provide a non-empty requests array. See doc_help.');
  for (const item of requests) {
    const keys = Object.keys(item || {});
    const op = keys[0];
    const value = item?.[op];
    if (keys.length !== 1 || !edits.has(op) || !value || typeof value !== 'object' || Array.isArray(value))
      throw Error('Each request must contain one supported Docs edit. See doc_help.');
    if (['insertInlineImage', 'replaceImage'].includes(op) && !/^https:\/\//i.test(value.uri))
      throw Error('Provide a publicly accessible HTTPS image URI.');
  }
  return requests;
}

function flatten(tabs = []) {
  return tabs.flatMap(t => [t, ...flatten(t.childTabs)]);
}

function plain(elements) {
  return elements.map(e => {
    if (e.table) return e.table.tableRows.map(row =>
      row.tableCells.map(cell => plain(cell.content)).join('\t')).join('\n');
    return (e.paragraph?.elements || []).map(p => p.textRun?.content || '').join('');
  }).join('');
}

async function document(a, documentId, revision) {
  const call = (name, args) => mcp.call('docs', name, { documentId, ...args }, revision);
  const write = (requests, requiredRevisionId) => {
    if (!requiredRevisionId) throw Error('Google Docs did not return a usable revision. No edits applied.');
    return call('update_doc', { requests, writeControl: { requiredRevisionId } });
  };
  if (a.operation === 'edit_doc') {
    if (!a.revisionId || a.tabId)
      throw Error('Use revisionId from doc_structure and place tab IDs inside requests. See doc_help.');
    return write(batch(a.requests), a.revisionId);
  }
  if (!['read', 'doc_structure', 'update'].includes(a.operation))
    throw Error('Invalid document operation.');
  const result = await call('read_doc', { commentsIncluded: a.includeComments });
  const doc = result.content || result;
  const tabs = flatten(doc.tabs);
  const tab = a.tabId ? tabs.find(t => t.tabId === a.tabId) : tabs[0];
  if (a.tabId && !tab) throw Error('Unknown Docs tab. Read the document to list tab IDs.');
  const content = tab ? tab.documentTab?.body?.content : doc.body?.content;
  if (!content?.length) throw Error('Google Docs did not return document structure.');
  const tabRef = tab?.tabId ? { tabId: tab.tabId } : {};
  if (a.operation !== 'update') {
    return {
      title: doc.title, revisionId: doc.revisionId, ...tabRef,
      tabs: tabs.map(({ tabId, title, parentTabId }) => ({ tabId, title, parentTabId })),
      ...(a.includeComments && { comments: doc.comments || result.comments }),
      ...(a.operation === 'doc_structure' ? { content } : { text: plain(content).slice(0, 30000) }),
    };
  }
  if (!a.body?.trim()) throw Error('Missing required text.');
  if (a.revisionId && a.revisionId !== doc.revisionId)
    throw Error('Document changed. Read again before editing.');
  const endIndex = content.at(-1).endIndex - 1;
  if (!Number.isInteger(endIndex) || endIndex < 1)
    throw Error('Google Docs did not return a usable revision. No edits applied.');
  const requests = [];
  if (a.replace && endIndex > 1)
    requests.push({ deleteContentRange: { range: { ...tabRef, startIndex: 1, endIndex } } });
  requests.push({ insertText: { location: { ...tabRef, index: a.replace ? 1 : endIndex }, text: a.body } });
  return write(requests, doc.revisionId);
}

module.exports = { help, document };

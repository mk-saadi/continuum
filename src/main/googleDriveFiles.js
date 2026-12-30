'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const auth = require('./googleAuth');

// File bytes stay in the main process. Never use a model-supplied local path.
function check(revision) {
  if (auth.revision() !== revision) throw Error('Google settings changed.');
}

async function uploadContent(a, revision) {
  if (a.body != null)
    return { textContent: a.body, contentMimeType: a.mimeType || 'text/plain' };
  if (!a.mimeType) throw Error('Specify mimeType to choose a local file for upload.');
  const { canceled, filePaths } = await require('electron').dialog.showOpenDialog({
    title: 'Choose a file to upload to Google Drive',
    buttonLabel: 'Upload to Drive', properties: ['openFile'],
  });
  check(revision);
  if (canceled || !filePaths?.length) throw Error('Drive upload cancelled.');
  const handle = await fs.open(filePaths[0], 'r');
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > 32 * 1024 * 1024)
      throw Error('Choose a regular file up to 32 MiB for this in-memory upload.');
    const base64Content = await handle.readFile('base64');
    return { base64Content, contentMimeType: a.mimeType };
  } finally {
    await handle.close();
  }
}

async function saveDownload(data, revision) {
  if (typeof data.content !== 'string' || !/^[a-zA-Z0-9+/]*={0,2}$/.test(data.content))
    throw Error('Google did not return valid file content.');
  const bytes = Buffer.from(data.content, 'base64');
  if (bytes.toString('base64').replace(/=+$/, '') !== data.content.replace(/=+$/, ''))
    throw Error('Invalid Drive download.');
  const suggested = path.basename(data.title || 'download')
    .replace(/[\\/:*?"<>|\x00-\x1f\u202a-\u202e\u2066-\u2069]/g, '_').replace(/^\.+/, '');
  const { canceled, filePath } = await require('electron').dialog.showSaveDialog({
    title: 'Save Google Drive download', defaultPath: suggested || 'download',
  });
  check(revision);
  if (canceled || !filePath) throw Error('Drive download cancelled.');
  await fs.writeFile(filePath, bytes, { flag: 'wx', mode: 0o600 });
  return { saved: true, name: path.basename(filePath), bytes: bytes.length, mimeType: data.mimeType };
}
module.exports = { uploadContent, saveDownload };

'use strict';
const path = require('node:path');
const fs = require('node:fs/promises');
const {pathToFileURL, fileURLToPath} = require('node:url');
const {homedir} = require('node:os');

// Only the trusted address bar can use this result for navigation. Other
// callers reject path-like input before the web search fallback.
function localAddress(value) {
  if (typeof value !== 'string') return null;
  let input = value.trim().replace(/^(["'])(.*)\1$/s, '$2');
  if (/^file:/i.test(input)) {
    if (!/^file:\//i.test(input)) throw Error('Enter an absolute file URL.');
    const url = new URL(input);
    if (url.hostname) throw Error('Network file shares are not supported.');
    input = fileURLToPath(url);
  } else if (/^~[\\/]/.test(input)) input = path.join(homedir(), input.slice(2));
  else if (!/^(?:[\\/]|[a-z]:[\\/]|\.{1,2}[\\/])/i.test(input)) return null;
  if (!path.isAbsolute(input) || /^[\\/]{2}/.test(input) || input.includes('\0')) {
    throw Error('Enter an absolute file path on this computer.');
  }
  return pathToFileURL(input).href;
}

async function localPreview(url) {
  const name = fileURLToPath(url);
  const stat = await fs.stat(name).catch(error => {
    if (error.code === 'ENOENT') throw Error('File not found. Check the path and try again.');
    if (error.code === 'EACCES') throw Error('Continuum does not have permission to read this file.');
    throw error;
  });
  if (!stat.isFile()) throw Error('Choose a file instead of a folder.');
  // Never give a scriptable local document Chromium file-origin privileges.
  const text = /\.(?:md|log|csv|json|xml|css|jsx?|tsx?|py|yaml|yml)$/i.test(name);
  if (text || /\.(?:html?|svg)$/i.test(name)) {
    if (stat.size > 4 * 1024 * 1024) throw Error('This document exceeds the 4 MB preview limit.');
    const source = await fs.readFile(name,'utf8');
    // Keep the opaque data: origin. Inline code and HTTPS dependencies can
    // render standalone HTML without granting scripts access to sibling files.
    const resources = /\.svg$/i.test(name)
      ? "style-src 'unsafe-inline'; img-src data:"
      : "script-src 'unsafe-inline' https:; style-src 'unsafe-inline' https:; img-src data: blob: https:; font-src data: https:; media-src blob: data: https:";
    const policy = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; ${resources}; base-uri 'none'; form-action 'none'">`;
    const preview = text ? 'data:text/plain;charset=utf-8,' + encodeURIComponent(source) : 'data:text/html;charset=utf-8,' + encodeURIComponent(policy + source);
    return preview + '#local-' + require('node:crypto').randomUUID();
  }
  if (!/\.(?:png|jpe?g|gif|webp|avif|bmp|ico|pdf|txt|mp4|webm|mp3|wav|ogg|m4a|flac)$/i.test(name)) {
    throw Error('This file type cannot be previewed in the browser.');
  }
  return url;
}

// Decode in the guest so remote icons never load in the app renderer.
// Only a bounded PNG crosses the bridge or enters the saved tab record.
async function siteIcon(wc, candidates) {
  const urls = candidates.filter(value => value.length < 65536 && /^(https?:|data:image\/)/i.test(value)).slice(0,4);
  if (!urls.length) return null;
  return wc.executeJavaScriptInIsolatedWorld(1003,[{code:`(async () => {
    for (const url of ${JSON.stringify(urls)}) {
      try {
        const image = new Image();
        image.crossOrigin = 'anonymous';
        image.referrerPolicy = 'no-referrer';
        image.src = url;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 32;
        canvas.getContext('2d').drawImage(image,0,0,32,32);
        return canvas.toDataURL();
      } catch {}
    }
    return null;
  })()`}]);
}

module.exports = {localAddress,localPreview,siteIcon};

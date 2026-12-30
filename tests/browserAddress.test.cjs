const test = require('node:test');
const assert = require('node:assert/strict');
const {localAddress} = require('../src/main/browserAddress');
const {browserUrl} = require('../src/main/browserPane');
const {pathToFileURL} = require('node:url');
const path = require('node:path');
const os = require('node:os');

test('local paths never fall back to search, even if quoted or missing', () => {
  const file = path.join(os.homedir(),'Pictures','Screenshot #1 50%.png');
  for (const value of [file, '"'+file+'"', "'"+file+"'",pathToFileURL(file).href,'~/Pictures/Screenshot #1 50%.png']) {
    assert.equal(localAddress(value),pathToFileURL(file).href);
    assert.throws(()=>browserUrl(value));
  }
  for (const value of ['file://otherhost/path','../photo.png','./notes.txt','\\\\server\\file','/missing path','C:\\My Files\\test.png']) assert.throws(()=>browserUrl(value));
  assert.equal(localAddress('cats and dogs'),null);
  assert.equal(browserUrl('cats and dogs'),'https://www.google.com/search?q=cats%20and%20dogs');
});

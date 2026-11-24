const test = require('node:test');
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const path = require('node:path');
test('preview bridge connects IPv4/IPv6 localhost and retains command ownership checks', {skip:process.platform!=='linux'}, () => {
  const result=spawnSync('/usr/bin/python3',['-B',path.join(__dirname,'helpers/previewBridgeChecks.py')],{encoding:'utf8',timeout:15000});
  assert.equal(result.status,0,result.stdout+result.stderr);
});

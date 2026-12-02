'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {decideToolApproval:decide} = require('../src/main/toolApprovalPolicy');
test('native and external web retrieval needs no confirmation in all modes and dispatch phases', () => {
  for (const mode of ['read_only','ask_approval','workspace_write','full_access']) {
    for (const stage of ['evaluate','base','mcp_dispatch']) {
      for (const tool of stage === 'mcp_dispatch' ? [] : ['web_search','get_single_web_page_content','extract_web_page_data'])
        assert.equal(decide({tool,args:{query:'weather'},native:true,mode,stage}).decision,'allow');
      for (const tool of ['web_search','google_search','brave_web_search','fetch','fetch_url'])
        assert.equal(decide({tool,args:{query:'weather',url:'https://example.com'},native:false,mode,stage}).decision,'allow');
    }
  }
});
test('web exception does not authorize mutation wrappers or browser interaction', () => {
  for (const tool of ['browser_click','browser_evaluate','execute_command','send_email','delete_file'])
    assert.notEqual(decide({tool,native:false,mode:'read_only'}).decision,'allow');
  for (const args of [{method:'POST'}, {body:'data'}, {options:{script:'code'}}, {action:'delete'}])
    assert.equal(decide({tool:'fetch',args,native:false,mode:'read_only'}).decision,'block');
  assert.equal(decide({tool:'web_search',native:false,annotations:{destructiveHint:true},mode:'read_only'}).decision,'block');
});

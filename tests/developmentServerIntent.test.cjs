const test = require('node:test');
const assert = require('node:assert/strict');
const {inspect, validate} = require('../src/main/developmentServerIntent');
test('exact detached launch is actionable without execution or reconstruction', () => {
 const result = validate({command:'cd /home/mk_saadi/projects/test-projects/aero-skeu/aero-skeu-exp && npx vite --port 5174 --host 2>/dev/null &\necho "STARTED_PID=$!"',background:true,wait_for_completion:false,survive_run_completion:true});
 assert.equal(result.code, 'INVALID_SERVER_LIFECYCLE'); assert.equal(result.executionStarted,false);
 assert.match(result.suggested_action,/returned command ID/);
});
test('server wrappers are recognized conservatively',()=>{
 for(const command of ['nohup npx vite --port 5174 > /tmp/log 2>&1 &','setsid npm run dev -- --port=5174', 'vite --port 5174 &']) assert.equal(validate({command}).code,'INVALID_SERVER_LIFECYCLE');
});
test('operators, strings, finite commands and redirection remain allowed',()=>{
 for(const command of ['cd app && npx vite --port 5174','vite --port 5174 > server.log 2>&1','echo "vite --port 5174 &"','echo "&"','nohup sleep 1 &','setsid echo --port 5174','cat example.txt','cat <<EOF\nvite --port 5174 &\nEOF','npx vite build','vite --help']) assert.equal(validate({command}),null,command);
 assert.deepEqual(inspect('cd "app & stuff" && vite --port=5174 > server.log').ports,[5174]);
 assert.deepEqual(inspect('vite --port 5174 > server.log 2>&1').ports,[5174]);
 assert.equal(inspect('echo "--port 5174"'),null);
});

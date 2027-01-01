const test = require('node:test');
const assert = require('node:assert/strict');
const { calculate, admission, heavy } = require('../src/main/sandboxBudget');
const { inspectResult, fromError } = require('../src/main/commandDiagnostics');
const GiB = 2 ** 30;

test('scope scales with headroom, respects parent constraints, refuses starvation', () => {
  const small = calculate({available:2*GiB,swapFree:0,cpus:2,remainingTasks:200});
  const large = calculate({available:6*GiB,swapFree:8*GiB,cpus:8});
  assert.equal(small.tasks,100);
  assert.equal(small.swap,0);
  assert.ok(large.memory > 4*GiB && large.memory < 5*GiB);
  assert.ok(large.swap > 0 && large.swap <= large.memory/4);
  assert.ok(large.cpu > small.cpu && large.tasks > small.tasks);
  assert.throws(() => calculate({available:GiB,swapFree:0,cpus:1,remainingTasks:10}), {code:'SANDBOX_LOW_RESOURCES'});
});

test('heavy work waits in order and cancelled or expired work cannot start', async () => {
  for (const cmd of ['(npm run build > build.log)', 'grep x y; node --test tests/*.cjs','npx vite build']) assert.ok(heavy.test(cmd));
  assert.ok(!heavy.test('grep -n calendar file'));
  const queue = admission();
  const release = await queue.acquire({});
  const controller = new AbortController();
  const cancelled = queue.acquire({signal:controller.signal});
  controller.abort();
  await assert.rejects(cancelled,{code:'NETWORK_COMMAND_ABORTED'});
  await assert.rejects(queue.acquire({timeoutMs:5}),{code:'SANDBOX_QUEUE_TIMEOUT'});
  let started = false;
  const next = queue.acquire({}).then(done => { started = true; done(); });
  await Promise.resolve();
  assert.equal(started,false);
  release();
  await next;
  assert.equal(started,true);
});

test('masked build wrapper is distinct from a successful build', () => {
  for (const [command,stdout,expected] of [
    ['npm run build; echo "BUILD_EXIT=$?"','BUILD_EXIT=1','VERIFICATION_FAILED'],
    ['(npm run build > log; echo "BUILD_EXIT=$?" >> log)','','VERIFICATION_STATUS_MASKED'],
    ['node --test tests/*.cjs | tail -12','','VERIFICATION_STATUS_MASKED'],
    ['npm run build','',''],
    ['grep x y | tail','',''],
  ]) {
    const result = {status:'completed',exitCode:0,stdout};
    inspectResult(command,result);
    assert.equal(result.code || '',expected);
    assert.equal(result.exitCode,0);
    assert.equal(result.status,expected ? 'failed':'completed');
  }
});

test('resource failures give specific recovery instructions without guessing OOM', () => {
  const oom = fromError(Object.assign(new Error('scope killed'),{code:'SANDBOX_OOM'}));
  assert.match(oom.suggested_action,/--test-concurrency=1/);
  const killed = fromError(Object.assign(new Error('SIGKILL'),{code:'NETWORK_HELPER_EXITED'}));
  assert.doesNotMatch(killed.suggested_action,/memory exhaustion/);
  for (const taskLimitHit of [true,false]) {
    const result = {status:'nonzero_exit',taskLimitHit,sandboxBudget:{tasks:500,files:8192},stderr:'EMFILE'};
    inspectResult('npm run build',result);
    assert.match(result.error,taskLimitHit ? /500/ : /8192/);
    assert.ok(result.suggested_action);
  }
});

"""Execute production worker functions with controlled launch/supervision faults."""
import ast
import json
import pathlib
import selectors
import subprocess
import threading
import types
import time

source = pathlib.Path(__file__).resolve().parents[2] / 'src/main/networkExecutionWorker.py'
nodes = [n for n in ast.parse(source.read_text()).body if isinstance(n, ast.FunctionDef)
         and n.name in ('execute', 'failure_event')]

class NetworkError(Exception):
    code = 'NETWORK_WORKSPACE_REPLACED'

results = {}
for scenario in ['specific', 'unexpected', 'launch', 'supervision', 'preexec', 'private_subprocess']:
    events = []
    class Process:
        stdout = types.SimpleNamespace(close=lambda: None)
        stderr = types.SimpleNamespace(close=lambda: None)
    process = Process()
    def authorize(*args):
        if scenario == 'specific':
            raise NetworkError('workspace identity changed')
        if scenario == 'unexpected':
            raise TypeError('unexpected worker state; token=private123')
    def spawn(*args, **kwargs):
        if scenario == 'preexec':
            raise subprocess.SubprocessError('Exception occurred in preexec_fn.')
        if scenario == 'private_subprocess':
            raise subprocess.CalledProcessError(7, ['private-authorization-permit'])
        if scenario == 'launch':
            raise FileNotFoundError('sandbox executable unavailable')
        return process
    class Selector:
        def __enter__(self):
            raise RuntimeError('supervision failed')
        def __exit__(self, *args):
            pass
    owner = types.SimpleNamespace(_lock=threading.RLock(), _deadline=0, net_fd=1, user_fd=2,
        _authorize=authorize, _enter=lambda: [], _spawn=spawn, _kill=lambda p: None,
        _members=[], _processes=[])
    env = dict(rejected_tasks=lambda: 0, owner=owner, module=types.SimpleNamespace(NetworkError=NetworkError), time=time,
        cancelled=set(), members={}, emit=events.append, subprocess=subprocess,
        selectors=types.SimpleNamespace(DefaultSelector=Selector))
    exec(compile(ast.Module(body=nodes, type_ignores=[]), str(source), 'exec'), env)
    env['execute']({'id': 'test', 'session': 's', 'workspace': '/work', 'timeoutMs': 1000,
                    'launch': {'file': '/usr/bin/bwrap', 'argv': []}})
    results[scenario] = events
print(json.dumps(results))

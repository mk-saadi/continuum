"""Private main-process transport, not a CLI tool for model/workspace use.

No PID, namespace path, shell profile or mode is accepted from a command.
The private pipe carries main-process-verified immutable argv envelopes.
Not packaged/enabled until the B2-D readiness gates have been resolved.
"""
import base64
import queue
import resource
import importlib.util
import json
import os
import pathlib
import selectors
import shutil
import signal
import subprocess
import sys
import threading
import time

sys.dont_write_bytecode = True
source = pathlib.Path(__file__).parent / 'experimental/network_owner.py'
spec = importlib.util.spec_from_file_location('network_owner', source)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
lock = threading.Lock()
members = {}
cancelled = set()
owner = None
scratch = None
bridges = {}


def emit(value):
    with lock:
        print(json.dumps(value), flush=True)


def verify_development_budget(budget):
    # Read the kernel's actual placement, never a caller-selected cgroup path.
    membership = pathlib.Path('/proc/self/cgroup').read_text().strip()
    scope = membership.rsplit('/', 1)[-1]
    if (not membership.startswith('0::/') or '\n' in membership
            or not scope.startswith('run-') or not scope.endswith('.scope')):
        raise module.NetworkError('NETWORK_RESOURCE_CONTAINMENT_UNAVAILABLE')
    group = pathlib.Path('/sys/fs/cgroup') / membership[4:]
    try:
        memory = int((group / 'memory.max').read_text())
        swap = int((group / 'memory.swap.max').read_text())
        tasks = int((group / 'pids.max').read_text())
        quota, period = map(int, (group / 'cpu.max').read_text().split())
        if not (0 < memory <= budget['memory'] and 0 <= swap <= budget['swap']
                and 0 < tasks <= budget['tasks'] and 0 < quota * 100 <= budget['cpu'] * period):
            raise ValueError('unbounded scope')
        # Only after verifying our bounded disposable scope; never modify
        # ancestor controls or an ordinary application's unbounded scope.
        (group / 'memory.oom.group').write_text('1')
        if int((group / 'memory.oom.group').read_text()) != 1:
            raise ValueError('group OOM unavailable')
        return group
    except (OSError, ValueError, KeyError, TypeError):
        raise module.NetworkError('NETWORK_RESOURCE_CONTAINMENT_UNAVAILABLE')


def command_limits(timeout_ms):
    resource.setrlimit(resource.RLIMIT_NOFILE, (files, files))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    # CPU quota remains bounded by the worker's cgroup; allow CPU-heavy work
    # for its requested wall-clock lifetime instead of killing it at 60 CPU s.
    cpu_seconds = resource.RLIM_INFINITY if timeout_ms is None else int(timeout_ms * budget['cpu'] / 100000) + 30
    resource.setrlimit(resource.RLIMIT_CPU, (cpu_seconds, cpu_seconds))
    resource.setrlimit(resource.RLIMIT_AS, (64 * 1024**4,) * 2)


def failure_event(error, fallback, stage, execution_started, **fields):
    # No traceback, argv, env, permit or arbitrary exception attributes.
    causes, seen = [], set()
    current = error
    while current is not None and id(current) not in seen and len(causes) < 4:
        seen.add(id(current))
        if isinstance(current, subprocess.TimeoutExpired):
            message = 'Subprocess operation timed out after ' + str(current.timeout) + ' seconds'
        elif isinstance(current, subprocess.CalledProcessError):
            message = 'Subprocess operation exited with code ' + str(current.returncode)
        else:
            message = str(current)[:1600]
        causes.append({'type': type(current).__name__[:80],
                       'code': getattr(current, 'code', None), 'message': message})
        current = current.__cause__ or (None if current.__suppress_context__ else current.__context__)
    return {'code': getattr(error, 'code', fallback), 'message': causes[0]['message'],
            'stage': stage, 'executionStarted': execution_started, 'causes': causes, **fields}


def rejected_tasks():
    try:
        return int((group / 'pids.events').read_text().split()[1])
    except (OSError, ValueError, IndexError):
        return 0


def execute(request):
    process = None
    stage = 'command_validation'
    execution_started = False
    try:
        with owner._lock:
            timeout_ms = request.get('timeoutMs')
            # The controller may shorten a valid tool lifetime to the remaining
            # agent deadline, including a final fraction of a second.
            if timeout_ms is not None and (type(timeout_ms) is not int or not 1 <= timeout_ms <= 86400000):
                raise module.NetworkError('NETWORK_COMMAND_LIFETIME_INVALID')
            owner._authorize(request['session'], request['workspace'])
            owner._deadline = max(owner._deadline, float("inf") if timeout_ms is None else time.monotonic() + timeout_ms / 1000 + 30)
            launch = request['launch']
            if launch['file'] != '/usr/bin/bwrap' or request['id'] in cancelled:
                raise module.NetworkError('NETWORK_COMMAND_CANCELLED_OR_INVALID')
            # The verified argv is immutable in the controller. The worker
            # supplies namespace handles privately; there is no host-shell path.
            before = rejected_tasks()
            stage = 'process_launch'
            process = owner._spawn(owner._enter() + [launch['file'], *launch['argv']],
                                   pass_fds=(owner.net_fd, owner.user_fd), resource_limits=lambda: command_limits(timeout_ms))
            execution_started = True
            stage = 'command_supervision'
            members[request['id']] = process
            owner._members.append(process)
        emit({'event': 'running', 'id': request['id']})
        deadline = float("inf") if timeout_ms is None else time.monotonic() + timeout_ms / 1000
        status = None
        with selectors.DefaultSelector() as selector:
            for stream, name in ((process.stdout, 'stdout'), (process.stderr, 'stderr')):
                selector.register(stream, selectors.EVENT_READ, name)
            while selector.get_map():
                if time.monotonic() >= deadline:
                    status = 'timed_out'
                    owner._kill(process)
                if owner.closed:
                    status = 'cancelled'
                    owner._kill(process)
                if request['id'] in cancelled:
                    status = 'cancelled'
                    owner._kill(process)
                for key, _ in selector.select(.05):
                    chunk = os.read(key.fileobj.fileno(), 4096)
                    if not chunk:
                        selector.unregister(key.fileobj)
                    else:
                        emit({'event': 'data', 'id': request['id'], 'stream': key.data,
                              'text': chunk.decode(errors='replace')})
        code = process.wait(timeout=2)
        for identifier, bridge in list(bridges.items()):
            if bridge.get('command') == request['id']:
                close_bridge(identifier)
        emit({'event': 'done', 'taskLimitHit': rejected_tasks() > before, 'id': request['id'], 'exitCode': code if code >= 0 else None,
              'signal': signal.Signals(-code).name if code < 0 else None,
              'status': status or ('completed' if code == 0 else 'nonzero_exit')})
    except Exception as error:
        event = failure_event(error, 'NETWORK_COMMAND_FAILED', stage, execution_started, event='failed', id=request.get('id'))
        if process:
            try:
                owner._kill(process)
            except Exception as cleanup_error:
                if len(event['causes']) < 4:
                    event['causes'].extend(failure_event(cleanup_error, 'NETWORK_CLEANUP_FAILED', 'command_cleanup', execution_started)['causes'][:1])
        emit(event)
    finally:
        if process:
            for stream in (process.stdout, process.stderr):
                stream.close()
            with owner._lock:
                if process in owner._members:
                    owner._members.remove(process)
                if process in owner._processes:
                    owner._processes.remove(process)
        members.pop(request.get('id'), None)
        cancelled.discard(request.get('id'))


def close_bridge(identifier):
    bridge = bridges.pop(identifier, None)
    if bridge:
        bridge['ack'].set()
        try:
            bridge['input'].put_nowait(None)
        except queue.Full:
            pass
        if bridge.get('process'):
            owner._kill(bridge['process'])


def bridge_connection(request, bridge):
    identifier = request['id']
    process = None
    try:
        with owner._lock:
            command = members.get(request['command'])
            port = request['port']
            if not command or command.poll() is not None or type(port) is not int or not 1 <= port <= 65535:
                raise ValueError('invalid live command/port')
            owner._authorize(request['session'], request['workspace'])
            process = owner._spawn(owner._enter() + ['/usr/bin/python3', '-I',
                str(pathlib.Path(__file__).parent / 'networkPreviewBridge.py'), str(command.pid), str(port)],
                pass_fds=(owner.net_fd, owner.user_fd), stdin=subprocess.PIPE)
        bridge['process'] = process
        if identifier not in bridges or module.read_ready(process.stdout.fileno()) != b'1':
            raise ValueError('unverified endpoint')
        emit({'event': 'bridge_ready', 'id': identifier})

        def writer():
            try:
                while identifier in bridges:
                    data = bridge['input'].get()
                    if data is None:
                        break
                    process.stdin.write(data)
                    process.stdin.flush()
                    emit({'event': 'bridge_ack', 'id': identifier})
            except (OSError, ValueError):
                pass
            finally:
                owner._kill(process)
        threading.Thread(target=writer, daemon=True).start()
        while identifier in bridges and not owner.closed and command.poll() is None:
            data = os.read(process.stdout.fileno(), 16384)
            if not data:
                break
            bridge['ack'].clear()
            emit({'event': 'bridge_data', 'id': identifier, 'data': base64.b64encode(data).decode('ascii')})
            if not bridge['ack'].wait(30):
                break
    except Exception:
        pass
    finally:
        close_bridge(identifier)
        if process:
            owner._kill(process)
            for stream in (process.stdin, process.stdout, process.stderr):
                stream.close()
            with owner._lock:
                if process in owner._processes:
                    owner._processes.remove(process)
        emit({'event': 'bridge_end', 'id': identifier})


stage = 'worker_resources'
try:
    address_policy = json.loads((pathlib.Path(__file__).parent / 'workspaceNetworkAddressPolicy.json').read_text())
    module.SPECIAL4 = module.validate_address_policy(address_policy)
    control = sys.stdin.buffer.raw
    start = json.loads(control.readline(65536))
    if start.get('op') != 'start':
        raise module.NetworkError('NETWORK_START_REQUIRED')
    budget = start['budget']
    group = verify_development_budget(budget)
    # Scale open descriptors with memory while respecting the inherited hard limit.
    hard = resource.getrlimit(resource.RLIMIT_NOFILE)[1]
    files = budget['memory'] // (256 * 1024)
    if hard != resource.RLIM_INFINITY:
        files = min(files, hard)
    # The tier is decided in the app main process, not by command or renderer
    # input. Anything outside the two shipped tiers fails closed.
    policy = start.get('network_policy')
    if policy not in ('standard_outbound', 'trusted_development'):
        raise module.NetworkError('NETWORK_POLICY_INVALID')
    scratch = start['scratch']
    stage = 'network_owner_startup'
    owner = module.NetworkOwner(session=start['session'], workspace=start['workspace'],
                                helper=start['helper'], validate=lambda: None, lifetime=86430, scratch_parent=scratch, network_policy=policy).start()
    emit({'event': 'ready', 'files': files, 'resolver': str(owner.resolver)})
    stage = 'worker_transport'
    while not owner.closed:
        with selectors.DefaultSelector() as selector:
            selector.register(sys.stdin, selectors.EVENT_READ)
            if not selector.select(.05):
                continue
            line = control.readline(262145)
        if not line:
            break
        if len(line) > 262144:
            raise module.NetworkError('NETWORK_CONTROL_LIMIT')
        request = json.loads(line)
        if request['op'] == 'execute':
            if len(members) >= 4:
                raise module.NetworkError('NETWORK_COMMAND_LIMIT')
            members[request['id']] = None
            threading.Thread(target=execute, args=(request,), daemon=True).start()
        elif request['op'] == 'cancel':
            if request['id'] in members:
                cancelled.add(request['id'])
            process = members.get(request['id'])
            if process:
                owner._kill(process)
        elif request['op'] == 'bridge_open':
            if len(bridges) >= 32 or request['id'] in bridges:
                emit({'event': 'bridge_end', 'id': request['id']})
                continue
            bridge = {'ack': threading.Event(), 'input': queue.Queue(maxsize=1), 'command': request['command']}
            bridges[request['id']] = bridge
            threading.Thread(target=bridge_connection, args=(request, bridge), daemon=True).start()
        elif request['op'] == 'bridge_data':
            bridge = bridges.get(request['id'])
            if bridge:
                try:
                    if len(request['data']) > 21848:
                        raise ValueError('chunk limit')
                    data = base64.b64decode(request['data'], validate=True)
                    if not data or len(data) > 16384:
                        raise ValueError('chunk limit')
                    bridge['input'].put_nowait(data)
                except (ValueError, queue.Full):
                    close_bridge(request['id'])
        elif request['op'] == 'bridge_ack':
            bridge = bridges.get(request['id'])
            if bridge:
                bridge['ack'].set()
        elif request['op'] == 'bridge_close':
            close_bridge(request['id'])
        elif request['op'] == 'shutdown':
            break
        else:
            raise module.NetworkError('NETWORK_INVALID_OPERATION')
except Exception as error:
    emit(failure_event(error, 'NETWORK_BACKEND_FAILED', stage, None if stage == 'worker_transport' else False, event='fatal'))
finally:
    if owner:
        for identifier in list(bridges):
            close_bridge(identifier)
        owner.close('controller_closed')
    if scratch:
        shutil.rmtree(scratch, ignore_errors=True)

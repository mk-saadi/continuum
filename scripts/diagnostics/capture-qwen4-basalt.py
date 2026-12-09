#!/usr/bin/env python3
"""Read-only capture for one specific Basalt pack. No inference or model reloads.

Run: python3 scripts/diagnostics/capture-qwen4-basalt.py
Stop with Ctrl+C; files are flushed after every sample. --once takes one sample.
This cannot recover refusal details discarded inside the engine.
"""
import argparse
import datetime
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import time
import urllib.request

MODEL = '/home/mk_saadi/all-llm-related/llm-folder/extra_llms/unsloth/Qwen4-35B-A3B-GGUF/Qwen4-35B-A3B-UD-IQ3_S-ngram-BF16.basalt'
LOG = Path.home() / '.cache/basalt/93a17b48b5c02cdd/engine.log'


def processes():
    found = []
    for path in Path('/proc').glob('[0-9]*/cmdline'):
        try:
            argv = path.read_bytes().decode().rstrip('\0').split('\0')
            if MODEL not in argv:
                continue
            # Record only model/engine options; never capture API keys or environment.
            flags = {'--model', '--port', '--max-context', '--max-running', '--kv',
                     '--expert-cache', '--vram-reserve-mib', '--ram-reserve-mib',
                     '--checkpoint-pool-mib', '--prompt-cache', '--kv-pool',
                     '--kv-resident', '--prefill', '--gpu', '--vram-segment-mib'}
            settings = {v: argv[i+1] for i, v in enumerate(argv[:-1]) if v in flags}
            found.append({'pid': int(path.parent.name), 'executable': os.readlink(path.parent / 'exe'),
                          'settings': settings, 'status': (path.parent / 'status').read_text()})
        except (OSError, UnicodeError):
            continue
    return found


def command(argv):
    try:
        result = subprocess.run(argv, capture_output=True, text=True, timeout=3)
        return {'returncode': result.returncode, 'stdout': result.stdout, 'stderr': result.stderr}
    except (OSError, subprocess.TimeoutExpired) as e:
        return {'error': str(e)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--once', action='store_true')
    parser.add_argument('--seconds', type=int, default=1800)
    parser.add_argument('--output', type=Path, default=Path('/tmp') / ('qwen4-basalt-' + datetime.datetime.now().strftime('%Y%m%d-%H%M%S-%f')))
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=False)
    os.chmod(args.output, 0o700)
    metadata = {'model': MODEL, 'engine_log': str(LOG),
                'limitation': 'Engine-internal discarded refusal detail is not available through this collector.'}
    try:
        db = Path.home() / '.config/Continuum/memory_palace.db'
        with sqlite3.connect(db.as_uri() + '?mode=ro', uri=True) as conn:
            metadata['saved_config'] = conn.execute('SELECT config_json, updated_at FROM model_load_configs WHERE model_id=?', (MODEL,)).fetchone()
    except sqlite3.Error as e:
        metadata['database_error'] = str(e)
    (args.output / 'metadata.json').write_text(json.dumps(metadata, indent=2))
    # This cache directory belongs to this pack. Keep its historical startup records too.
    offset, identity = 0, None
    print('Capturing to', args.output, flush=True)
    deadline = time.monotonic() + max(1, args.seconds)
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with (args.output / 'samples.jsonl').open('a') as samples, (args.output / 'engine.log').open('ab') as captured:
            while True:
                active = processes()
                sample = {'at': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'processes': active}
                if LOG.exists():
                    with LOG.open('rb') as source:
                        stat = os.fstat(source.fileno())
                        if identity != stat.st_ino or stat.st_size < offset:
                            offset = 0
                        identity = stat.st_ino
                        source.seek(offset)
                        while chunk := source.read(1024 * 1024):
                            captured.write(chunk)
                        offset = source.tell()
                    captured.flush()
                # Query only a port owned by a process explicitly naming this exact pack.
                ports = {p['settings'].get('--port') for p in active}
                for port in ports:
                    if not port or not port.isdigit() or not 0 < int(port) < 65536:
                        continue
                    for endpoint in ('/v1/status', '/metrics'):
                        try:
                            with opener.open('http://127.0.0.1:' + port + endpoint, timeout=2) as response:
                                sample[port + endpoint] = json.loads(response.read(2 * 1024 * 1024))
                        except Exception as e:
                            sample[port + endpoint] = {'error': str(e)}
                if active:
                    sample['gpu'] = command(['nvidia-smi', '--query-gpu=index,uuid,memory.total,memory.used,memory.free,utilization.gpu', '--format=csv'])
                    sample['gpu_processes'] = command(['nvidia-smi', '--query-compute-apps=pid,used_memory', '--format=csv'])
                    sample['host_memory'] = Path('/proc/meminfo').read_text()
                samples.write(json.dumps(sample) + '\n')
                samples.flush()
                if args.once or time.monotonic() >= deadline:
                    break
                time.sleep(2)
    except KeyboardInterrupt:
        pass
    print('Capture saved:', args.output)


if __name__ == '__main__':
    main()

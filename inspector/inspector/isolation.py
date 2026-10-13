"""Linux attempt isolation: memory ceiling and wall deadline include download."""
import multiprocessing
import os
import signal
import time
import threading
from .backend_client import BackendClient, StaleLeaseError
from .parsers import InspectionVerdict, ParseContext, inspect


def _child(connection, client, config, task, directory):
    import resource
    os.setsid()
    try:
        resource.setrlimit(resource.RLIMIT_AS, (task.soft_memory_limit_bytes,) * 2)
        resource.setrlimit(resource.RLIMIT_CPU, (task.total_timeout_seconds,) * 2)
        path = client.download_content(task.task_id, f'{directory}/package.bin',
                                       timeout=min(config.download_timeout_seconds, task.total_timeout_seconds),
                                       max_bytes=task.byte_size)
        verdict = inspect(task.format, ParseContext(path, task.subprocess_timeout_seconds,
                          task.max_extracted_bytes, task.max_extracted_entries))
    except MemoryError:
        verdict = InspectionVerdict('BASIC_FAILED', 'validation.memoryLimit')
    except Exception:
        verdict = InspectionVerdict('INFRA_FAILED', 'worker.attemptFailed')
    connection.send(verdict)
    connection.close()


def isolated_attempt(client, config, task, directory):
    if os.name != 'posix':
        return InspectionVerdict('INFRA_FAILED', 'worker.resourceIsolationUnavailable')
    context = multiprocessing.get_context('spawn' if isinstance(client, BackendClient) else 'fork')
    parent, child = context.Pipe(duplex=False)
    process = context.Process(target=_child, args=(child, client, config, task, directory))
    process.start()
    child.close()
    stop = threading.Event()
    stale = threading.Event()
    def heartbeat():
        while not stop.wait(config.heartbeat_interval_seconds):
            try:
                client.heartbeat(task.task_id, config.worker_id, task.attempt_token)
            except StaleLeaseError:
                stale.set()
                return
            except Exception:
                pass
    threading.Thread(target=heartbeat, daemon=True).start()
    try:
        deadline = time.monotonic() + task.total_timeout_seconds
        while True:
            if stale.is_set():
                raise StaleLeaseError('attempt lease lost')
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                return InspectionVerdict('BASIC_FAILED', 'validation.totalTimeout')
            if parent.poll(min(1, remaining)):
                try:
                    return parent.recv()
                except EOFError:
                    return InspectionVerdict('BASIC_FAILED', 'validation.resourceLimit')
    finally:
        stop.set()
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except ProcessLookupError:
            if process.is_alive():
                process.kill()
        process.join(timeout=5)
        parent.close()

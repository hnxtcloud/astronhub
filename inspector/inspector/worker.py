"""Inspector worker main loop.

One claimed task at a time: download the immutable bytes, run basic
validation and metadata extraction outside any transaction, heartbeat the
lease while working, and report the attempt result with the attempt token.
A stale-lease rejection (409) discards the local work — the server refused
the result, so nothing is retried for that attempt.
"""

from __future__ import annotations

import os
import shutil
import tempfile
import time
import threading
from datetime import datetime, timezone
from typing import Callable

from .backend_client import BackendClient, ClaimedTask, StaleLeaseError
from .config import WorkerConfig
from .isolation import isolated_attempt
from .parsers import InspectionVerdict

_MEMORY_LOCK = threading.Lock()
_RESERVED_MEMORY = 0
_RESERVED_CACHE = 0


def process_once(client: BackendClient, config: WorkerConfig,
                 work_dir_factory: Callable[[], str] = tempfile.mkdtemp) -> bool:
    """Claims and processes at most one task. Returns True when a task ran."""
    claimed = client.claim(config.worker_id)
    if claimed is None:
        return False
    work_dir = work_dir_factory()
    try:
        _process_claimed(client, config, claimed, work_dir)
    except StaleLeaseError:
        # the server no longer accepts this attempt; drop the work quietly
        pass
    finally:
        shutil.rmtree(work_dir, ignore_errors=True)
    return True


def _process_claimed(client: BackendClient, config: WorkerConfig,
                     claimed: ClaimedTask, work_dir: str) -> None:
    started_at = datetime.now(timezone.utc)
    global _RESERVED_MEMORY, _RESERVED_CACHE
    cache_reservation = claimed.byte_size + 64 * 1024 * 1024
    with _MEMORY_LOCK:
        admitted = claimed.soft_memory_limit_bytes <= getattr(config, 'memory_limit_bytes', 512 * 1024 * 1024) - _RESERVED_MEMORY
        admitted = admitted and claimed.byte_size > 0 and cache_reservation <= min(
            config.cache_limit_bytes - _RESERVED_CACHE,
            shutil.disk_usage(work_dir).free - _RESERVED_CACHE)
        if admitted:
            _RESERVED_CACHE += cache_reservation
            _RESERVED_MEMORY += claimed.soft_memory_limit_bytes
    if admitted:
        try:
            verdict = isolated_attempt(client, config, claimed, work_dir)
        finally:
            with _MEMORY_LOCK:
                _RESERVED_MEMORY -= claimed.soft_memory_limit_bytes
                _RESERVED_CACHE -= cache_reservation
    else:
        verdict = InspectionVerdict('INFRA_FAILED', 'worker.insufficientResources')
    client.submit_result(
        claimed.task_id, config.worker_id, claimed.attempt_token,
        outcome=verdict.outcome, error_code=verdict.error_code,
        raw_version_fields=verdict.raw_version_fields,
        parser_name=verdict.parser_name, parser_version=verdict.parser_version,
        started_at=started_at, finished_at=datetime.now(timezone.utc))


def run_forever(config: WorkerConfig, client: BackendClient | None = None,
                once: Callable[[], bool] | None = None) -> None:
    client = client or BackendClient(config.base_url, config.token)
    loop = once or (lambda: process_once(
        client, config, lambda: tempfile.mkdtemp(dir=config.work_dir)))
    while True:
        try:
            worked = loop()
        except Exception:
            time.sleep(config.poll_interval_seconds)
            continue
        if not worked:
            time.sleep(config.poll_interval_seconds)


def main() -> None:
    config = WorkerConfig.from_env()
    os.makedirs(config.work_dir, exist_ok=True)
    print(f"inspector worker {config.worker_id} starting against {config.base_url}", flush=True)
    import json
    import threading
    from pathlib import Path
    from concurrent.futures import ThreadPoolExecutor
    client = BackendClient(config.base_url, config.token)
    manifest_path = Path(__file__).with_name('toolchain.json')
    manifest = json.loads(manifest_path.read_text()) if manifest_path.exists() else {'build': 'unrecorded'}
    def presence():
        observed_revision = 0
        while True:
            try:
                observed_revision = client.report_worker(config.worker_id, config.max_concurrent_tasks,
                    config.memory_limit_bytes, observed_revision, manifest, config.cache_limit_bytes)
            except Exception:
                pass  # backend marks stale reports offline and denies admission
            time.sleep(30)
    threading.Thread(target=presence, daemon=True).start()
    with ThreadPoolExecutor(max_workers=config.max_concurrent_tasks) as slots:
        futures = [slots.submit(run_forever, config, client) for _ in range(config.max_concurrent_tasks)]
        for future in futures:
            future.result()


if __name__ == "__main__":
    main()

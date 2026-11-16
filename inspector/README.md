# Software Center Inspector Worker

Independent Linux container that processes the software center's persistent
static-inspection tasks. It claims tasks through the restricted internal API,
streams the immutable package bytes by task id, extracts version metadata,
and reports the attempt result with its attempt token.

**The worker holds no database or admin credentials** — the deployment-scoped
inspector token is its only identity and is valid only on
`/api/v1/internal/software/**`. Python 3.12 standard library only; no
third-party packages.

## What it does per task

1. `POST /api/v1/internal/software/inspector/tasks/claim` — claim a due task
   (short transaction, attempt token, lease).
2. `GET .../tasks/{id}/content` — stream the package bytes into a temp file.
3. Run basic validation and metadata extraction with fixed-argument
   subprocess tools under the claim-time policy snapshot:
   - ZIP/TAR.GZ/TAR.XZ → bounded member/CRC validation; metadata stays manual
   - MSI → `msiinfo export <file> Property` (ProductVersion/ProductName/…)
   - DEB → bounded `ar` walk, then `dpkg-deb -f <file>`
   - RPM → `rpm -qp --qf <template> <file>`
   - EXE → stdlib PE structure check + version-resource string scan
4. Heartbeat the lease every 30 s while working.
5. `POST .../tasks/{id}/result` — report `SUCCEEDED`, `BASIC_FAILED`
   (malformed package or limit violation; blocks publication),
   `METADATA_FAILED` (extraction failed; administrators fill values in
   manually), or `INFRA_FAILED` (recoverable; consumes one auto-retry).

A 409 from the server (stale lease) discards the local attempt silently.

## Configuration

| Variable | Default | Meaning |
|----------|---------|---------|
| `SKILLHUB_SOFTWARE_INSPECTOR_TOKEN` | — (required) | Shared token, must match `SKILLHUB_SOFTWARE_INSPECTOR_TOKEN` on the backend |
| `SKILLHUB_BASE_URL` | `http://localhost:8080` | Backend base URL |
| `INSPECTOR_WORKER_ID` | auto (`inspector-<uuid>`) | Stable worker id for lease ownership |
| `INSPECTOR_POLL_INTERVAL_SECONDS` | `10` | Idle poll interval |
| `INSPECTOR_HEARTBEAT_INTERVAL_SECONDS` | `30` | Lease heartbeat interval |
| `INSPECTOR_DOWNLOAD_TIMEOUT_SECONDS` | `600` | Content download timeout |
| `INSPECTOR_MAX_CONCURRENT_TASKS` | `1` | Deployment-declared process capacity, up to 16 |
| `INSPECTOR_MEMORY_LIMIT_BYTES` | `536870912` | Total task memory budget excluding worker overhead |
| `INSPECTOR_CACHE_LIMIT_BYTES` | `12884901888` | Total task cache budget; must not exceed the mounted volume capacity |
| `INSPECTOR_WORK_DIR` | `/tmp/inspector` | Scratch directory |

## Run

```bash
docker build -t skillhub-inspector ./inspector
docker run --rm \
  -e SKILLHUB_SOFTWARE_INSPECTOR_TOKEN=<same-as-backend> \
  -e SKILLHUB_BASE_URL=http://backend:8080 \
  skillhub-inspector
```

Recommended container limits (see the software center spec): 1 CPU, 1 GiB
memory, read-only root filesystem (scratch lives in tmpfs `/tmp`).

## Tests

```bash
cd inspector && python -m pytest tests/ -q
```

The Linux suite builds real MSI/DEB/RPM fixtures with msibuild, dpkg-deb and
rpmbuild; install msitools, dpkg, rpm and pytest. Windows runs the portable
parser tests and skips Linux fixture tests.

Every Linux attempt runs in a spawned process with claim-time RLIMIT_AS/CPU
ceilings. A parent wall deadline includes download, kills the entire attempt
process group, and stops lease heartbeats. Non-POSIX workers fail closed.
Metadata command output is capped at 1 MiB and PE resource reads at 16 MiB
(or the smaller dynamic extraction limit). Pollers share one worker ID; their count is the deployment-declared capacity
(default one). Database admission and a local weighted memory guard enforce
both concurrency and aggregate memory budgets. Workers report presence,
capacity, observed policy revision and installed tool versions every 30 seconds;
reports older than 180 seconds are offline and cannot claim new tasks.
The admin health API exposes queue size and stale/offline reports. Increased
resource policy requires all registered workers to be online and capable.

The production image uses Python 3.12.12/bookworm and a fixed Debian snapshot;
installed parser versions are written to toolchain.json during the build.
Changes affect new claims while active claims retain their policy snapshot.


Use stable, unique worker IDs across restarts. When a replica is permanently
removed, a SUPER_ADMIN can retire its offline report in the admin health UI
(with a reason retained in audit). A returning worker is registered again;
retirement never grants permission to bypass declared capabilities.


Memory accounting reserves each attempt's configured budget. RLIMIT_AS applies
per process (and inherited parser subprocess), not to the sum of process-tree
RSS. Deployment container limits remain the hard aggregate bound; reserve
supervisor/tool overhead when sizing the worker and its declared task budget.

Package-size and concurrency increases must fit every registered worker cache budget: each active task reserves its immutable byte size plus 64 MiB tool scratch space. The worker also checks current free disk before downloading, and rejects both truncated and oversized responses against the claimed byte size. Stale/unknown capabilities block expansion; changing the deployment cache declaration requires matching volume provisioning.

import io
import tarfile
import zipfile
import pytest
from inspector.parsers import ParseContext, inspect

@pytest.mark.parametrize('fmt', ['ZIP', 'TAR_GZ', 'TAR_XZ'])
def test_manual_archives_are_validated_before_manual_metadata(tmp_path, fmt):
    path = tmp_path / 'package'
    if fmt == 'ZIP':
        with zipfile.ZipFile(path, 'w') as archive:
            archive.writestr('README.txt', b'hello')
    else:
        with tarfile.open(path, 'w:gz' if fmt == 'TAR_GZ' else 'w:xz') as archive:
            entry = tarfile.TarInfo('README.txt')
            entry.size = 5
            archive.addfile(entry, io.BytesIO(b'hello'))
    result = inspect(fmt, ParseContext(str(path), 5, 1024, 10))
    assert result.outcome == 'METADATA_FAILED'
    assert result.error_code == 'parser.manualMetadataRequired'

@pytest.mark.parametrize('fmt,content', [('MSI', b'garbage'), ('RPM', b'garbage'), ('EXE', b'MZ')])
def test_invalid_installer_never_becomes_manual_metadata(tmp_path, fmt, content):
    path = tmp_path / 'package'
    path.write_bytes(content)
    result = inspect(fmt, ParseContext(str(path), 5, 1024, 10))
    assert result.outcome == 'BASIC_FAILED'

@pytest.mark.parametrize('fmt', ['ZIP', 'TAR_GZ', 'TAR_XZ'])
def test_archive_traversal_blocks_publication(tmp_path, fmt):
    path = tmp_path / 'package'
    if fmt == 'ZIP':
        with zipfile.ZipFile(path, 'w') as archive:
            archive.writestr('../escape', b'hello')
    else:
        with tarfile.open(path, 'w:gz' if fmt == 'TAR_GZ' else 'w:xz') as archive:
            entry = tarfile.TarInfo('../escape')
            entry.size = 5
            archive.addfile(entry, io.BytesIO(b'hello'))
    result = inspect(fmt, ParseContext(str(path), 5, 1024, 10))
    assert result.outcome == 'BASIC_FAILED'

def test_exe_resource_larger_than_policy_blocks_inspection(tmp_path):
    import struct
    from test_inspector import pe_bytes
    blob = bytearray(pe_bytes(section_count=1))
    offset = 0x80 + 24 + 224
    blob[offset:offset + 8] = b'.rsrc\0\0\0'
    struct.pack_into('<II', blob, offset + 16, 4096, 1024)
    path = tmp_path / 'package'
    path.write_bytes(blob)
    result = inspect('EXE', ParseContext(str(path), 5, 1024, 10))
    assert result.outcome == 'BASIC_FAILED'

def test_worker_fails_closed_when_resource_isolation_is_unavailable(tmp_path):
    import os
    if os.name == 'posix':
        pytest.skip('POSIX supports resource isolation')
    from inspector.worker import process_once
    from inspector.backend_client import ClaimedTask
    from types import SimpleNamespace
    class Client:
        result = None
        def claim(self, worker_id):
            return ClaimedTask(1, 1, 1, 'token', 'key', 'ZIP', 1, 1, 1,
                               128 * 1024 * 1024, 1024, 10, '', byte_size=4)
        def download_content(self, *args, **kwargs):
            raise AssertionError('unisolated content must not be parsed')
        def submit_result(self, *args, **kwargs):
            self.result = kwargs
    client = Client()
    process_once(client, SimpleNamespace(worker_id='w', heartbeat_interval_seconds=60,
                                        download_timeout_seconds=5, cache_limit_bytes=12 * 1024**3))
    assert client.result['outcome'] == 'INFRA_FAILED'
    assert client.result['error_code'] == 'worker.resourceIsolationUnavailable'

@pytest.mark.parametrize('fmt', ['MSI', 'RPM'])
def test_container_tool_rejection_blocks_manual_fallback(tmp_path, fmt):
    import subprocess
    path = tmp_path / 'package'
    path.write_bytes(bytes.fromhex('d0cf11e0a1b11ae1' if fmt == 'MSI' else 'edabeedb'))
    def tool(argv, **kwargs):
        return subprocess.CompletedProcess(argv, 1, '', 'invalid database')
    assert inspect(fmt, ParseContext(str(path), 5, 1024, 10, tool)).outcome == 'BASIC_FAILED'


def test_truncated_deb_member_blocks_metadata(tmp_path):
    from test_inspector import ar_bytes, fake_runner
    path = tmp_path / 'package'
    path.write_bytes(ar_bytes([('control.tar.gz', 100)])[:-50])
    result = inspect('DEB', ParseContext(str(path), 5, 1024, 10,
                     fake_runner('Package: hello\nVersion: 1')))
    assert result.outcome == 'BASIC_FAILED'

@pytest.mark.skipif(__import__('os').name != 'posix', reason='Linux toolchain')
def test_real_msi_property_idt_is_extracted(tmp_path):
    import subprocess
    table = tmp_path / 'Property.idt'
    table.write_text('Property\tValue\ns72\tl0\nProperty\tProperty\nProductVersion\t1.2.3\nProductName\tFixture\nManufacturer\tSkillHub\n')
    package = tmp_path / 'fixture.msi'
    subprocess.run(['msibuild', str(package), '-i', str(table)], check=True, capture_output=True)
    result = inspect('MSI', ParseContext(str(package), 10, 1024 * 1024, 100))
    assert result.outcome == 'SUCCEEDED'
    assert result.raw_version_fields['ProductVersion'] == '1.2.3'

@pytest.mark.skipif(__import__('os').name != 'posix', reason='Linux toolchain')
def test_real_deb_preserves_complete_version(tmp_path):
    import subprocess
    root = tmp_path / 'source'
    (root / 'DEBIAN').mkdir(parents=True)
    (root / 'DEBIAN/control').write_text('Package: fixture\nVersion: 1:2.4.1-3ubuntu2\nArchitecture: all\nMaintainer: Test <test@example.org>\nDescription: fixture\n')
    package = tmp_path / 'fixture.deb'
    subprocess.run(['dpkg-deb', '--build', str(root), str(package)], check=True, capture_output=True)
    result = inspect('DEB', ParseContext(str(package), 10, 1024 * 1024, 100))
    assert result.outcome == 'SUCCEEDED'
    assert result.raw_version_fields['Version'] == '1:2.4.1-3ubuntu2'

@pytest.mark.skipif(__import__('os').name != 'posix', reason='Linux toolchain')
def test_real_rpm_preserves_release_epoch_architecture(tmp_path):
    import subprocess
    spec = tmp_path / 'fixture.spec'
    spec.write_text('Name: fixture\nVersion: 2.4.1\nRelease: 3.el9\nEpoch: 1\nSummary: fixture\nLicense: MIT\nBuildArch: noarch\n%description\nfixture\n%files\n')
    subprocess.run(['rpmbuild', '--define', f'_topdir {tmp_path}', '-bb', str(spec)], check=True, capture_output=True)
    package = next(tmp_path.glob('RPMS/**/*.rpm'))
    result = inspect('RPM', ParseContext(str(package), 10, 1024 * 1024, 100))
    assert result.outcome == 'SUCCEEDED'
    assert result.raw_version_fields == {'Name':'fixture', 'Version':'2.4.1', 'Release':'3.el9', 'Epoch':'1', 'Arch':'noarch'}

@pytest.mark.skipif(__import__('os').name != 'posix', reason='Linux resource isolation')
@pytest.mark.parametrize('failure', ['deadline', 'memory'])
def test_attempt_limits_stop_download(tmp_path, failure):
    import time
    from inspector.worker import process_once
    from inspector.backend_client import ClaimedTask
    from types import SimpleNamespace
    class Client:
        result = None
        def claim(self, worker_id):
            return ClaimedTask(1, 1, 1, 't', 'k', 'ZIP', 1, 1, 1, 512*1024*1024, 1024, 10, '', byte_size=4)
        def download_content(self, *args, **kwargs):
            if failure == 'memory':
                bytearray(1024 * 1024 * 1024)
            time.sleep(10)
        def submit_result(self, *args, **kwargs):
            self.result = kwargs
    client = Client()
    start = time.monotonic()
    process_once(client, SimpleNamespace(worker_id='w', heartbeat_interval_seconds=60, download_timeout_seconds=30, cache_limit_bytes=12*1024**3))
    assert time.monotonic() - start < 5
    assert client.result['error_code'] == ('validation.totalTimeout' if failure == 'deadline' else 'validation.memoryLimit')

@pytest.mark.parametrize('fmt', ['ZIP', 'TAR_GZ', 'TAR_XZ'])
def test_archive_expansion_limit_is_basic_failure(tmp_path, fmt):
    path = tmp_path / 'package'
    if fmt == 'ZIP':
        with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as archive:
            archive.writestr('large', b'0' * 4096)
    else:
        with tarfile.open(path, 'w:gz' if fmt == 'TAR_GZ' else 'w:xz') as archive:
            entry = tarfile.TarInfo('large')
            entry.size = 4096
            archive.addfile(entry, io.BytesIO(b'0' * 4096))
    result = inspect(fmt, ParseContext(str(path), 5, 1024, 10))
    assert result.outcome == 'BASIC_FAILED'
    assert result.error_code == 'validation.packageTooLarge'

@pytest.mark.parametrize('fmt', ['TAR_GZ', 'TAR_XZ'])
def test_compressed_archive_footer_corruption_is_rejected(tmp_path, fmt):
    path = tmp_path / 'package'
    with tarfile.open(path, 'w:gz' if fmt == 'TAR_GZ' else 'w:xz') as archive:
        entry = tarfile.TarInfo('file')
        entry.size = 5
        archive.addfile(entry, io.BytesIO(b'hello'))
    data = bytearray(path.read_bytes())
    data[-1] ^= 0x80
    path.write_bytes(data)
    assert inspect(fmt, ParseContext(str(path), 5, 1024, 10)).outcome == 'BASIC_FAILED'

def test_worker_presence_reports_declared_limits_and_observed_revision(monkeypatch):
    import json
    from inspector.backend_client import BackendClient
    captured = {}
    class Response:
        def __enter__(self): return self
        def __exit__(self, *args): return False
        def read(self): return b'{"activePolicyRevision": 7}'
    def request(req, timeout):
        captured.update(json.loads(req.data))
        return Response()
    monkeypatch.setattr('urllib.request.urlopen', request)
    revision = BackendClient('http://backend', 'token').report_worker('worker-1', 1, 536870912, 6, {'msiinfo':'0.101'}, 12 * 1024**3)
    assert revision == 7
    assert captured == {'workerId':'worker-1', 'maxConcurrentInspections':1, 'memoryLimitBytes':536870912,
                        'reportedPolicyRevision':6, 'toolManifest':{'msiinfo':'0.101'}, 'cacheLimitBytes':12 * 1024**3}

def test_worker_rejects_claim_exceeding_declared_memory_budget():
    from inspector.worker import process_once
    from inspector.backend_client import ClaimedTask
    from types import SimpleNamespace
    class Client:
        result = None
        def claim(self, worker_id):
            return ClaimedTask(1, 1, 1, 't', 'k', 'ZIP', 1, 10, 5, 512*1024*1024, 1024, 10, '', byte_size=4)
        def submit_result(self, *args, **kwargs): self.result = kwargs
    client = Client()
    process_once(client, SimpleNamespace(worker_id='w', heartbeat_interval_seconds=30,
                                        download_timeout_seconds=30, memory_limit_bytes=128*1024*1024))
    assert client.result['error_code'] == 'worker.insufficientResources'

def test_pe_requires_executable_optional_header(tmp_path):
    from test_inspector import pe_bytes
    path = tmp_path / 'package'
    blob = bytearray(pe_bytes(section_count=1))
    blob[0x80 + 24:0x80 + 26] = b'\0\0'
    path.write_bytes(blob)
    assert inspect('EXE', ParseContext(str(path), 5, 1024, 10)).outcome == 'BASIC_FAILED'


def test_cache_budget_rejects_task_before_downloading():
    from inspector.worker import process_once
    from inspector.backend_client import ClaimedTask
    from types import SimpleNamespace
    class Client:
        result = None
        def claim(self, worker_id):
            return ClaimedTask(1, 1, 1, 't', 'k', 'ZIP', 1, 10, 5, 128*1024*1024, 1024, 10, '', byte_size=1024)
        def submit_result(self, *args, **kwargs): self.result = kwargs
    client = Client()
    process_once(client, SimpleNamespace(worker_id='w', heartbeat_interval_seconds=30,
        download_timeout_seconds=30, memory_limit_bytes=512*1024*1024, cache_limit_bytes=1024))
    assert client.result['error_code'] == 'worker.insufficientResources'

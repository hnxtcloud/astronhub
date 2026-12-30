"""Live software-center acceptance over HTTP; runs equally against Local or S3 deployments.

Credentials are read from SOFTWARE_SMOKE_USERNAME/PASSWORD, never command arguments.
Use a redistributable/self-built installer with --file. Downloads are hashed while
streaming and never stored. --uploads 2 --downloads 20 exercises the approved load.
"""
import argparse
import concurrent.futures
import hashlib
import http.cookiejar
import json
import os
from pathlib import Path
import platform
import time
import threading
import urllib.error
import urllib.request
import uuid


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--base-url', default='http://localhost:8080')
    parser.add_argument('--file', type=Path, required=True)
    parser.add_argument('--format', choices=['msi', 'exe', 'deb', 'rpm', 'zip', 'tar.gz', 'tar.xz'], required=True)
    parser.add_argument('--version', default='acceptance-1')
    parser.add_argument('--installer', choices=['portable', 'nsis', 'inno'], help='Verified Windows EXE family')
    parser.add_argument('--product-key', help='Verified NSIS or Inno uninstall registry key name')
    parser.add_argument('--os', choices=['WINDOWS', 'LINUX'], default='LINUX')
    parser.add_argument('--arch', choices=['X86', 'X86_64', 'ARM64', 'NOARCH'], default='X86_64')
    parser.add_argument('--uploads', type=int, default=1)
    parser.add_argument('--downloads', type=int, default=1)
    parser.add_argument('--inspection-timeout', type=int, default=1000)
    parser.add_argument('--label', default='local')
    parser.add_argument('--cleanup', action='store_true', help='After streaming, verify takedown and permanent-deletion tombstones')
    parser.add_argument('--coexist', action='store_true', help='Publish one seed, then repeat downloads while a second upload/inspection round runs')
    args = parser.parse_args()
    if args.installer and (args.format != 'exe' or args.os != 'WINDOWS'):
        parser.error('--installer needs --format exe --os WINDOWS')
    if bool(args.product_key) != (args.installer in ('nsis', 'inno')):
        parser.error('Only NSIS and Inno require --product-key')
    jar = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    base = args.base_url.rstrip('/')
    def request(path, method='GET', value=None, headers=None):
        headers = dict(headers or {})
        if method not in ('GET', 'HEAD'):
            headers['X-XSRF-TOKEN'] = next((c.value for c in jar if c.name == 'XSRF-TOKEN'), '')
        data = value
        if value is not None and not isinstance(value, bytes):
            data = json.dumps(value).encode()
            headers['Content-Type'] = 'application/json'
        return opener.open(urllib.request.Request(base + path, data=data, headers=headers, method=method), timeout=1200)
    def api(path, method='GET', value=None):
        with request(path, method, value) as response:
            value = json.load(response)
        return value.get('data', value)
    try:
        api('/api/v1/auth/me')
    except urllib.error.HTTPError as error:
        if error.code != 401: raise
    api('/api/v1/auth/local/login', 'POST', {'username': os.environ['SOFTWARE_SMOKE_USERNAME'], 'password': os.environ['SOFTWARE_SMOKE_PASSWORD']})
    api('/api/v1/auth/me')
    expected = hashlib.sha256()
    with args.file.open('rb') as source:
        while block := source.read(8 * 1024 * 1024): expected.update(block)
    digest = expected.hexdigest()
    size = args.file.stat().st_size
    def upload(index):
        app = api('/api/v1/admin/software/apps', 'POST', {'slug': 'acceptance-' + uuid.uuid4().hex, 'name': 'Acceptance ' + args.label})
        app_id = app['id']
        display_name = 'Acceptance ' + args.label + ' ' + str(index)
        api(f'/api/v1/admin/software/apps/{app_id}', 'PUT', {'name': display_name})
        managed = api(f'/api/v1/admin/software/apps?appId={app_id}')
        assert managed['total'] == 1 and managed['items'][0]['name'] == display_name
        assert managed['items'][0]['slug'] == app['slug']
        session = api('/api/v1/admin/software/uploads', 'POST', {'applicationId': app['id'], 'fileName': args.file.name, 'format': args.format.upper().replace('.', '_'), 'byteSize': size})
        with args.file.open('rb') as source:
            for number in range(1, session['totalChunks'] + 1):
                chunk = source.read(session['chunkSizeBytes'])
                with request(f"/api/v1/admin/software/uploads/{session['id']}/chunks/{number}", 'PUT', chunk, {'Content-Type': 'application/octet-stream', 'X-Chunk-Sha256': hashlib.sha256(chunk).hexdigest()}) as response:
                    response.read()
        complete = api(f"/api/v1/admin/software/uploads/{session['id']}/complete", 'POST')
        assert complete['sha256'] == digest
        replay = api(f"/api/v1/admin/software/uploads/{session['id']}/complete", 'POST')
        assert replay['packageRevisionId'] == complete['packageRevisionId']
        package_id = complete['packageRevisionId']
        deadline = time.monotonic() + args.inspection_timeout
        while True:
            tasks = api('/api/v1/admin/software/inspections?page=0&size=100')['items']
            task = next((t for t in tasks if t['packageRevisionId'] == package_id), None)
            if task and task['status'] in ('SUCCEEDED', 'METADATA_FAILED'): break
            if task and task['status'] in ('BASIC_FAILED', 'EXHAUSTED'): raise AssertionError(task['status'])
            if time.monotonic() >= deadline: raise TimeoutError('Inspector unavailable or deadline exceeded')
            time.sleep(2)
        preview = api(f'/api/v1/admin/software/packages/{package_id}/metadata-preview')
        metadata = {'displayVersion': args.version, 'originalFullVersion': args.version,
                    'targetOs': args.os, 'targetArch': args.arch, 'targetDistro': None,
                    'applicabilityNote': 'Acceptance fixture; not for installation'}
        if args.installer:
            metadata.update(installer=args.installer, productKey=args.product_key)
        confirmed = api(f'/api/v1/admin/software/packages/{package_id}/confirm-metadata', 'POST', metadata)
        if args.installer:
            assert confirmed['installer'] == args.installer and confirmed.get('productKey') == args.product_key
            assert 'unattended' in confirmed['supportedModes']
            assert ('interactive' in confirmed['supportedModes']) == (args.installer != 'portable')
        api(f'/api/v1/admin/software/packages/{package_id}/publish', 'POST')
        api(f"/api/v1/admin/software/apps/{app['id']}/publish", 'POST')
        if args.installer:
            detail = api(f"/api/v1/software/apps/{app['slug']}")
            published = next(pkg for release in detail['releases'] for pkg in release['packages'] if pkg['id'] == package_id)
            for key in ('installer', 'productKey', 'supportedModes'):
                assert published.get(key) == confirmed.get(key)
        return {'packageId': package_id, 'appId': app['id'], 'slug': app['slug'], 'previewFields': sorted(preview)}
    started = time.monotonic()
    with concurrent.futures.ThreadPoolExecutor(max_workers=args.uploads) as pool:
        packages = list(pool.map(upload, range(1 if args.coexist else args.uploads)))
    upload_seconds = time.monotonic() - started
    package_id = packages[0]['packageId']
    session = api(f'/api/v1/software/packages/{package_id}/download-sessions', 'POST')
    path = session['downloadUrl']
    if path.startswith(base): path = path[len(base):]
    with request(path, 'HEAD') as response:
        assert int(response.headers['Content-Length']) == size
        etag = response.headers['ETag']
    with request(path, headers={'Range': 'bytes=0-15', 'If-Range': etag}) as response:
        assert response.status == 206
        with args.file.open('rb') as source: assert response.read() == source.read(16)
    try:
        request(path, headers={'Range': f'bytes={size}-'})
        raise AssertionError('Unsatisfiable range did not return 416')
    except urllib.error.HTTPError as error:
        assert error.code == 416
    def download(_):
        begun = time.monotonic()
        result = hashlib.sha256()
        with request(path) as response:
            first_byte_seconds = None
            while chunk := response.read(1024 * 1024):
                if first_byte_seconds is None: first_byte_seconds = time.monotonic() - begun
                result.update(chunk)
        assert result.hexdigest() == digest
        return {'seconds': time.monotonic() - begun, 'firstChunkSeconds': first_byte_seconds}
    started = time.monotonic()
    if args.coexist:
        finished = threading.Event()
        def repeat_download(index):
            transfers = []
            while not finished.is_set() or not transfers:
                transfers.append(download(index))
            return transfers
        with concurrent.futures.ThreadPoolExecutor(max_workers=args.downloads + args.uploads) as pool:
            readers = [pool.submit(repeat_download, index) for index in range(args.downloads)]
            writers = [pool.submit(upload, index) for index in range(args.uploads)]
            try:
                packages.extend(writer.result() for writer in writers)
            finally:
                finished.set()
            downloads = [transfer for reader in readers for transfer in reader.result()]
    else:
        with concurrent.futures.ThreadPoolExecutor(max_workers=args.downloads) as pool:
            downloads = list(pool.map(download, range(args.downloads)))
    download_seconds = time.monotonic() - started
    if args.cleanup:
        for package in packages:
            identifier = package['packageId']
            previous = api(f'/api/v1/software/packages/{identifier}/download-sessions', 'POST')['downloadUrl']
            if previous.startswith(base): previous = previous[len(base):]
            api(f'/api/v1/admin/software/packages/{identifier}/takedown', 'POST')
            try:
                request(previous, headers={'Range': 'bytes=0-15'})
                raise AssertionError('Taken down package still downloadable')
            except urllib.error.HTTPError as error:
                assert error.code in (403, 404, 409), error.code
            api(f'/api/v1/admin/software/packages/{identifier}/delete', 'POST', {'reason': 'Acceptance fixture cleanup'})
            deadline = time.monotonic() + 300
            while True:
                deletion = api(f'/api/v1/admin/software/packages/{identifier}/delete')
                if deletion['status'] == 'COMPLETED': break
                if time.monotonic() >= deadline: raise TimeoutError('Deletion did not complete; inspect retained package IDs')
                time.sleep(1)
            app_id = package['appId']
            api(f"/api/v1/admin/software/apps/{app_id}?confirmSlug={package['slug']}", 'DELETE')
            assert api(f'/api/v1/admin/software/apps?appId={app_id}')['total'] == 0
            package['deleted'] = True
    print(json.dumps({'label': args.label, 'coexist': args.coexist, 'host': platform.platform(), 'bytes': size, 'sha256': digest, 'uploads': args.uploads, 'uploadSeconds': upload_seconds, 'concurrentDownloads': args.downloads, 'downloadSeconds': download_seconds, 'transfers': downloads, 'packages': packages}, indent=2))


if __name__ == '__main__':
    main()

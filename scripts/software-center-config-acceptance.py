"""Exercise dynamic policy across two instances of a disposable test deployment.

Both URLs must share the database and Redis session store. Credentials come from
SOFTWARE_SMOKE_USERNAME/PASSWORD. Creates cancelled test uploads and audited
policy revisions; restores the original values with a new rollback revision.
"""
import argparse
import concurrent.futures
import http.cookiejar
import json
import os
import urllib.error
import urllib.request
import uuid


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--base-url', default='http://localhost:8080')
    parser.add_argument('--second-url', required=True)
    args = parser.parse_args()
    jar = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))

    def api(base, path, method='GET', value=None):
        headers = {}
        if method not in ('GET', 'HEAD'):
            headers['X-XSRF-TOKEN'] = next((c.value for c in jar if c.name == 'XSRF-TOKEN'), '')
        body = None
        if value is not None:
            body = json.dumps(value).encode()
            headers['Content-Type'] = 'application/json'
        req = urllib.request.Request(base.rstrip('/') + path, data=body, headers=headers, method=method)
        with opener.open(req, timeout=90) as response:
            result = json.load(response)
        return result.get('data', result)

    first, second = args.base_url, args.second_url
    try:
        api(first, '/api/v1/auth/me')
    except urllib.error.HTTPError as error:
        assert error.code == 401
    api(first, '/api/v1/auth/local/login', 'POST', {
        'username': os.environ['SOFTWARE_SMOKE_USERNAME'],
        'password': os.environ['SOFTWARE_SMOKE_PASSWORD'],
    })
    api(first, '/api/v1/auth/me')
    api(second, '/api/v1/auth/me')
    settings = '/api/v1/admin/software/settings'
    uploads = '/api/v1/admin/software/uploads'
    original = api(first, settings)
    assert api(second, settings)['revision'] == original['revision']
    app = api(first, '/api/v1/admin/software/apps', 'POST', {
        'slug': 'config-acceptance-' + uuid.uuid4().hex,
        'name': 'Dynamic configuration acceptance',
    })
    sessions = []
    changed_revision = None
    try:
        payload = {'applicationId': app['id'], 'fileName': 'config.zip', 'format': 'zip', 'byteSize': 1024}
        old = api(first, uploads, 'POST', payload)
        sessions.append(old['id'])
        config = dict(original['config'])
        config['chunkSizeBytes'] = 5 * 1024 * 1024 if config['chunkSizeBytes'] != 5 * 1024 * 1024 else 8 * 1024 * 1024
        proposed = {'config': config, 'expectedRevision': original['revision'], 'changeReason': 'Two-instance acceptance'}
        assert api(first, settings + '/validate', 'POST', {'config': config})['valid']

        def update(base):
            try:
                return (200, api(base, settings, 'PUT', proposed))
            except urllib.error.HTTPError as error:
                return (error.code, json.load(error))

        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(update, [first, second]))
        accepted = [value['revision'] for code, value in results if code == 200]
        changed_revision = max(accepted) if accepted else None
        assert sorted(code for code, _ in results) == [200, 409], results
        assert api(second, settings)['revision'] == changed_revision
        assert api(second, uploads + '/' + str(old['id']))['chunkSizeBytes'] == old['chunkSizeBytes']
        new = api(second, uploads, 'POST', payload)
        sessions.append(new['id'])
        assert new['policyRevision'] == changed_revision
        assert new['chunkSizeBytes'] == config['chunkSizeBytes']
        invalid = dict(config, maxPackageBytes=0)
        validation = api(second, settings + '/validate', 'POST', {'config': invalid})
        assert not validation['valid']
        assert api(first, settings)['revision'] == changed_revision
    finally:
        for session in sessions:
            api(first, uploads + '/' + str(session) + '/cancel', 'POST')
        if changed_revision is not None:
            restored = api(first, settings + '/rollback', 'POST', {
                'fromRevision': original['revision'], 'expectedRevision': changed_revision,
                'changeReason': 'Restore values after two-instance acceptance',
            })
            assert restored['config'] == original['config']
            assert restored['revision'] > changed_revision
            assert api(second, settings)['revision'] == restored['revision']
    print(json.dumps({'result': 'passed', 'originalRevision': original['revision'],
                      'changedRevision': changed_revision, 'restoredRevision': restored['revision'],
                      'checks': ['shared sessions', 'cross-node visibility', 'concurrent edit conflict',
                                 'old upload snapshot', 'new upload policy', 'invalid policy rejection',
                                 'versioned rollback']}, indent=2))


if __name__ == '__main__':
    main()

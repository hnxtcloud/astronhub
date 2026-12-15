const fetchFromNetwork = globalThis.fetch

// Keep CLI subprocesses independent of the live default installation.
globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input)
  if (url.origin !== 'http://xthub.xt.com') return fetchFromNetwork(input, init)

  const fixture = process.env.ASTRONHUB_TEST_DEFAULT_SITE
  if (!fixture) return Promise.resolve(new Response(null, { status: 404 }))
  return fetchFromNetwork(new URL(url.pathname + url.search, fixture), init)
}

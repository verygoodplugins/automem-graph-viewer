import assert from 'node:assert/strict'
import { after, beforeEach, test } from 'node:test'
import { createServer } from 'vite'

// Use the existing TypeScript loader on Node 20. No listening socket or real API.
async function loader(dev) {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    define: { 'import.meta.env.DEV': JSON.stringify(dev) },
  })
  after(() => vite.close())
  return vite
}

const prod = await loader(false)
const dev = await loader(true)
const { getDefaultServerUrl, describeConnectError } = await prod.ssrLoadModule('/src/lib/serverUrl.ts')
const devUrls = await dev.ssrLoadModule('/src/lib/serverUrl.ts')
const { connectToServer, getConnectionInfo, fetchGraphStats } =
  await prod.ssrLoadModule('/src/api/client.ts')

const saved = new Map()
beforeEach(() => {
  saved.clear()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) },
  })
  globalThis.window = { location: new URL('http://localhost:3001/') }
})

test('fresh local builds use the API, local Vite uses the proxy, and saved choices win', () => {
  for (const host of ['localhost', '127.0.0.1', '[::1]']) {
    window.location = new URL(`http://${host}:3001/`)
    assert.equal(getDefaultServerUrl(), 'http://localhost:8001')
    assert.equal(devUrls.getDefaultServerUrl(), window.location.origin)
    assert.equal(getDefaultServerUrl(true), '')
  }
  window.location = new URL('https://viewer.example/')
  assert.equal(getDefaultServerUrl(), 'https://automem.up.railway.app')
  saved.set('automem_server', 'https://chosen.example')
  assert.equal(getDefaultServerUrl(), 'https://chosen.example')
  assert.equal(devUrls.getDefaultServerUrl(), 'https://chosen.example')
})

test('embedded pages use their own origin and ignore unpaired link servers', () => {
  window.location = new URL('https://api.example/viewer/?server=https://other.example')
  saved.set('automem_server', 'https://saved.example')
  assert.equal(getConnectionInfo().serverUrl, 'https://api.example')
  assert.equal(getConnectionInfo().unusedLinkServer, 'https://other.example')
})

test('only the submitted server and key are checked before saving, even on a server link', async t => {
  window.location.search = '?server=https://other.example'
  const api = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.redirect, 'error')
    assert.equal(options.headers['X-API-Key'], 'example-key')
    if (url === 'https://chosen.example/api/graph/types') {
      assert.equal(saved.size, 0)
      assert.equal(options.cache, 'no-store')
      return Response.json({ types: ['Memory'] })
    }
    assert.equal(url, 'https://chosen.example/api/graph/stats')
    return Response.json({ by_relationship: {}, meta: {} })
  })
  await connectToServer('https://chosen.example/api/', ' example-key ')
  assert.equal(saved.get('automem_server'), 'https://chosen.example/api')
  assert.equal(saved.get('automem_token'), 'example-key')
  await fetchGraphStats()
  assert.equal(api.mock.callCount(), 2)
})

test('a rejected key, redirect, HTML fallback or wrong JSON leaves storage untouched', async t => {
  saved.set('automem_server', 'https://saved.example')
  const original = new Map(saved)
  for (const response of [
    new Response('private response', { status: 401 }),
    new Response('', { status: 403 }),
    Response.redirect('https://other.example'),
    new Response('<html></html>'),
    Response.json({ status: 'healthy' }),
  ]) {
    const api = t.mock.method(globalThis, 'fetch', async () => response)
    await assert.rejects(connectToServer('https://chosen.example', 'bad-key'),
      response.status >= 400 ? /Access denied/ : /AutoMem API/)
    assert.deepEqual(saved, original)
    api.mock.restore()
  }
})

test('a blocked redirect leaves the user free to retry with the final URL', async t => {
  const api = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.redirect, 'error')
    if (url === 'https://old.example/graph/types') throw new TypeError('Failed to fetch')
    assert.equal(url, 'https://final.example/graph/types')
    return Response.json({ types: ['Memory'] })
  })
  await assert.rejects(connectToServer('https://old.example', 'example-key'), err => {
    assert.match(describeConnectError(err, 'https://old.example'), /redirects/)
    return true
  })
  assert.equal(saved.size, 0)
  await connectToServer('https://final.example', 'example-key')
  assert.equal(saved.get('automem_server'), 'https://final.example')
  assert.equal(api.mock.callCount(), 2)
})

test('invalid input cannot send or save a key', async t => {
  const api = t.mock.method(globalThis, 'fetch', () => assert.fail('unexpected request'))
  for (const url of ['ftp://host', '/api', 'https://user@host', 'https://host?key=value', 'https://host/#token']) {
    await assert.rejects(connectToServer(url, 'example-key'), /AutoMem API URL/)
  }
  await assert.rejects(connectToServer('https://chosen.example', '  '), /API token/)
  assert.equal(api.mock.callCount(), 0)
  assert.equal(saved.size, 0)
})

test('the connection timeout covers the response body and releases the timer', async t => {
  const timers = new Map()
  t.mock.method(globalThis, 'setTimeout', (callback, delay) => {
    timers.set(delay, callback)
    return delay
  })
  t.mock.method(globalThis, 'clearTimeout', id => timers.delete(id))
  t.mock.method(globalThis, 'fetch', async (_url, { signal }) => ({
    ok: true,
    status: 200,
    async json() {
      timers.get(15000)()
      assert.equal(signal.aborted, true)
      throw new DOMException('Aborted', 'AbortError')
    },
  }))
  await assert.rejects(connectToServer('https://chosen.example', 'example-key'), err => {
    assert.match(describeConnectError(err, 'https://chosen.example'), /too long/)
    return true
  })
  assert.equal(timers.size, 0)
  assert.equal(saved.size, 0)
})

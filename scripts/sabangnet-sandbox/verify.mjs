import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compare, genSaltSync } from 'bcryptjs'
import {
  parseSandboxCredentials,
  readSandboxProduct,
  sabangnetSandboxPlugin,
  sandboxProductMiddleware,
} from './vite-plugin.ts'
import { exampleProductCode, sandboxProductPath } from '../../src/features/sabangnet/sandbox-product-contract.ts'

const secret = genSaltSync(4)
const credentials = parseSandboxCredentials([
  'SABANGNET_SANDBOX_CLIENT_CD=mock-client',
  `SABANGNET_SANDBOX_SECRET=${secret}`,
  'SABANGNET_SANDBOX_SERVICE_ACCOUNT_ID=mock-service',
].join('\n'))
const timestamp = 1_800_000_000_000
const token = 'mock-token-never-in-browser'
const product = { productCode: '00023456', productName: '예제 상품' }

function mockUpstream(responses) {
  const requests = []
  return {
    requests,
    fetcher: async (input, init) => {
      requests.push({ input, init })
      const response = responses[requests.length - 1]
      assert.ok(response, 'Unexpected outbound request')
      return response
    },
  }
}

test('preserves bcrypt salt and sends only the fixed signed sandbox requests', async () => {
  assert.equal(credentials.secret, secret)
  const upstream = mockUpstream([
    Response.json({ access_token: token }),
    Response.json({ data: { ...product, extra: 'never forwarded' }, upstream: 'never forwarded' }),
  ])
  const result = await readSandboxProduct(credentials, upstream.fetcher, () => timestamp)
  assert.deepEqual(result, { product })
  assert.equal(upstream.requests.length, 2)
  const [auth, lookup] = upstream.requests
  assert.equal(auth.input, 'https://sandbox.sabangnet.co.kr/oauth2/token')
  assert.equal(auth.init.method, 'POST')
  assert.equal(auth.init.redirect, 'error')
  assert.equal(new Headers(auth.init.headers).get('content-type'), 'application/x-www-form-urlencoded')
  const { secretSign, ...form } = Object.fromEntries(auth.init.body)
  assert.deepEqual(form, {
    grant_type: 'client_credentials', clientType: 'SB_APP', clientCd: 'mock-client',
    timestamp: String(timestamp), authMode: 'SANDBOX',
  })
  const signature = Buffer.from(secretSign, 'base64').toString('utf8')
  assert.equal(await compare(`mock-client_${timestamp}`, signature), true)
  assert.equal(signature.startsWith(secret), true)
  assert.notEqual(result.product.productCode, exampleProductCode)
  assert.equal(lookup.input, 'https://sandbox.sabangnet.co.kr/v3/sb/product?productCode=12345678')
  assert.equal(lookup.init.method, 'GET')
  assert.equal(lookup.init.redirect, 'error')
  assert.equal(lookup.init.headers.Authorization, `Bearer ${token}`)
  assert.equal(lookup.init.headers['X-Svc-Acnt-Id'], 'mock-service')
})

test('reports missing configuration, authentication, lookup and response shape failures separately', async () => {
  assert.equal(parseSandboxCredentials('SABANGNET_SANDBOX_CLIENT_CD=only-one-key'), undefined)
  for (const { settings, responses, error, requests } of [
    { settings: undefined, responses: [], error: 'not_configured', requests: 0 },
    { settings: credentials, responses: [Response.json({ secret }, { status: 401 })], error: 'authentication', requests: 1 },
    { settings: credentials, responses: [Response.json({ token })], error: 'authentication', requests: 1 },
    { settings: credentials, responses: [Response.json({ access_token: token }), Response.json({ token }, { status: 502 })], error: 'lookup', requests: 2 },
    { settings: credentials, responses: [Response.json({ access_token: token }), new Response('<html>')], error: 'response_format', requests: 2 },
    { settings: credentials, responses: [Response.json({ access_token: token }), Response.json({ data: { productName: secret } })], error: 'response_format', requests: 2 },
    { settings: credentials, responses: [Response.json({ access_token: token }), Response.json({ data: [product] })], error: 'response_format', requests: 2 },
  ]) {
    const upstream = mockUpstream(responses)
    assert.deepEqual(await readSandboxProduct(settings, upstream.fetcher), { error })
    assert.equal(upstream.requests.length, requests)
  }
})

test('projects a direct product object and normalizes a numeric product code for display', async () => {
  const upstream = mockUpstream([
    Response.json({ access_token: token }),
    Response.json({ productCode: 98765432, productName: product.productName, token, secret }),
  ])
  assert.deepEqual(await readSandboxProduct(credentials, upstream.fetcher), {
    product: { productCode: '98765432', productName: product.productName },
  })
})

test('middleware checks loopback socket, Host, Origin and bodyless browser POST before loading credentials', async () => {
  const upstream = mockUpstream([
    Response.json({ access_token: token }),
    Response.json({ data: product, token, secret }),
  ])
  let credentialsRead = 0
  const handler = sandboxProductMiddleware(() => {
    credentialsRead++
    return credentials
  }, 'http', upstream.fetcher)

  const headers = { host: '127.0.0.1:5173', origin: 'http://127.0.0.1:5173', 'sec-fetch-site': 'same-origin' }
  async function request(overrides = {}) {
    const output = {}
    await handler({
      url: sandboxProductPath, method: 'POST', socket: { remoteAddress: '::ffff:127.0.0.1' }, headers,
      ...overrides,
    }, {
      writeHead(status, responseHeaders) { Object.assign(output, { status, responseHeaders }) },
      end(body) { output.body = body },
    }, () => { output.next = true })
    return output
  }

  assert.deepEqual(await request({ url: '/test/sabangnet' }), { next: true })
  for (const [overrides, status] of [
    [{ socket: { remoteAddress: '192.168.1.9' } }, 403],
    [{ headers: { ...headers, host: 'other.example' } }, 403],
    [{ headers: { ...headers, origin: 'http://localhost:8000' } }, 403],
    [{ headers: { host: headers.host } }, 403],
    [{ headers: { ...headers, 'sec-fetch-site': 'cross-site' } }, 403],
    [{ method: 'GET' }, 405],
    [{ url: sandboxProductPath + '?productCode=87654321' }, 405],
    [{ headers: { ...headers, 'content-length': '4' } }, 405],
  ]) {
    const result = await request(overrides)
    assert.equal(result.status, status)
    assert.deepEqual(JSON.parse(result.body), { error: 'unavailable' })
  }
  assert.equal(credentialsRead, 0)
  assert.equal(upstream.requests.length, 0)
  const activeRequest = request()
  const overlap = await request()
  assert.equal(overlap.status, 409)
  assert.deepEqual(JSON.parse(overlap.body), { error: 'busy' })
  const result = await activeRequest
  assert.equal(result.status, 200)
  assert.equal(result.responseHeaders['Cache-Control'], 'no-store')
  assert.deepEqual(JSON.parse(result.body), { product })
  assert.equal(credentialsRead, 1)
  assert.equal(upstream.requests.length, 2)
})

test('the Vite plugin is registered as a dev-server-only middleware', () => {
  const plugin = sabangnetSandboxPlugin()
  assert.equal(plugin.apply, 'serve')
  assert.equal(typeof plugin.configureServer, 'function')
  assert.equal(plugin.configurePreviewServer, undefined)
})

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { compare, genSaltSync } from 'bcryptjs'
import {
  parseSandboxCredentials,
  readSandboxCredentials,
  readSandboxExamples,
  readSandboxProduct,
  sabangnetSandboxPlugin,
  sandboxProductMiddleware,
} from './vite-plugin.ts'
import { exampleProductCode, sandboxExamplesPath, sandboxProductPath } from '../../src/features/sabangnet/sandbox-product-contract.ts'

const secret = genSaltSync(4)
const credentials = parseSandboxCredentials([
  'SABANGNET_SANDBOX_CLIENT_CD=mock-client',
  `SABANGNET_SANDBOX_SECRET=${secret}`,
  'SABANGNET_SANDBOX_SERVICE_ACCOUNT_ID=mock-service',
].join('\n'))
const timestamp = 1_800_000_000_000
const token = 'mock-token-never-in-browser'
const product = { productCode: '00023456', productName: '예제 상품' }

test('prefers the per-user Windows file and falls back only if it is absent', () => {
  const root = mkdtempSync(join(tmpdir(), 'atelier-sabangnet-'))
  const appData = join(root, 'app-data')
  const atelierDir = join(appData, 'Atelier')
  const localFile = join(atelierDir, 'sabangnet-sandbox.env')
  const legacyFile = join(root, '.env.sabangnet-sandbox.local')
  const config = client => [
    `SABANGNET_SANDBOX_CLIENT_CD=${client}`,
    `SABANGNET_SANDBOX_SECRET=${secret}`,
    'SABANGNET_SANDBOX_SERVICE_ACCOUNT_ID=mock-service',
  ].join('\n')
  try {
    mkdirSync(atelierDir, { recursive: true })
    assert.equal(readSandboxCredentials(root, appData), undefined)
    writeFileSync(legacyFile, config('legacy-client'))
    assert.equal(readSandboxCredentials(root, appData).clientCd, 'legacy-client')
    assert.equal(readSandboxCredentials(root, '').clientCd, 'legacy-client')
    writeFileSync(localFile, config('pc-client'))
    assert.deepEqual(readSandboxCredentials(root, appData), { ...credentials, clientCd: 'pc-client' })
    writeFileSync(localFile, 'SABANGNET_SANDBOX_CLIENT_CD=partial')
    assert.equal(readSandboxCredentials(root, appData), undefined)
    unlinkSync(localFile)
    mkdirSync(localFile)
    assert.equal(readSandboxCredentials(root, appData), undefined)
    rmdirSync(localFile)
  } finally {
    for (const file of [localFile, legacyFile]) {
      try { unlinkSync(file) } catch (error) { if (error.code !== 'ENOENT' && error.code !== 'EISDIR' && error.code !== 'EPERM') throw error }
    }
    for (const dir of [localFile, atelierDir, appData, root]) {
      try { rmdirSync(dir) } catch (error) { if (error.code !== 'ENOENT') throw error }
    }
  }
})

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

test('queries only the fixed examples, preserving explicit read-only POST bodies and isolating failures', async () => {
  const paths = [
    '/product?productCode=12345678', '/product-info-notice/WEAR', '/mall/CHOP', '/mall/SHOP', '/mall/GLOBAL',
    '/category', '/category/01', '/standard-category?largeCategory=FASHION_CLOTHES&page=1&perPage=100',
    '/standard-category/S001172', '/order', '/cs', '/claim',
  ]
  const calls = []
  const waits = []
  const fetcher = async (url, options) => {
    calls.push({ url, options })
    assert.equal(options.redirect, 'error')
    const path = url.replace('https://sandbox.sabangnet.co.kr', '')
    if (path === '/oauth2/token') return Response.json({ access_token: token })
    if (path === '/v3/sb/mall/CHOP') return Response.json({ malls: [], authorization: 'Bearer extra-token' }, { status: 502 })
    if (path === '/v3/sb/mall/SHOP') throw new Error(token)
    if (path === '/v3/sb/mall/GLOBAL') return new Response('<html>unexpected</html>')
    if (path === '/v3/sb/category') return Response.json(null)
    if (path === '/v3/sb/category/01') return Response.json(0)
    return Response.json({
      data: { ...product, html: '<b>예제</b>', imageUrl: 'https://example.invalid/item.jpg' },
      account: { svc_acnt_id: 'other-account', message: `Account mock-service and token ${token}` },
      client_secret: 'another-secret',
      extra: [null, 0, [], 'Bearer extra-token'],
    })
  }
  const result = await readSandboxExamples(credentials, fetcher, () => Date.UTC(2026, 10, 30, 15, 10), async ms => { waits.push(ms) })
  assert.equal(calls[0].url, 'https://sandbox.sabangnet.co.kr/oauth2/token')
  assert.deepEqual(calls.slice(1).map(({ url }) => url), paths.map(path => 'https://sandbox.sabangnet.co.kr/v3/sb' + path))
  assert.deepEqual(calls.slice(1).map(({ options }) => options.method), [...Array(9).fill('GET'), 'POST', 'POST', 'POST'])
  assert.deepEqual(waits, Array(12).fill(250))
  assert.equal(calls.slice(1).every(({ options }) => options.headers.Authorization === `Bearer ${token}` &&
    options.headers['X-Svc-Acnt-Id'] === 'mock-service'), true)
  assert.deepEqual(calls.slice(10).map(({ options }) => JSON.parse(options.body)), [
    { page: 1, perPage: 100, startDate: '20261130', endDate: '20261130', dateSearchCondition: 1,
      updateOrderStsYn: 'N', orderStatusList: ['001', '002'],
      responseItems: ['SB_ORD_NO', 'SHOP_ORD_NO', 'ORDER_STATUS', 'CM_PRD_NM', 'CM_SKU_NM', 'ORD_CNT', 'CT_DELIVERY_COST'] },
    { page: 1, perPage: 100, startDate: '20261130000000', endDate: '20261130235959', csStatus: 'NEW_RECEIPT' },
    { page: 1, perPage: 100, startDate: '20261130', endDate: '20261130',
      responseItems: ['SB_ORD_NO', 'SHOP_ORD_NO', 'CLAIM_TEXT', 'CLAIM_STS_DIV_CD'] },
  ])
  assert.equal(result.results.length, 12)
  assert.deepEqual(result.results.slice(2, 7), [
    { id: 'mall-chop', status: 502, error: 'lookup', data: { malls: [], authorization: '[가림]' } },
    { id: 'mall-shop', status: null, error: 'lookup' },
    { id: 'mall-global', status: 200, error: 'response_format' },
    { id: 'category-list', status: 200, data: null },
    { id: 'category-one', status: 200, data: 0 },
  ])
  assert.deepEqual(result.results[0].data, {
    data: { ...product, html: '<b>예제</b>', imageUrl: 'https://example.invalid/item.jpg' },
    account: { svc_acnt_id: '[가림]', message: 'Account [가림] and token [가림]' },
    client_secret: '[가림]', extra: [null, 0, [], '[가림]'],
  })
})

test('backs off and repeats the identical read-only request only once per batch on rate limit', async () => {
  const orderBodies = []
  const waits = []
  const result = await readSandboxExamples(credentials, async (url, options) => {
    if (url.endsWith('/oauth2/token')) return Response.json({ access_token: token })
    if (url.endsWith('/order')) {
      orderBodies.push(options.body)
      if (orderBodies.length === 1) return Response.json({ code: 'GW_RATE_001' }, { status: 429 })
    }
    if (url.endsWith('/claim')) return Response.json({ code: 'GW_RATE_001' }, { status: 429 })
    return Response.json({ results: [] })
  }, () => timestamp, async ms => { waits.push(ms) })
  assert.equal(orderBodies.length, 2)
  assert.equal(orderBodies[0], orderBodies[1])
  assert.equal(JSON.parse(orderBodies[1]).updateOrderStsYn, 'N')
  assert.deepEqual(waits.filter(ms => ms !== 250), [1000])
  assert.equal(result.results.find(item => item.id === 'orders').status, 200)
  assert.deepEqual(result.results.at(-1), {
    id: 'claims', status: 429, error: 'lookup', data: { code: 'GW_RATE_001' },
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
  assert.equal((await request({ url: sandboxExamplesPath + '?path=/order-status' })).status, 405)
  assert.equal((await request({ url: sandboxExamplesPath, method: 'GET' })).status, 405)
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

import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import { mkdirSync, mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { PassThrough } from 'node:stream'
import { test } from 'node:test'
import { compare, genSaltSync } from 'bcryptjs'
import {
  editLiveProduct,
  parseSandboxCredentials,
  readLiveChannelMalls,
  readLiveCredentials,
  readLiveOrderMatrix,
  readLiveProduct,
  readLiveReads,
  readSandboxCredentials,
  readSandboxExamples,
  readSandboxProduct,
  sabangnetSandboxPlugin,
  sandboxProductMiddleware,
  saveLiveChannelDescription,
} from './vite-plugin.ts'
import {
  liveChannelDescriptionPath, liveChannelMallsPath, maxLiveChannelDescriptionBytes,
} from '../../src/features/sabangnet/live-channel-description-contract.ts'
import { editableLiveProductCode, liveProductEditPath } from '../../src/features/sabangnet/live-product-edit-contract.ts'
import { maxLiveProductEditBytes } from './live-product-edit.ts'
import { liveProductPath } from '../../src/features/sabangnet/live-product-contract.ts'
import { liveOrderMatrixPath } from '../../src/features/sabangnet/live-order-matrix-contract.ts'
import { liveOrderLinksPath, parseOrderLinksQuery } from '../../src/features/sabangnet/live-order-links-contract.ts'
import { liveReadOperations, liveReadsPath } from '../../src/features/sabangnet/live-read-contract.ts'
import { planLiveReads } from './live-read.ts'
import { collectLiveOrderLinks } from './live-order-matrix.ts'
import {
  getSabangnetSendHistoryUrl, parseSabangnetSendHistoryPaste,
  readSabangnetSendHistory, saveSabangnetSendHistory,
} from '../../src/features/sabangnet/send-history.ts'
import { exampleProductCode, sandboxExamplesPath, sandboxProductPath } from '../../src/features/sabangnet/sandbox-product-contract.ts'
import { sandboxClaimResponseItems, sandboxOrderResponseItems } from './response-fields.ts'

const secret = genSaltSync(4)
const credentials = parseSandboxCredentials([
  'SABANGNET_SANDBOX_CLIENT_CD=mock-client',
  `SABANGNET_SANDBOX_SECRET=${secret}`,
  'SABANGNET_SANDBOX_SERVICE_ACCOUNT_ID=mock-service',
].join('\n'))
const timestamp = 1_800_000_000_000
const token = 'mock-token-never-in-browser'
const product = { productCode: '00023456', productName: '예제 상품' }

test('builds the fixed send-history view and accepts only explicit text pairs or a standalone code', () => {
  const code = '00009001'
  assert.equal(getSabangnetSendHistoryUrl(code), 'https://sbadmin01.sabangnet.co.kr/#/popup/views/pages/product/component/product-inquiry/product-send-shma-popup.vue?menuNo=533&prdNo=00009001')
  for (const invalid of ['', '9001&menuNo=4', '9001\n', '9001/123', '９００１']) {
    assert.equal(getSabangnetSendHistoryUrl(invalid), null)
  }
  assert.deepEqual(parseSabangnetSendHistoryPaste([
    '합성 판매처\t00007000', '합성 판매처\t00007000', 'MOCK-002', 'fixture@example.invalid\t00007003',
    '1\t송신-번호\t00007009', 'fixture@example.invalid', 'https://example.invalid/mock', '<html>fixture</html>',
  ].join('\n')), [
    { shopName: '합성 판매처', mallProductCode: '00007000' },
    { shopName: '', mallProductCode: 'MOCK-002' },
    { shopName: '', mallProductCode: '00007003' },
  ])
  assert.deepEqual(parseSabangnetSendHistoryPaste('No.\t송신No\t쇼핑몰 상품코드\n00001234'), [])
})

test('isolates local send history by account and exact product code without retaining unrelated fields', () => {
  const slots = new Map()
  const storage = {
    getItem: key => slots.get(key) ?? null,
    setItem: (key, value) => slots.set(key, value),
  }
  const actor = 'fixture-actor-a'
  const code = '00009001'
  const input = { shopName: ' 합성 판매처 ', mallProductCode: '00007000', email: 'fixture@example.invalid', html: '<table />' }
  const saved = saveSabangnetSendHistory(storage, actor, code, [input, input, { shopName: '', mallProductCode: 'MOCK-01' }])
  assert.deepEqual(saved.rows, [
    { shopName: '합성 판매처', mallProductCode: '00007000' },
    { shopName: '', mallProductCode: 'MOCK-01' },
  ])
  assert.deepEqual(readSabangnetSendHistory(storage, actor, code), saved)
  assert.equal(readSabangnetSendHistory(storage, actor, '9001'), null)
  assert.equal(readSabangnetSendHistory(storage, 'fixture-actor-b', code), null)
  assert.throws(() => saveSabangnetSendHistory(storage, '', code, []), TypeError)
  assert.throws(() => saveSabangnetSendHistory(storage, actor, '9001\n', []), TypeError)
  assert.throws(() => saveSabangnetSendHistory(storage, 'fixture@example.invalid', code, []), TypeError)
  const [[key, raw]] = slots
  assert.equal(raw.includes('fixture@example.invalid') || raw.includes('<table'), false)
  for (const forged of [
    '{broken',
    JSON.stringify({ importedAt: 'invalid-date', rows: saved.rows }),
    JSON.stringify({ ...saved, rows: [input] }),
    JSON.stringify({ ...saved, rows: [...saved.rows, saved.rows[0]] }),
  ]) {
    slots.set(key, forged)
    assert.equal(readSabangnetSendHistory(storage, actor, code), null)
  }
})

test('parses separate send-history tables in an inert synthetic document', {
  skip: !process.env.ATELIER_SEND_HISTORY_CHROMIUM,
}, async () => {
  const { build } = await import('esbuild')
  const { chromium } = await import('playwright-core')
  const bundle = await build({
    entryPoints: ['src/features/sabangnet/send-history.ts'],
    bundle: true, format: 'iife', globalName: 'sendHistory', write: false,
  })
  const browser = await chromium.launch({ executablePath: process.env.ATELIER_SEND_HISTORY_CHROMIUM, headless: true })
  try {
    const page = await browser.newPage()
    const requests = []
    await page.route('**/*', route => {
      requests.push(route.request().url())
      return route.abort()
    })
    await page.addScriptTag({ content: bundle.outputFiles[0].text })
    const rows = await page.evaluate(() => window.sendHistory.parseSabangnetSendHistoryPaste('00111111', `
      <table><thead><tr><th>No.</th><th>송신구분<br>송신No</th><th>쇼핑몰<br>판매ID</th>
        <th>쇼핑몰상품코드<br>상품명</th><th>첫송신일시<br>재송신일시<br>수정송신일시</th></tr></thead></table>
      <table><tbody>
        <tr><td>1</td><td><a href="https://example.invalid/sent">SEQUENCE-11</a></td>
          <td><img src="https://example.invalid/shop0444.png">fixture@example.invalid</td>
          <td><a href="https://example.invalid/product">00007000</a><br>예제 상품</td><td>날짜</td></tr>
        <tr><td>2</td><td><a>SEQUENCE-22</a></td>
          <td><img src="https://example.invalid/shop04440.png">합성판매계정</td>
          <td><a>MOCK-02</a></td><td>날짜</td></tr>
        <tr><td>3</td><td><a>SEQUENCE-33</a></td>
          <td><span>합성 판매처</span><br>unknown-login</td>
          <td><a>MOCK-03</a></td><td>날짜</td></tr>
        <tr><td>4</td><td><a>SEQUENCE-44</a></td><td></td><td>예제 상품 이름만</td><td>날짜</td></tr>
      </tbody></table>
      <script>window.sendHistoryScriptRan = true</script>
    `))
    assert.deepEqual(rows, [
      { shopName: '카카오스타일 (지그재그, 포스티)', mallProductCode: '00007000' },
      { shopName: '', mallProductCode: 'MOCK-02' },
      { shopName: '합성 판매처', mallProductCode: 'MOCK-03' },
    ])
    const headerless = await page.evaluate(() => {
      const parse = window.sendHistory.parseSabangnetSendHistoryPaste
      const html = `
        <table><tr><td></td><td></td><td></td><td></td><td></td></tr></table>
        <table><tr><td>1</td><td>연동생성<br><a>MOCK-SEND-001</a></td>
          <td><img src="https://example.invalid/shop0444.gif">fixture@example.invalid</td>
          <td><a>00009000</a><br>합성 상품명</td><td>날짜</td></tr></table>`
      return {
        plainMarker: parse('송신내역\nMOCK-SEND-001', html),
        htmlMarker: parse('', '<span>송신내역</span>' + html),
        changedPage: parse('다른 화면\n합성 판매처\t00005000', html),
        changedLogo: parse('송신내역\n합성 판매처\t00005000', html.replace('.gif', '.png')),
        missingAnchor: parse('송신내역\nMOCK-SEND-001', html.replace('<a>00009000</a>', '00009000')),
      }
    })
    const sendHistoryRow = [{ shopName: '카카오스타일 (지그재그, 포스티)', mallProductCode: '00009000' }]
    const tsvRow = [{ shopName: '합성 판매처', mallProductCode: '00005000' }]
    assert.deepEqual(headerless, {
      plainMarker: sendHistoryRow, htmlMarker: sendHistoryRow,
      changedPage: tsvRow, changedLogo: tsvRow, missingAnchor: [],
    })
    assert.equal(await page.evaluate(() => Boolean(window.sendHistoryScriptRan)), false)
    assert.deepEqual(requests, [])
  } finally {
    await browser.close()
  }
})
const liveCredentials = { clientCd: 'live-client-mock', secret, serviceAccountId: 'live-service-mock' }
const liveProduct = {
  productCode: '00123456', productName: '모의 운영 상품', status: 'SUCCESS', brandName: '', consumerPrice: 0,
  productDetailDescription: '<script>mock()</script>',
  additionalDetailDescription1: '', additionalDetailDescription2: null,
  imageInfo: [{ imageSrno: '0', imagePath: 'https://example.invalid/sample.png' }],
  optionInfo: { options: [{ optionName: '색', additionalAmount: 0, stockQuantity: 0 }] },
}

test('prefers the per-user Windows file and falls back only if it is absent', () => {
  const root = mkdtempSync(join(tmpdir(), 'atelier-sabangnet-'))
  const appData = join(root, 'app-data')
  const atelierDir = join(appData, 'Atelier')
  const localFile = join(atelierDir, 'sabangnet-sandbox.env')
  const liveFile = join(atelierDir, 'sabangnet-live.env')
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
    assert.equal(readLiveCredentials(appData), undefined)
    assert.equal(readSandboxCredentials(root, appData).clientCd, 'legacy-client')
    assert.equal(readSandboxCredentials(root, '').clientCd, 'legacy-client')
    writeFileSync(localFile, config('pc-client'))
    assert.equal(readLiveCredentials(appData), undefined)
    writeFileSync(liveFile, [
      `SABANGNET_LIVE_CLIENT_CD=${liveCredentials.clientCd}`,
      `SABANGNET_LIVE_SECRET=${secret}`,
      `SABANGNET_LIVE_SERVICE_ACCOUNT_ID=${liveCredentials.serviceAccountId}`,
    ].join('\n'))
    assert.deepEqual(readLiveCredentials(appData), liveCredentials)
    assert.deepEqual(readSandboxCredentials(root, appData), { ...credentials, clientCd: 'pc-client' })
    writeFileSync(localFile, 'SABANGNET_SANDBOX_CLIENT_CD=partial')
    assert.equal(readSandboxCredentials(root, appData), undefined)
    unlinkSync(localFile)
    mkdirSync(localFile)
    assert.equal(readSandboxCredentials(root, appData), undefined)
    rmdirSync(localFile)
  } finally {
    for (const file of [localFile, liveFile, legacyFile]) {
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

test('live calls use production authentication and a single GET, preserving leading zeros and sanitizing the selected successful row', async () => {
  for (const wrapped of [false, true]) {
    const response = {
      results: [
        { productCode: 123456, productName: '번호 불일치', status: 'SUCCESS' },
        { productCode: liveProduct.productCode, productName: '실패 행', status: 'FAIL' },
        { ...liveProduct, authorization: `Bearer ${token}`, adminMemo: `memo ${liveCredentials.serviceAccountId}` },
      ], successCount: 2, failCount: 1, totalCount: 3, rawEnvelopeValue: 'do not forward',
    }
    const upstream = mockUpstream([
      Response.json({ access_token: token }),
      Response.json(wrapped ? { data: response } : response),
      Response.json({ results: [] }),
    ])
    const output = await readLiveProduct(liveProduct.productCode, liveCredentials, upstream.fetcher, () => timestamp)
    assert.deepEqual(output.product, { ...liveProduct, authorization: '[가림]', adminMemo: `memo ${liveCredentials.serviceAccountId}` })
    assert.equal(output.orderChannels.status, 'complete')
    assert.deepEqual(output.orderChannels.rows, [])
    assert.equal(upstream.requests.length, 3)
    const [auth, get] = upstream.requests
    assert.equal(auth.input, 'https://api.sabangnet.co.kr/oauth2/token')
    assert.equal(auth.init.method, 'POST')
    assert.equal(auth.init.redirect, 'error')
    assert.equal(auth.init.body.has('authMode'), false)
    assert.equal(auth.init.body.get('clientCd'), liveCredentials.clientCd)
    assert.equal(await compare(`${liveCredentials.clientCd}_${timestamp}`, Buffer.from(auth.init.body.get('secretSign'), 'base64').toString()), true)
    assert.equal(get.input, 'https://api.sabangnet.co.kr/v3/sb/product?productCode=00123456')
    assert.equal(get.init.method, 'GET')
    assert.equal(get.init.redirect, 'error')
    assert.equal(get.init.body, undefined)
    assert.deepEqual(get.init.headers, { Authorization: `Bearer ${token}`, 'X-Svc-Acnt-Id': liveCredentials.serviceAccountId })
  }
})

test('live lookup distinguishes settings, authentication, permission, empty, failed, mismatched and malformed results', async () => {
  const missing = mockUpstream([])
  assert.deepEqual(await readLiveProduct('5,6', liveCredentials, missing.fetcher), { error: 'invalid_code' })
  assert.deepEqual(await readLiveProduct('5\n', liveCredentials, missing.fetcher), { error: 'invalid_code' })
  assert.deepEqual(await readLiveProduct('5', undefined, missing.fetcher), { error: 'not_configured' })
  assert.equal(missing.requests.length, 0)
  const authFailure = mockUpstream([Response.json({}, { status: 401 })])
  assert.deepEqual(await readLiveProduct('5', liveCredentials, authFailure.fetcher), { error: 'authentication' })
  assert.equal(authFailure.requests.length, 1)
  for (const [response, error] of [
    [Response.json({}, { status: 401 }), 'authentication'],
    [Response.json({}, { status: 403 }), 'permission'],
    [Response.json({}, { status: 404 }), 'not_found'],
    [Response.json({ results: [], failCount: 0 }), 'not_found'],
    [Response.json({ results: [], failCount: 1 }), 'product_failed'],
    [Response.json({ results: [{ status: 'FAIL' }], failCount: 1 }), 'product_failed'],
    [Response.json({ results: [{}] }), 'response_format'],
    [Response.json({ results: [{ ...liveProduct, status: 'FAIL' }] }), 'product_failed'],
    [Response.json({ results: [{ ...liveProduct, productCode: 123456 }] }), 'code_mismatch'],
    [Response.json({ results: [liveProduct, liveProduct] }), 'response_format'],
    [Response.json({ data: { ...liveProduct, status: false } }), 'product_failed'],
    [Response.json({ data: null }), 'not_found'],
    [Response.json({ data: { productName: '잘못된 응답' } }), 'response_format'],
    [new Response('broken JSON'), 'response_format'],
  ]) {
    const upstream = mockUpstream([Response.json({ access_token: token }), response])
    assert.deepEqual(await readLiveProduct(liveProduct.productCode, liveCredentials, upstream.fetcher), { error })
    assert.equal(upstream.requests.length, 2)
  }
})

test('reads the deployed live data object with boolean status and masks its service account identifier', async () => {
  const imagePath = `https://example.invalid/${liveCredentials.serviceAccountId}/image.png`
  const product = {
    ...liveProduct, status: true, svcAcntId: liveCredentials.serviceAccountId, clientId: liveCredentials.clientCd,
    attributeInfo: { sample: 0 },
    imageInfo: [{ imageSrno: '0', imagePath }],
    productDetailDescription: `<p>${liveCredentials.clientCd} ${liveCredentials.serviceAccountId} ${token} ${secret}</p>`,
  }
  const upstream = mockUpstream([
    Response.json({ access_token: token }),
    Response.json({ code: 'OK', message: '정상', data: product }),
    Response.json({ data: [] }),
  ])
  const output = await readLiveProduct(product.productCode, liveCredentials, upstream.fetcher)
  assert.deepEqual(output.product, {
    ...product, svcAcntId: '[가림]', clientId: '[가림]',
    productDetailDescription: `<p>${liveCredentials.clientCd} ${liveCredentials.serviceAccountId} [가림] [가림]</p>`,
  })
  assert.equal(output.orderChannels.status, 'complete')
})

test('projects only exact SKU channel codes across order pages and keeps the product on partial failure', async () => {
  const code = liveProduct.productCode
  const first = { SB_PRD_CD: code, SHOP_NM: '모의 판매처', SHOP_PRD_CD: '0007', RECEIVER_NM: 'never forward' }
  const second = { sbPrdCd: code, shopNm: '다른 판매처', shopPrdCd: '0008', private: 'never forward' }
  const upstream = mockUpstream([
    Response.json({ access_token: token }),
    Response.json({ results: [liveProduct] }),
    Response.json({ results: [
      first,
      { ...first, SB_PRD_CD: 123456, SHOP_PRD_CD: 'wrong' },
      { ...first, SB_PRD_CD: '00123457', SHOP_PRD_CD: 'other-product' },
    ], totalCount: 201 }),
    Response.json({ data: { results: [{ ...first, SHOP_NM: ' 모의 판매처 ' }, second] } }),
    Response.json({ message: 'never forward' }, { status: 503 }),
  ])
  const checkedAt = Date.UTC(2026, 10, 30, 15, 1)
  const result = await readLiveProduct(code, liveCredentials, upstream.fetcher, () => checkedAt)
  assert.deepEqual(result, {
    product: liveProduct,
    orderChannels: {
      status: 'partial', startDate: '20261102', endDate: '20261201',
      rows: [{ shopName: '모의 판매처', mallProductCode: '0007' }, { shopName: '다른 판매처', mallProductCode: '0008' }],
    },
  })
  assert.equal(upstream.requests.length, 5)
  const orderSignal = upstream.requests[2].init.signal
  assert.ok(orderSignal instanceof AbortSignal)
  assert.notEqual(orderSignal, upstream.requests[1].init.signal)
  upstream.requests.slice(2).forEach(({ input, init }, index) => {
    assert.equal(init.signal, orderSignal)
    assert.equal(input, 'https://api.sabangnet.co.kr/v3/sb/order')
    assert.equal(init.redirect, 'error')
    assert.equal(init.method, 'POST')
    assert.deepEqual(init.headers, {
      Authorization: `Bearer ${token}`, 'X-Svc-Acnt-Id': liveCredentials.serviceAccountId, 'Content-Type': 'application/json',
    })
    assert.deepEqual(JSON.parse(init.body), {
      startDate: '20261102', endDate: '20261201', dateSearchCondition: 2, page: index + 1, perPage: 100,
      cmPrdNm: liveProduct.productName, updateOrderStsYn: 'N', responseItems: ['SB_PRD_CD', 'SHOP_NM', 'SHOP_PRD_CD'],
    })
  })
})

test('prefers order pagination flags and totals over the number of rows on each page', async () => {
  const fullPage = Array.from({ length: 100 }, () => ({}))
  for (const pages of [
    [{ data: { results: [], hasNext: true, totalPage: 1 } }, { results: fullPage, hasNext: false, totalPage: 3 }],
    [{ results: [], totalPage: 2 }, { results: fullPage }],
    [{ data: { results: [], totalItemCnt: 200, totalCount: 100 } }, { results: fullPage }],
  ]) {
    const upstream = mockUpstream([
      Response.json({ access_token: token }),
      Response.json({ results: [liveProduct] }),
      ...pages.map(page => Response.json(page)),
    ])
    const result = await readLiveProduct(liveProduct.productCode, liveCredentials, upstream.fetcher)
    assert.equal(result.orderChannels.status, 'complete')
    assert.equal(upstream.requests.length, 4)
  }
})

test('distinguishes a complete order search, first-page unavailability, and the five-page cap', async () => {
  const emptyOrderPage = { page: 1, totalPage: 0, curItemCnt: 0, totalItemCnt: 0, hasNext: false, results: [] }
  for (const [pages, status] of [
    [[Response.json({ results: [], totalCount: 0 })], 'complete'],
    [[Response.json(emptyOrderPage, { status: 404 })], 'complete'],
    [[Response.json({ data: emptyOrderPage }, { status: 404 })], 'complete'],
    [[Response.json({ message: 'not found' }, { status: 404 })], 'unavailable'],
    [[Response.json({ results: [] }, { status: 404 })], 'unavailable'],
    [[Response.json({ ...emptyOrderPage, totalItemCnt: 1 }, { status: 404 })], 'unavailable'],
    [[Response.json({ message: 'missing scope' }, { status: 403 })], 'unavailable'],
    [[Response.json({ data: { success: false, results: [] } })], 'unavailable'],
    [Array.from({ length: 5 }, () => Response.json({ data: { results: [], totalCount: 501 } })), 'partial'],
  ]) {
    const upstream = mockUpstream([Response.json({ access_token: token }), Response.json({ results: [liveProduct] }), ...pages])
    const result = await readLiveProduct(liveProduct.productCode, liveCredentials, upstream.fetcher)
    assert.deepEqual(result.product, liveProduct)
    assert.equal(result.orderChannels.status, status)
    assert.deepEqual(result.orderChannels.rows, [])
    assert.equal(upstream.requests.length, pages.length + 2)
  }
})

test('live result renders HTML and image paths as text and keeps numeric zero and empty values distinct', async () => {
  const { build } = await import('esbuild')
  const { createElement } = await import('react')
  const { renderToStaticMarkup } = await import('react-dom/server')
  const bundle = await build({
    entryPoints: ['src/features/sabangnet/SabangnetLiveProduct.tsx'],
    alias: { '@': resolve('src') },
    bundle: true, format: 'cjs', platform: 'node', packages: 'external', jsx: 'automatic', write: false,
  })
  const localModule = { exports: {} }
  new Function('require', 'module', 'exports', bundle.outputFiles[0].text)(
    createRequire(resolve('package.json')), localModule, localModule.exports,
  )
  const aliases = ['별칭 A', '', '  ', null]
  const options = Array.from({ length: 40 }, (_, index) => ({
    optionName: `옵션 ${index + 1}`, skuCode: `SKU-${index + 1}`, additionalAmount: 0, safetyStockQuantity: 0,
    ...(index < aliases.length ? { abbreviationName: aliases[index] } : {}),
  }))
  const html = renderToStaticMarkup(createElement(localModule.exports.SabangnetLiveProduct, {
    product: {
      ...liveProduct, optionInfo: { options }, managementCostPrice: 0, modelName: '예제 모델', modelNo: '007',
      prtProductName: '모의 출력용 이름',
      manufacturerName: '예제 제조사', originName: '예제 원산지',
      addProductGroupId: 'MOCK-GROUP',
      attributeInfo: [{ attributeClassificationCode: 'WEAR', attributeSrno: 1, attributeText: '고시 예제' }],
      productCertifications: [{
        certificationNo: 'MOCK-1', organizationName: '모의 인증기관',
        validityStartDate: '2026-01-01', validityEndDate: '2027-01-01',
        issueDate: '2025-12-31', certificationDate: '2025-12-30', certificationField: '모의 인증분야',
      }],
    },
  }))
  assert.match(html, /상품번호<\/dt><dd[^>]*>00123456<\/dd>/)
  assert.match(html, />상품명<\/dt><dd[^>]*>모의 운영 상품<\/dd>/)
  assert.match(html, />출력 상품명<\/dt><dd[^>]*>모의 출력용 이름<\/dd>/)
  assert.match(html, /소비자가<\/dt><dd[^>]*>0<\/dd>/)
  assert.match(html, /브랜드<\/dt><dd[^>]*>빈 문자열<\/dd>/)
  assert.match(html, /추가 상세 HTML 2<\/summary><pre[^>]*>null<\/pre>/)
  assert.match(html, /추가 상세 HTML 3<\/summary><pre[^>]*>미반환<\/pre>/)
  assert.ok(html.includes('&lt;script&gt;mock()&lt;/script&gt;'))
  assert.ok(html.includes('https://example.invalid/sample.png'))
  assert.ok(html.includes('40건'))
  assert.ok(html.includes('옵션 40'))
  assert.ok(html.includes('SKU-40'))
  assert.ok(html.includes('안전재고'))
  const optionTable = html.match(/<table aria-label="옵션"[^>]*>[\s\S]*?<\/table>/)?.[0] ?? ''
  const aliasColumn = [...optionTable.matchAll(/<th\s[^>]*>(.*?)<\/th>/g)].findIndex(([, heading]) => heading === '옵션 별칭')
  assert.notEqual(aliasColumn, -1)
  const optionRows = [...optionTable.matchAll(/<tr>(<td[\s\S]*?)<\/tr>/g)]
  assert.deepEqual(optionRows.slice(0, 5).map(([, row]) => [...row.matchAll(/<td[^>]*>(.*?)<\/td>/g)][aliasColumn]?.[1]), [
    '별칭 A', '값 없음', '값 없음', '값 없음', '미반환',
  ])
  assert.match(html, /관리원가<\/dt><dd[^>]*>0<\/dd>/)
  for (const value of ['예제 모델', '007', '예제 제조사', '예제 원산지', 'MOCK-GROUP', 'WEAR', '고시 예제',
    'MOCK-1', '모의 인증기관', '2027-01-01', '2025-12-31', '2025-12-30', '모의 인증분야']) {
    assert.ok(html.includes(value), value)
  }
  assert.doesNotMatch(html, /<script|<img|href="https:\/\/example\.invalid/)
  const empty = renderToStaticMarkup(createElement(localModule.exports.SabangnetLiveProduct, {
    product: { ...liveProduct, attributeInfo: [], productCertifications: [] },
  }))
  assert.match(empty, /상품정보제공고시<\/h3><p[^>]*>0건/)
  assert.match(empty, /상품 인증<\/h3><p[^>]*>0건/)
})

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
    '/standard-category/S001172', '/order', '/cs', '/claim', '/sku?skuCode=SKU-001',
  ]
  const warehousePaths = [
    '/product/shipping_products?member_id=70&page=1', '/product/sales_products?member_id=70&page=1',
    '/inventory/stock/10', '/inventory/stocks?member_id=70&shipping_product_ids=10&shipping_product_ids=20&page=1',
    '/inventory/stock/locations?shipping_product_ids=1&shipping_product_ids=3&loc_type=2&location_id=2',
    '/inventory/stock_expire?shipping_product_ids=11&shipping_product_ids=10&page=1',
    '/inventory/receiving_plans?member_id=70&page=1', '/inventory/receiving_plan_result/16',
    '/inventory/receiving_works?member_id=70&start_dt=20260506&end_dt=20260506&page=1',
    '/request/orders?member_id=70&page=1', '/releases?page=1', '/release/items?release_ids=18&page=1',
    '/release/item_stocks?release_ids=20&page=1', '/release/shipping_work?order_date=20260506&page=1',
    '/release/shipping_codes?member_id=70&request_shipping_dt=20260506&page=1',
    '/release_return/searchs?member_id=70&start_request_dt=20260502&end_request_dt=20260530&page=1', '/locations?page=1',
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
    if (path.startsWith('/v3/sbf/')) {
      if (path.startsWith('/v3/sbf/release/item_stocks?')) return Response.json({ code: '4100', message: `모의 요청 오류 ${token}` })
      if (path.startsWith('/v3/sbf/locations?')) return Response.json({ code: '4300', message: '모의 권한 오류' }, { status: 403 })
      return Response.json({ code: '9999', message: 'ok', response: { total_count: 1, data_list: [
        { receiver_name: '가상 수취인', tel1: '010-0000-0000', shipping_address1: '가상 주소', shipping_code: 'MOCK-WAYBILL', order_code: 'MOCK-ORDER' },
      ] } })
    }
    return Response.json({
      data: { ...product, html: '<b>예제</b>', imageUrl: 'https://example.invalid/item.jpg' },
      account: { svc_acnt_id: 'other-account', message: `Account mock-service and token ${token}` },
      client_secret: 'another-secret',
      extra: [null, 0, [], 'Bearer extra-token'],
    })
  }
  const result = await readSandboxExamples(credentials, fetcher, () => Date.UTC(2026, 10, 30, 15, 10), async ms => { waits.push(ms) })
  assert.equal(calls[0].url, 'https://sandbox.sabangnet.co.kr/oauth2/token')
  assert.deepEqual(calls.slice(1).map(({ url }) => url), [
    ...paths.map(path => 'https://sandbox.sabangnet.co.kr/v3/sb' + path),
    ...warehousePaths.map(path => 'https://sandbox.sabangnet.co.kr/v3/sbf' + path),
  ])
  assert.deepEqual(calls.slice(1).map(({ options }) => options.method), [...Array(9).fill('GET'), 'POST', 'POST', 'POST', ...Array(18).fill('GET')])
  assert.deepEqual(waits, Array(30).fill(250))
  assert.equal(calls.slice(1).every(({ options }) => options.headers.Authorization === `Bearer ${token}` &&
    options.headers['X-Svc-Acnt-Id'] === 'mock-service'), true)
  assert.ok(calls.slice(1).filter(({ options }) => options.method === 'GET').every(({ options }) => options.body === undefined))
  assert.deepEqual(calls.slice(1).filter(({ options }) => options.method === 'POST').map(({ options }) => JSON.parse(options.body)), [
    { page: 1, perPage: 100, startDate: '20261130', endDate: '20261130', dateSearchCondition: 1,
      updateOrderStsYn: 'N', responseItems: sandboxOrderResponseItems },
    { page: 1, perPage: 100, startDate: '20261130000000', endDate: '20261130235959' },
    { page: 1, perPage: 100, startDate: '20261130', endDate: '20261130', responseItems: sandboxClaimResponseItems },
  ])
  assert.equal(new Set(sandboxOrderResponseItems).size, 119)
  assert.equal(new Set(sandboxClaimResponseItems).size, 45)
  assert.equal(result.results.length, 30)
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
  const byId = new Map(result.results.map(item => [item.id, item]))
  assert.equal(byId.get('warehouse-shipping-products').responseCode, '9999')
  assert.equal(byId.get('warehouse-shipping-products').error, undefined)
  assert.deepEqual(byId.get('warehouse-shipping-products').data.response.data_list[0], {
    receiver_name: '가상 수취인', tel1: '010-0000-0000', shipping_address1: '가상 주소', shipping_code: 'MOCK-WAYBILL', order_code: 'MOCK-ORDER',
  })
  assert.deepEqual(byId.get('warehouse-release-item-stock'), { id: 'warehouse-release-item-stock', status: 200,
    responseCode: '4100', error: 'lookup', reason: '모의 요청 오류 [가림]', data: { code: '4100', message: '모의 요청 오류 [가림]' } })
  assert.equal(byId.get('warehouse-locations').status, 403)
  assert.equal(byId.get('warehouse-locations').reason, '모의 권한 오류')
  assert.equal(byId.get('warehouse-shipping-work').error, undefined)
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
  assert.deepEqual(result.results.find(item => item.id === 'claims'), {
    id: 'claims', status: 429, responseCode: 'GW_RATE_001', error: 'lookup', data: { code: 'GW_RATE_001' },
  })
})

test('middleware checks loopback socket, Host, Origin and bodyless browser POST before loading credentials', async () => {
  const upstream = mockUpstream([
    Response.json({ access_token: token }),
    Response.json({ data: product, token, secret }),
    Response.json({ access_token: token }),
    Response.json({ results: [liveProduct] }),
    Response.json({ results: [] }),
  ])
  let credentialsRead = 0
  let liveCredentialsRead = 0
  const handler = sandboxProductMiddleware(() => {
    credentialsRead++
    return credentials
  }, 'http', upstream.fetcher, () => {
    liveCredentialsRead++
    return liveCredentials
  })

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
  const liveUrl = liveProductPath + '?productCode=' + liveProduct.productCode
  const readsUrl = liveReadsPath + '?operation=orders'
  assert.equal((await request({ url: readsUrl + '&url=https://example.invalid' })).status, 400)
  assert.equal((await request({ url: readsUrl, method: 'GET' })).status, 405)
  assert.equal((await request({ url: readsUrl, headers: { ...headers, 'transfer-encoding': 'chunked' } })).status, 405)
  assert.equal((await request({ url: readsUrl, headers: { ...headers, 'sec-fetch-site': 'cross-site' } })).status, 403)
  for (const url of [liveProductPath, liveUrl + '&productCode=1', liveUrl + '&x=1', liveProductPath + '?productCode=1%2C2']) {
    assert.equal((await request({ url })).status, 400)
  }
  assert.equal((await request({ url: liveUrl, method: 'GET' })).status, 405)
  assert.equal((await request({ url: liveUrl, headers: { ...headers, 'content-length': '2' } })).status, 405)
  assert.equal((await request({ url: liveUrl, headers: { ...headers, origin: 'https://other.example' } })).status, 403)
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
  assert.equal(liveCredentialsRead, 0)
  assert.equal(upstream.requests.length, 0)
  const activeRequest = request()
  const overlap = await request({ url: readsUrl })
  assert.equal(overlap.status, 409)
  assert.deepEqual(JSON.parse(overlap.body), { error: 'busy' })
  const result = await activeRequest
  assert.equal(result.status, 200)
  assert.equal(result.responseHeaders['Cache-Control'], 'no-store')
  assert.deepEqual(JSON.parse(result.body), { product })
  assert.equal(credentialsRead, 1)
  assert.equal(upstream.requests.length, 2)
  const live = await request({ url: liveUrl })
  assert.equal(live.status, 200)
  assert.equal(live.responseHeaders['Cache-Control'], 'no-store')
  const liveResult = JSON.parse(live.body)
  assert.deepEqual(liveResult.product, liveProduct)
  assert.equal(liveResult.orderChannels.status, 'complete')
  assert.equal(liveCredentialsRead, 1)
  assert.equal(credentialsRead, 1)
  assert.equal(upstream.requests.length, 5)
  const skipped = await request({ url: liveReadsPath + '?operation=sku' })
  assert.equal(skipped.status, 200)
  assert.equal(skipped.responseHeaders['Cache-Control'], 'no-store')
  assert.deepEqual(JSON.parse(skipped.body).results[0].missing, ['skuCode'])
  assert.equal(liveCredentialsRead, 1)
  assert.equal(upstream.requests.length, 5)
})

const editableProduct = {
  productCode: editableLiveProductCode, status: true, productName: 'Mock product',
  customProductCode: 'mock-edit+key&x=1', prtProductName: 'old', productDetailDescription: '<p>old</p>',
  optionInfo: {
    optionEditCode: 'MODIFIABLE',
    options: [
      { optionDetailName: 'Blue/Small', abbreviationName: null, stockQuantity: 99 },
      { optionDetailName: 'Black/Large', abbreviationName: 'BL' },
    ],
  },
}
const mockProductLookup = (row = editableProduct) => Response.json({ code: 200, data: { results: [row] } })
const mockProductUpdate = (overrides = {}) => Response.json({
  code: 200,
  data: { results: [{ productCode: editableLiveProductCode, status: true, mode: 'U', ...overrides }] },
})
const mockEdit = { productCode: editableLiveProductCode, printProductName: { previous: 'old', next: 'new' } }

test('product edit reads one exact target and writes only the three approved fields with matched RESET options', async () => {
  const detailHtml = '<p>  saved </p>\n'
  const fresh = {
    ...editableProduct, prtProductName: '  new  ', productDetailDescription: detailHtml, token,
    optionInfo: { ...editableProduct.optionInfo, options: [
      editableProduct.optionInfo.options[1],
      { ...editableProduct.optionInfo.options[0], abbreviationName: 'BS' },
    ] },
  }
  const upstream = mockUpstream([
    Response.json({ access_token: token }), mockProductLookup(), mockProductLookup(),
    mockProductUpdate(), mockProductLookup(fresh),
  ])
  const result = await editLiveProduct({
    ...mockEdit, printProductName: { previous: 'old', next: '  new  ' },
    detailHtml: { previous: editableProduct.productDetailDescription, next: detailHtml },
    optionAliases: [{ optionDetailName: 'Blue/Small', previous: null, next: 'BS' }],
  }, () => liveCredentials, upstream.fetcher, () => timestamp)
  const requests = upstream.requests.map(({ input, init }) => ({ url: new URL(input), ...init }))
  assert.deepEqual(requests.map(({ url, method }) => [url.origin, url.pathname, method]), [
    ['https://api.sabangnet.co.kr', '/oauth2/token', 'POST'],
    ['https://api.sabangnet.co.kr', '/v3/sb/product', 'GET'],
    ['https://api.sabangnet.co.kr', '/v3/sb/product', 'GET'],
    ['https://api.sabangnet.co.kr', '/v3/sb/product/upsert', 'POST'],
    ['https://api.sabangnet.co.kr', '/v3/sb/product', 'GET'],
  ])
  assert.deepEqual([...requests[1].url.searchParams], [['productCode', editableLiveProductCode]])
  assert.deepEqual([...requests[2].url.searchParams], [['customProductCode', editableProduct.customProductCode]])
  assert.deepEqual([...requests[4].url.searchParams], [['productCode', editableLiveProductCode]])
  assert.deepEqual(JSON.parse(requests[3].body), { products: [{
    customProductCode: editableProduct.customProductCode, prtProductName: '  new  ', productDetailDescription: detailHtml,
    optionInfo: { optionEditCode: 'RESET', options: [{ optionDetailName: 'Blue/Small', abbreviationName: 'BS' }] },
  }] })
  assert.equal(requests[3].redirect, 'error')
  assert.equal(result.status, 'verified')
  assert.deepEqual(result.checks.map(({ applied, requested, actual }) => [applied, requested, actual]),
    [[true, '  new  ', '  new  '], [true, detailHtml, detailHtml], [true, 'BS', 'BS']])
  assert.ok(!JSON.stringify(result).includes(token))
})

test('product edit rejects off-target input, stale values, nonunique options and an ambiguous upsert key', async () => {
  for (const edit of [
    { ...mockEdit, productCode: '99999' },
    { ...mockEdit, customProductCode: 'injected' },
    { ...mockEdit, detailHtml: { previous: null, next: '  ' } },
    { ...mockEdit, printProductName: { next: 'new' } },
    { ...mockEdit, optionAliases: [
      { optionDetailName: 'Blue/Small', previous: null, next: 'B' },
      { optionDetailName: 'Blue/Small', previous: null, next: 'S' },
    ] },
  ]) {
    assert.equal((await editLiveProduct(edit, () => assert.fail('Credentials loaded for invalid input'))).error, 'invalid_input')
  }
  const optionEdit = { productCode: editableLiveProductCode, optionAliases: [
    { optionDetailName: 'Blue/Small', previous: null, next: 'BS' },
  ] }
  const duplicate = editableProduct.optionInfo.options[0]
  for (const [edit, first, keyed, count] of [
    [mockEdit, mockProductLookup(), mockProductLookup({ ...editableProduct, prtProductName: 'changed concurrently' }), 3],
    [optionEdit, mockProductLookup(), mockProductLookup({
      ...editableProduct, optionInfo: { options: [duplicate, duplicate] },
    }), 3],
    [optionEdit, mockProductLookup(), mockProductLookup({
      ...editableProduct, optionInfo: { options: [{ optionDetailName: 'Blue/Small ' }] },
    }), 3],
    [mockEdit, mockProductLookup(), mockProductLookup({ ...editableProduct, productCode: '9999' }), 3],
    [mockEdit, mockProductLookup(), Response.json({ results: [editableProduct, editableProduct] }), 3],
    [mockEdit, mockProductLookup({ ...editableProduct, customProductCode: '' }), undefined, 2],
  ]) {
    const upstream = mockUpstream([Response.json({ access_token: token }), first, keyed])
    assert.equal((await editLiveProduct(edit, () => liveCredentials, upstream.fetcher)).error, 'conflict')
    assert.equal(upstream.requests.length, count)
    assert.ok(upstream.requests.every(({ input }) => !input.endsWith('/upsert')))
  }
})

test('product edit reconciles repeated submissions without upsert and omits already-applied fields in mixed submissions', async () => {
  const current = { ...editableProduct, prtProductName: 'new' }
  for (const [edit, expectedChecks] of [
    [mockEdit, [{ field: 'printProductName', requested: 'new', actual: 'new', applied: true }]],
    [{ ...mockEdit, printProductName: { previous: 'new', next: 'new' } }, []],
  ]) {
    const upstream = mockUpstream([Response.json({ access_token: token }), mockProductLookup(current), mockProductLookup(current)])
    const result = await editLiveProduct(edit, () => liveCredentials, upstream.fetcher)
    assert.equal(result.status, 'verified')
    assert.deepEqual(result.checks, expectedChecks)
    assert.equal(upstream.requests.length, 3)
  }
  const upstream = mockUpstream([
    Response.json({ access_token: token }), mockProductLookup(current), mockProductLookup(current),
    mockProductUpdate(), mockProductLookup({ ...current, productDetailDescription: '<i>new</i>' }),
  ])
  const result = await editLiveProduct({
    ...mockEdit, detailHtml: { previous: current.productDetailDescription, next: '<i>new</i>' },
  }, () => liveCredentials, upstream.fetcher)
  assert.deepEqual(JSON.parse(upstream.requests[3].init.body), {
    products: [{ customProductCode: current.customProductCode, productDetailDescription: '<i>new</i>' }],
  })
  assert.equal(result.status, 'verified')
  assert.equal(result.checks.length, 2)
  assert.ok(result.checks.every(check => check.applied))
})

test('product edit reports partial, empty-format, inserted and mismatched results from readback without a second write', async () => {
  const current = { ...editableProduct, prtProductName: 'new' }
  for (const [response, saved, expected] of [
    [mockProductUpdate(), mockProductLookup(current), 'verified'],
    [mockProductUpdate(), mockProductLookup(), 'unverified'],
    [mockProductUpdate({ mode: 'I' }), mockProductLookup(current), 'unverified'],
    [mockProductUpdate({ productCode: '9999' }), mockProductLookup(current), 'unverified'],
    [mockProductUpdate(), new Response(null, { status: 503 }), 'unverified'],
    [Response.json({ results: [{ status: false }] }), mockProductLookup(), 'vendor_rejected'],
    [new Response('timeout', { status: 429 }), mockProductLookup(current), 'verified'],
  ]) {
    const upstream = mockUpstream([
      Response.json({ access_token: token }), mockProductLookup(), mockProductLookup(), response, saved,
    ])
    const result = await editLiveProduct(mockEdit, () => liveCredentials, upstream.fetcher)
    assert.equal(result.status ?? result.error, expected)
    assert.equal(upstream.requests.length, 5)
    assert.equal(upstream.requests.filter(({ input }) => input.endsWith('/upsert')).length, 1)
  }
  const upstream = mockUpstream([
    Response.json({ access_token: token }), mockProductLookup(), mockProductLookup(), mockProductUpdate(),
    mockProductLookup({ ...current, prtProductName: null }),
  ])
  const result = await editLiveProduct({
    ...mockEdit, printProductName: { previous: 'old', next: '' },
  }, () => liveCredentials, upstream.fetcher)
  assert.deepEqual(result.checks, [{ field: 'printProductName', requested: '', actual: null, applied: false }])
  assert.equal(result.status, 'unverified')
})

test('product edit reconciles a thrown write, and detects an extra option despite an applied alias', async () => {
  const calls = []
  const result = await editLiveProduct(mockEdit, () => liveCredentials, async (input, init) => {
    calls.push([input, init.method])
    if (input.endsWith('/token')) return Response.json({ access_token: token })
    if (input.endsWith('/upsert')) throw new DOMException('Time elapsed', 'TimeoutError')
    return mockProductLookup(calls.length === 5 ? { ...editableProduct, prtProductName: 'new' } : editableProduct)
  })
  assert.equal(result.status, 'verified')
  assert.match(result.reason, /다시 조회/)
  assert.equal(calls.length, 5)
  assert.equal(calls.filter(([url]) => url.endsWith('/upsert')).length, 1)

  const fresh = { ...editableProduct, optionInfo: { options: [
    { optionDetailName: 'Blue/Small', abbreviationName: 'BS' },
    editableProduct.optionInfo.options[1],
    { optionDetailName: 'Added/Unexpected' },
  ] } }
  const upstream = mockUpstream([
    Response.json({ access_token: token }), mockProductLookup(), mockProductLookup(),
    mockProductUpdate(), mockProductLookup(fresh),
  ])
  const optionResult = await editLiveProduct({
    ...mockEdit,
    optionAliases: [{ optionDetailName: 'Blue/Small', previous: null, next: 'BS' }],
  }, () => liveCredentials, upstream.fetcher)
  assert.equal(optionResult.status, 'unverified')
  assert.deepEqual(optionResult.checks.map(check => check.applied), [false, true])
  assert.match(optionResult.reason, /옵션 목록/)
})

test('product edit reports write authentication and permission separately from successful lookups', async () => {
  for (const [status, error] of [[401, 'authentication'], [403, 'permission']]) {
    const upstream = mockUpstream([
      Response.json({ access_token: token }), mockProductLookup(), mockProductLookup(),
      new Response('mock rejected write', { status }),
    ])
    const result = await editLiveProduct(mockEdit, () => liveCredentials, upstream.fetcher)
    assert.equal(result.error, error)
    assert.equal(result.product.prtProductName, 'old')
    assert.equal(upstream.requests.length, 4)
    assert.ok(upstream.requests[3].input.endsWith('/upsert'))
  }
})

test('product edit middleware accepts bounded same-origin JSON and locks overlapping local requests', async () => {
  let credentialsRead = 0
  const upstream = mockUpstream([
    Response.json({ access_token: token }), mockProductLookup(), mockProductLookup(),
    mockProductUpdate(), mockProductLookup({ ...editableProduct, prtProductName: 'new' }),
  ])
  const handler = sandboxProductMiddleware(() => assert.fail('Sandbox credentials loaded'), 'http', upstream.fetcher, () => {
    credentialsRead++
    return liveCredentials
  })
  const body = JSON.stringify(mockEdit)
  const headers = {
    host: 'localhost:5173', origin: 'http://localhost:5173', 'sec-fetch-site': 'same-origin',
    'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body)),
  }
  function start(overrides = {}) {
    const req = Object.assign(new PassThrough(), {
      url: liveProductEditPath, method: 'POST', socket: { remoteAddress: '127.0.0.1' }, headers,
      ...overrides,
    })
    const output = {}
    const done = handler(req, {
      writeHead(status, responseHeaders) { Object.assign(output, { status, responseHeaders }) },
      end(body) { output.result = JSON.parse(body) },
    }, () => assert.fail('Middleware delegated the edit')).then(() => output)
    return { req, done }
  }
  for (const [overrides, status] of [
    [{ url: liveProductEditPath + '?productCode=123' }, 405],
    [{ method: 'GET' }, 405],
    [{ socket: { remoteAddress: '192.168.0.2' } }, 403],
    [{ headers: { ...headers, 'sec-fetch-site': 'same-site' } }, 403],
    [{ headers: { ...headers, origin: 'http://localhost:5174' } }, 403],
    [{ headers: { ...headers, 'transfer-encoding': 'chunked' } }, 405],
    [{ headers: { ...headers, 'content-type': 'text/plain' } }, 415],
    [{ headers: { ...headers, 'content-encoding': 'gzip' } }, 415],
    [{ headers: { ...headers, 'content-length': String(maxLiveProductEditBytes + 1) } }, 413],
  ]) {
    const { done } = start(overrides)
    assert.equal((await done).status, status)
  }
  for (const raw of ['not-json', '[]', JSON.stringify({ ...mockEdit, productCode: 'other' })]) {
    const { req, done } = start({ headers: { ...headers, 'content-length': String(Buffer.byteLength(raw)) } })
    req.end(raw)
    assert.equal((await done).status, 400)
  }
  const shortBody = start()
  shortBody.req.end('{}')
  assert.equal((await shortBody.done).status, 400)
  assert.equal(credentialsRead, 0)
  const active = start()
  const overlap = await start({ url: liveReadsPath + '?operation=orders', headers: {
    host: headers.host, origin: headers.origin, 'sec-fetch-site': 'same-origin',
  } }).done
  assert.equal(overlap.status, 409)
  assert.equal(overlap.result.error, 'busy')
  assert.equal((await start().done).status, 409)
  active.req.end(body)
  const result = await active.done
  assert.equal(result.status, 200)
  assert.equal(result.responseHeaders['Cache-Control'], 'no-store')
  assert.equal(result.result.status, 'verified')
  assert.equal(credentialsRead, 1)
})

const mockOrderMatrixDate = () => Date.parse('2026-11-30T15:05:00Z')
const skipMatrixWait = async () => {}
const emptyOrderMatrixPage = () => Response.json({
  code: 404,
  data: { page: 1, totalPage: 0, curItemCnt: 0, totalItemCnt: 0, hasNext: false, results: [] },
}, { status: 404 })
const mockOrderMatrixRow = { SB_PRD_CD: '000101', SHOP_NM: ' 예제몰 ', SHOP_PRD_CD: '000095' }

test('order matrix covers the Seoul six-month range and reads beyond the fifth page using one token and only three fields', async () => {
  const repeated = Array.from({ length: 1_000 }, () => mockOrderMatrixRow)
  const last = [
    mockOrderMatrixRow,
    { ...mockOrderMatrixRow, SB_PRD_CD: 101, SHOP_PRD_CD: 95 },
    { ...mockOrderMatrixRow, SHOP_NM: '다른 몰', leaked: token },
    { ...mockOrderMatrixRow, SB_PRD_CD: null },
  ]
  const pages = Array.from({ length: 6 }, (_, index) => {
    const results = index === 5 ? last : repeated
    return Response.json({ code: 200, data: {
      page: index + 1, perPage: 1_000, totalPage: 6, totalItemCnt: 5_004, curItemCnt: results.length, hasNext: index < 5, results,
    } })
  })
  const upstream = mockUpstream([Response.json({ access_token: token }), ...pages, ...Array.from({ length: 6 }, emptyOrderMatrixPage)])
  const waits = []
  const result = await readLiveOrderMatrix(liveCredentials, upstream.fetcher, mockOrderMatrixDate, undefined,
    async ms => { waits.push(ms) })
  assert.deepEqual(result, {
    status: 'complete', startDate: '20260601', endDate: '20261201',
    rows: [
      { productCode: '000101', shopName: '예제몰', mallProductCode: '000095' },
      { productCode: '101', shopName: '예제몰', mallProductCode: '95' },
      { productCode: '000101', shopName: '다른 몰', mallProductCode: '000095' },
    ],
  })
  const orderRequests = upstream.requests.slice(1)
  assert.equal(upstream.requests[0].input, 'https://api.sabangnet.co.kr/oauth2/token')
  assert.ok(orderRequests.every(({ input, init }) => input === 'https://api.sabangnet.co.kr/v3/sb/order'
    && init.method === 'POST' && init.redirect === 'error' && init.cache === 'no-store'))
  const bodies = orderRequests.map(({ init }) => JSON.parse(init.body))
  const expectedWindows = [
    ['20260601', '20260630'], ['20260701', '20260730'], ['20260731', '20260829'], ['20260830', '20260928'],
    ['20260929', '20261028'], ['20261029', '20261127'], ['20261128', '20261201'],
  ]
  assert.deepEqual(bodies.map(({ startDate, endDate, page }) => [startDate, endDate, page]), [
    ...Array.from({ length: 6 }, (_, index) => [...expectedWindows[0], index + 1]),
    ...expectedWindows.slice(1).map(window => [...window, 1]),
  ])
  for (const { startDate, endDate, page, ...body } of bodies) {
    assert.deepEqual(body, { dateSearchCondition: 2, perPage: 1_000, updateOrderStsYn: 'N',
      responseItems: ['SB_PRD_CD', 'SHOP_NM', 'SHOP_PRD_CD'] })
  }
  assert.deepEqual(waits, Array(12).fill(250))
})

test('order matrix clamps the six-month boundary to the last day of a short month', async () => {
  for (const [year, startDate] of [[2024, '20240229'], [2025, '20250228']]) {
    const upstream = mockUpstream([Response.json({ access_token: token }), ...Array.from({ length: 7 }, emptyOrderMatrixPage)])
    const result = await readLiveOrderMatrix(liveCredentials, upstream.fetcher,
      () => Date.parse(year + '-08-30T15:00:00Z'), undefined, skipMatrixWait)
    assert.equal(result.status, 'complete')
    assert.equal(result.startDate, startDate)
    assert.equal(result.endDate, year + '0831')
    assert.equal(JSON.parse(upstream.requests[1].init.body).startDate, startDate)
  }
})

test('order matrix retains verified pages when an expected page is empty, repeated or fails', async () => {
  const verified = Response.json({ data: { page: 1, totalPage: 2, hasNext: true, results: [mockOrderMatrixRow] } })
  for (const bad of [
    Response.json({ data: { page: 1, totalPage: 2, hasNext: true, results: [mockOrderMatrixRow] } }),
    Response.json({ data: { page: 2, totalPage: 2, hasNext: false, results: [] } }),
    Response.json({ data: { page: 2, totalPage: 3, hasNext: true, results: [mockOrderMatrixRow] } }),
    Response.json({ message: 'Unknown resource' }, { status: 404 }),
    emptyOrderMatrixPage(),
    Response.json({ code: 500 }, { status: 500 }),
    new TypeError('mock connection reset'),
  ]) {
    const upstream = mockUpstream([Response.json({ access_token: token }), verified.clone(), bad, ...Array.from({ length: 6 }, emptyOrderMatrixPage)])
    const result = await readLiveOrderMatrix(liveCredentials, async (...args) => {
      const value = await upstream.fetcher(...args)
      if (value instanceof Error) throw value
      return value
    }, mockOrderMatrixDate, undefined, skipMatrixWait)
    assert.equal(result.status, 'partial')
    assert.deepEqual(result.rows, [{ productCode: '000101', shopName: '예제몰', mallProductCode: '000095' }])
    assert.equal(upstream.requests.length, 9)
  }
  const unverified = { results: [mockOrderMatrixRow], hasNext: true, totalPage: 2 }
  const upstream = mockUpstream([
    Response.json({ access_token: token }), Response.json(unverified), Response.json({ ...unverified, hasNext: false }),
    ...Array.from({ length: 6 }, emptyOrderMatrixPage),
  ])
  assert.equal((await readLiveOrderMatrix(liveCredentials, upstream.fetcher, mockOrderMatrixDate, undefined, skipMatrixWait)).status, 'partial')
})

test('order matrix retries only one short rate limit and stops on access denial or a further rate limit', async () => {
  const denied = mockUpstream([Response.json({ access_token: token }), new Response(null, { status: 403 })])
  assert.deepEqual(await readLiveOrderMatrix(liveCredentials, denied.fetcher, mockOrderMatrixDate, undefined, skipMatrixWait), { error: 'permission' })
  assert.equal(denied.requests.length, 2)
  const retry = mockUpstream([
    Response.json({ access_token: token }), new Response(null, { status: 429, headers: { 'Retry-After': '1' } }),
    emptyOrderMatrixPage(), new Response(null, { status: 429 }),
  ])
  const waits = []
  const result = await readLiveOrderMatrix(liveCredentials, retry.fetcher, mockOrderMatrixDate, undefined,
    async ms => { waits.push(ms) })
  assert.equal(result.status, 'partial')
  assert.equal(retry.requests[1].init.body, retry.requests[2].init.body)
  assert.equal(retry.requests.length, 4)
  assert.deepEqual(waits, [250, 1_000, 250])
})

test('order matrix middleware rejects body and query parameters and aborts upstream work on client disconnect', async () => {
  const upstream = new EventEmitter()
  let orders = 0
  let tokens = 0
  const handler = sandboxProductMiddleware(
    () => assert.fail('Sandbox credentials loaded'), 'https',
    async (url, init) => {
      if (url.endsWith('/token')) {
        tokens++
        return Response.json({ access_token: token })
      }
      orders++
      return new Promise((_, reject) => {
        init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true })
        upstream.emit('order', init.signal)
      })
    },
    () => liveCredentials,
  )
  const headers = { host: 'localhost:5173', origin: 'https://localhost:5173', 'sec-fetch-site': 'same-origin' }
  function start(overrides = {}) {
    const req = { url: liveOrderMatrixPath, method: 'POST', headers, socket: { remoteAddress: '127.0.0.1' }, ...overrides }
    const res = Object.assign(new EventEmitter(), {
      writeHead(status) { this.status = status },
      end(body) { this.result = JSON.parse(body) },
    })
    const done = handler(req, res, () => assert.fail('Matrix request delegated'))
    return { res, done }
  }
  for (const [overrides, status] of [
    [{ url: liveOrderMatrixPath + '?startDate=20260601' }, 405],
    [{ method: 'GET' }, 405],
    [{ headers: { ...headers, 'content-length': '2' } }, 405],
    [{ headers: { ...headers, 'transfer-encoding': 'chunked' } }, 405],
    [{ headers: { ...headers, 'sec-fetch-site': 'cross-site' } }, 403],
    [{ socket: { remoteAddress: '192.168.1.5' } }, 403],
  ]) {
    const { res, done } = start(overrides)
    await done
    assert.equal(res.status, status)
  }
  assert.equal(tokens, 0)
  const orderStarted = once(upstream, 'order')
  const active = start()
  const overlap = start()
  await overlap.done
  assert.equal(overlap.res.status, 409)
  const [signal] = await orderStarted
  active.res.destroyed = true
  active.res.emit('close')
  await active.done
  assert.ok(signal.aborted)
  assert.equal(active.res.status, undefined)
  assert.equal(tokens, 1)
  assert.equal(orders, 1)
  assert.equal(active.res.listenerCount('close'), 0)
})

test('order links read exact shop codes, retain differing SKU links, and group only identical order rows', async () => {
  const match = { SHOP_NM: '예제 몰', SHOP_LOGIN_ID: '예제 판매계정', SHOP_PRD_CD: '0007',
    CT_SKU_NM: '크림 / M', SB_PRD_CD: '001234', SB_SKU_CD: '0002', CM_SKU_NM: '크림 / L' }
  const upstream = mockUpstream([Response.json({ access_token: token }), Response.json({
    data: { page: 1, totalPage: 1, hasNext: false, results: [
      { ...match, RECEIVER_NM: 'do not forward' }, match, { ...match, SB_SKU_CD: '0003' },
      { ...match, SB_SKU_CD: null }, { ...match, SHOP_PRD_CD: '007' },
    ] },
  })])
  const handler = sandboxProductMiddleware(() => assert.fail('Sandbox credentials loaded'), 'https',
    upstream.fetcher, () => liveCredentials)
  const url = liveOrderLinksPath + '?mallProductCode=0007&startDate=2026-01-01&endDate=2026-01-07'
  async function request(path, method = 'POST') {
    const req = { url: path, method, socket: { remoteAddress: '127.0.0.1' },
      headers: { host: 'localhost:5173', origin: 'https://localhost:5173', 'sec-fetch-site': 'same-origin' } }
    const res = Object.assign(new EventEmitter(), {
      writeHead(status) { this.status = status },
      end(body) { this.body = body },
    })
    await handler(req, res, () => assert.fail('Links request delegated'))
    return res
  }
  assert.equal((await request(url + '&mallProductCode=0008')).status, 400)
  assert.equal((await request(url, 'GET')).status, 405)
  assert.equal(upstream.requests.length, 0)
  const res = await request(url)
  assert.equal(res.status, 200)
  const result = JSON.parse(res.body)
  assert.equal(result.status, 'complete')
  assert.deepEqual(result.rows.map(row => [row.productCode, row.unitCode, row.count]), [
    ['001234', '0002', 2], ['001234', '0003', 1], ['001234', '', 1],
  ])
  assert.equal(result.rows[0].collectedOption, '크림 / M')
  assert.equal(result.rows[0].confirmedOption, '크림 / L')
  assert.ok(!res.body.includes('do not forward'))
  const order = upstream.requests[1]
  assert.equal(new URL(order.input).pathname, '/v3/sb/order')
  assert.deepEqual(JSON.parse(order.init.body), {
    startDate: '20260101', endDate: '20260107', dateSearchCondition: 2, perPage: 1_000,
    shopPrdCdList: ['0007'], updateOrderStsYn: 'N', page: 1,
    responseItems: ['SHOP_NM', 'SHOP_LOGIN_ID', 'SHOP_PRD_CD', 'CT_SKU_NM', 'SB_PRD_CD', 'SB_SKU_CD', 'CM_SKU_NM'],
  })
})

test('order-link dates reject invalid dates, future days and longer ranges', () => {
  const now = Date.parse('2026-12-01T15:00:00Z')
  const query = (startDate, endDate) => new URLSearchParams({ mallProductCode: ' 0007 ', startDate, endDate })
  assert.equal(parseOrderLinksQuery(query('2026-11-03', '2026-12-02'), now)?.mallProductCode, '0007')
  for (const invalid of [
    query('2026-11-02', '2026-12-02'), query('2026-11-03', '2026-12-03'),
    query('2026-11-31', '2026-12-02'), query('2026-12-02', '2026-11-30'),
  ]) assert.equal(parseOrderLinksQuery(invalid, now), undefined)
})

test('order links distinguish a verified empty response from missing keys and later page failures', async () => {
  const query = { mallProductCode: '0007', startDate: '2026-01-01', endDate: '2026-01-07' }
  const redact = value => value
  const empty = await collectLiveOrderLinks(query, async () => emptyOrderMatrixPage(), redact)
  assert.deepEqual(empty, { status: 'complete', rows: [] })
  const missing = await collectLiveOrderLinks(query, async () => Response.json({ results: [{ SB_PRD_CD: '001234' }] }), redact)
  assert.deepEqual(missing, { status: 'partial', rows: [] })
  const partial = await collectLiveOrderLinks(query, async body => JSON.parse(body).page === 1
    ? Response.json({ data: { page: 1, hasNext: true, totalPage: 2, results: [{ SHOP_PRD_CD: '0007', SB_PRD_CD: '001234' }] } })
    : new Response(null, { status: 403 }), redact)
  assert.equal(partial.status, 'partial')
  assert.equal(partial.rows[0].productCode, '001234')
})

const channelPatch = {
  productCode: '000777', customProductCode: 'mock&item+1', shopCode: 'shop0077',
  detailHtml: '  <p>예제 설명 &amp; 테스트</p>\n',
}
const channelProduct = {
  productCode: channelPatch.productCode, customProductCode: channelPatch.customProductCode, status: true, productName: '예제',
}
const vendorMall = { shopCode: channelPatch.shopCode, shopName: '예제 몰' }

function channelMallsFixture() {
  return [
    Response.json({ code: 400, data: { totalCount: 0, malls: null } }, { status: 400 }),
    Response.json({ code: 200, data: { totalCount: 1, malls: [{ ...vendorMall, accessToken: token }] } }),
    Response.json({ totalCount: 1, malls: [{ ...vendorMall, shopCode: 'shop0088', shopName: '해외 몰' }] }),
  ]
}

function channelSaveFixture(final) {
  return [
    Response.json({ access_token: token }),
    Response.json({ code: 200, data: { results: [channelProduct] } }),
    Response.json({ code: 200, data: { results: [channelProduct] } }),
    ...channelMallsFixture(),
    final,
  ]
}

function channelAckFixture(mode, row = {}, counts = {}) {
  return {
    totalCount: 1, successCount: 1, failCount: 0, ...counts,
    results: [{ shopCode: channelPatch.shopCode, customProductCode: channelPatch.customProductCode, status: true, mode, ...row }],
  }
}

test('channel malls use only the three account mall GETs, including the documented empty 400', async () => {
  const upstream = mockUpstream([Response.json({ access_token: token }), ...channelMallsFixture()])
  const list = await readLiveChannelMalls(liveCredentials, upstream.fetcher, () => timestamp)
  assert.deepEqual(list, { partial: false, malls: [vendorMall, { shopCode: 'shop0088', shopName: '해외 몰' }] })
  assert.deepEqual(upstream.requests.slice(1).map(({ input, init }) => [input, init.method, init.body]), [
    ['https://api.sabangnet.co.kr/v3/sb/mall/CHOP', 'GET', undefined],
    ['https://api.sabangnet.co.kr/v3/sb/mall/SHOP', 'GET', undefined],
    ['https://api.sabangnet.co.kr/v3/sb/mall/GLOBAL', 'GET', undefined],
  ])
})

test('channel malls preserve verified groups, reject code/name conflicts and report total failure', async () => {
  const [empty, shop] = channelMallsFixture()
  const malformed = Response.json({ code: 400, data: { totalCount: 0 } }, { status: 400 })
  const limited = mockUpstream([Response.json({ access_token: token }), malformed, shop, new Response(null, { status: 403 })])
  assert.deepEqual(await readLiveChannelMalls(liveCredentials, limited.fetcher), { malls: [vendorMall], partial: true })
  const conflicts = mockUpstream([
    Response.json({ access_token: token }), empty, channelMallsFixture()[1],
    Response.json({ totalCount: 1, malls: [{ ...vendorMall, shopName: '다른 몰' }] }),
  ])
  assert.deepEqual(await readLiveChannelMalls(liveCredentials, conflicts.fetcher), { malls: [], partial: true })
  const denied = mockUpstream([Response.json({ access_token: token }), ...Array.from({ length: 3 }, () => new Response(null, { status: 403 }))])
  assert.deepEqual(await readLiveChannelMalls(liveCredentials, denied.fetcher), { error: 'permission' })
})

test('channel description checks both product keys and writes exactly the shopping mall description once', async () => {
  for (const mode of ['I', 'U']) {
    const ack = channelAckFixture(mode)
    const response = Response.json(mode === 'I' ? { code: 200, data: ack } : ack)
    const upstream = mockUpstream(channelSaveFixture(response))
    const saved = await saveLiveChannelDescription(channelPatch, () => liveCredentials, upstream.fetcher)
    assert.deepEqual(saved, {
      status: mode === 'I' ? 'registered' : 'updated', productCode: channelPatch.productCode,
      customProductCode: channelPatch.customProductCode, shopCode: channelPatch.shopCode,
    })
    const calls = upstream.requests.map(({ input, init }) => ({ url: new URL(input), ...init }))
    assert.deepEqual(calls.map(({ url, method }) => [url.origin, url.pathname, method]), [
      ['https://api.sabangnet.co.kr', '/oauth2/token', 'POST'],
      ['https://api.sabangnet.co.kr', '/v3/sb/product', 'GET'],
      ['https://api.sabangnet.co.kr', '/v3/sb/product', 'GET'],
      ['https://api.sabangnet.co.kr', '/v3/sb/mall/CHOP', 'GET'],
      ['https://api.sabangnet.co.kr', '/v3/sb/mall/SHOP', 'GET'],
      ['https://api.sabangnet.co.kr', '/v3/sb/mall/GLOBAL', 'GET'],
      ['https://api.sabangnet.co.kr', '/v3/sb/channels-product', 'POST'],
    ])
    assert.deepEqual([...calls[1].url.searchParams], [['productCode', channelPatch.productCode]])
    assert.deepEqual([...calls[2].url.searchParams], [['customProductCode', channelPatch.customProductCode]])
    assert.deepEqual(JSON.parse(calls[6].body), {
      products: [{ shopCode: channelPatch.shopCode, customProductCode: channelPatch.customProductCode,
        productDetailDescription: channelPatch.detailHtml }],
    })
    assert.equal(calls[6].redirect, 'error')
  }
})

test('channel description blocks wrong product or mall inputs before any vendor write', async () => {
  for (const body of [
    { ...channelPatch, arbitraryField: 'x' }, { ...channelPatch, productCode: '777,888' },
    { ...channelPatch, productCode: 777 }, { ...channelPatch, shopCode: '/mall/SHOP' },
    { ...channelPatch, detailHtml: '  ' },
  ]) {
    assert.deepEqual(await saveLiveChannelDescription(body, () => assert.fail('Credentials loaded for invalid input')), { error: 'invalid_input' })
  }
  for (const [alter, expected, count] of [
    [responses => { responses[1] = Response.json({ results: [{ ...channelProduct, customProductCode: 'other' }] }) }, 'conflict', 2],
    [responses => { responses[2] = Response.json({ results: [{ ...channelProduct, productCode: '777' }] }) }, 'conflict', 3],
    [responses => { responses[2] = Response.json({ results: [channelProduct, channelProduct] }) }, 'conflict', 3],
    [responses => { responses[2] = Response.json({ code: 403, data: { results: [channelProduct] } }) }, 'permission', 3],
    [responses => { responses[4] = Response.json({ totalCount: 0, malls: [] }) }, 'not_found', 6],
    [responses => { responses[4] = new Response(null, { status: 503 }) }, 'lookup', 6],
  ]) {
    const responses = channelSaveFixture(undefined)
    alter(responses)
    const upstream = mockUpstream(responses)
    assert.equal((await saveLiveChannelDescription(channelPatch, () => liveCredentials, upstream.fetcher)).error, expected)
    assert.equal(upstream.requests.length, count)
    assert.ok(upstream.requests.every(({ input }) => !input.endsWith('/channels-product')))
  }
})

test('channel description distinguishes rejection and uncertain responses and never retransmits', async () => {
  const deniedAck = channelAckFixture('U', { status: false, errorMessage: token }, { successCount: 0, failCount: 1 })
  for (const [final, expected] of [
    [Response.json({ code: 400, data: deniedAck }, { status: 400 }), 'vendor_rejected'],
    [new Response(null, { status: 403 }), 'permission'],
    [new Response(null, { status: 401 }), 'authentication'],
    [Response.json({ data: { ...channelAckFixture('U'), results: [] } }), 'unverified'],
    [Response.json(channelAckFixture('U', { shopCode: 'shop9999' })), 'unverified'],
    [Response.json(channelAckFixture('U', { customProductCode: 'other' })), 'unverified'],
    [Response.json(channelAckFixture('OTHER')), 'unverified'],
    [Response.json(channelAckFixture('U', {}, { failCount: 1 })), 'unverified'],
    [Response.json(deniedAck, { status: 408 }), 'unverified'],
    [new Response(null, { status: 429 }), 'unverified'],
    [new Response('{', { status: 200 }), 'unverified'],
    [new DOMException('Mock timeout', 'TimeoutError'), 'unverified'],
  ]) {
    const upstream = mockUpstream(channelSaveFixture(final))
    const result = await saveLiveChannelDescription(channelPatch, () => liveCredentials, async (...args) => {
      const response = await upstream.fetcher(...args)
      if (response instanceof Error) throw response
      return response
    })
    assert.equal(result.error, expected)
    assert.equal(upstream.requests.filter(({ input }) => input.endsWith('/channels-product')).length, 1)
    assert.equal(upstream.requests.length, 7)
    assert.ok(!JSON.stringify(result).includes(token))
  }
})

test('channel routes enforce local POST, JSON limits and a shared busy lock while a save is active', async () => {
  const upstream = mockUpstream(channelSaveFixture(Response.json(channelAckFixture('U'))))
  let settingsReads = 0
  const handler = sandboxProductMiddleware(
    () => assert.fail('Sandbox settings read'), 'http', upstream.fetcher, () => {
      settingsReads++
      return liveCredentials
    },
  )
  const body = JSON.stringify(channelPatch)
  const headers = { host: 'localhost:5173', origin: 'http://localhost:5173', 'sec-fetch-site': 'same-origin' }
  const json = { ...headers, 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body)) }
  function start(overrides = {}) {
    const req = Object.assign(new PassThrough(), {
      url: liveChannelDescriptionPath, method: 'POST', socket: { remoteAddress: '127.0.0.1' }, headers: json,
      ...overrides,
    })
    const result = {}
    const done = handler(req, {
      writeHead(status, responseHeaders) { Object.assign(result, { status, responseHeaders }) },
      end(body) { result.body = JSON.parse(body) },
    }, () => assert.fail('Channel request delegated')).then(() => result)
    return { req, done }
  }
  for (const [overrides, status] of [
    [{ url: liveChannelDescriptionPath + '?shopCode=shop0077' }, 405],
    [{ url: liveChannelMallsPath + '?group=SHOP', headers }, 405],
    [{ url: liveChannelMallsPath }, 405],
    [{ method: 'GET' }, 405],
    [{ socket: { remoteAddress: '10.0.0.1' } }, 403],
    [{ headers: { ...json, 'sec-fetch-site': 'same-site' } }, 403],
    [{ headers: { ...json, 'transfer-encoding': 'chunked' } }, 405],
    [{ headers }, 415],
    [{ headers: { ...json, 'content-length': String(maxLiveChannelDescriptionBytes + 1) } }, 413],
  ]) assert.equal((await start(overrides).done).status, status)
  const invalidBody = start()
  invalidBody.req.end('!'.repeat(Buffer.byteLength(body)))
  assert.equal((await invalidBody.done).status, 400)
  assert.equal(settingsReads, 0)
  const active = start()
  for (const overlap of [start(), start({ url: liveChannelMallsPath, headers })]) {
    assert.equal((await overlap.done).status, 409)
  }
  active.req.end(body)
  const result = await active.done
  assert.equal(result.status, 200)
  assert.equal(result.responseHeaders['Cache-Control'], 'no-store')
  assert.equal(result.body.status, 'updated')
  assert.equal(upstream.requests.filter(({ input }) => input.endsWith('/channels-product')).length, 1)
  assert.equal(settingsReads, 1)
})

test('the Vite plugin is registered as a dev-server-only middleware', () => {
  const plugin = sabangnetSandboxPlugin()
  assert.equal(plugin.apply, 'serve')
  assert.equal(typeof plugin.configureServer, 'function')
  assert.equal(plugin.configurePreviewServer, undefined)
})

test('plans every live read with real inputs, a Seoul date window and explicit alternative keys', () => {
  const now = Date.UTC(2026, 10, 30, 15, 30)
  const prepare = values => planLiveReads(new URLSearchParams(values), now)
  const { plan } = prepare({ operation: 'all', page: '2', customProductCode: 'MOCK&CUSTOM', skuCode: 'SKU MOCK', noticeType: 'BAG',
    categoryCode: '07', standardCategoryCode: 'MOCK-STD', standardLargeCategory: 'BEAUTY', shippingProductId: '987', shippingProductIds: '987, 988',
    receivingPlanId: '989', memberId: '831', shippingOrderInfoId: '990', releaseCodes: 'MOCK-REL-1,MOCK-REL-2' })
  assert.equal(plan.length, 30)
  assert.deepEqual(plan.map(row => row.id), liveReadOperations.map(row => row.id))
  assert.equal(plan.filter(row => row.request.method === 'POST').length, 3)
  const request = id => plan.find(row => row.id === id).request
  assert.equal(request('product').path, '/v3/sb/product?customProductCode=MOCK%26CUSTOM')
  assert.equal(request('warehouse-stock').path, '/v3/sbf/inventory/stock/987')
  assert.equal(request('warehouse-receiving-plan-result').path, '/v3/sbf/inventory/receiving_plan_result/989')
  for (const id of ['warehouse-release-items', 'warehouse-release-item-stock']) {
    const url = new URL(request(id).path, 'https://example.invalid')
    assert.equal(url.searchParams.get('shipping_order_info_id'), '990')
    assert.deepEqual(url.searchParams.getAll('release_codes'), ['MOCK-REL-1', 'MOCK-REL-2'])
  }
  assert.deepEqual(request('warehouse-location-stock'), { method: 'GET', path: '/v3/sbf/inventory/stock/locations?shipping_product_ids=987&shipping_product_ids=988' })
  assert.deepEqual(request('orders').body, { page: 2, perPage: 100, startDate: '20261125', endDate: '20261201',
    dateSearchCondition: 2, updateOrderStsYn: 'N', responseItems: sandboxOrderResponseItems })
  assert.deepEqual(request('inquiries').body, { page: 2, perPage: 100, startDate: '20261125000000', endDate: '20261201235959' })
  assert.deepEqual(request('claims').body.responseItems, sandboxClaimResponseItems)
  assert.match(request('warehouse-shipping-work').path, /order_date=20261201/)
  assert.match(prepare({ operation: 'warehouse-shipping-codes', warehouseDate: '2026-10-03' }).plan[0].request.path, /request_shipping_dt=20261003/)
  const skipped = prepare({ operation: 'all' }).plan
  assert.deepEqual(skipped.find(row => row.id === 'product').missing, ['productCode', 'customProductCode'])
  const missing = skipped.find(row => row.id === 'warehouse-release-items')
  assert.equal(missing.state, 'skipped')
  assert.deepEqual(missing.missing, ['releaseIds', 'shippingOrderInfoId', 'releaseCodes'])
  assert.match(missing.reason, /중 하나/)
  assert.equal(skipped.find(row => row.id === 'warehouse-receiving-work').state, 'skipped')
  assert.equal(skipped.find(row => row.id === 'warehouse-orders').request.path, '/v3/sbf/request/orders?page=1')
})

test('rejects unapproved live inputs and never sends over-limit periods or ID lists', () => {
  const now = Date.UTC(2026, 11, 1)
  const prepare = values => planLiveReads(new URLSearchParams(values), now)
  for (const inputs of [
    { operation: 'order-status' }, { operation: 'all', origin: 'https://example.invalid' }, { operation: 'orders', updateOrderStsYn: 'Y' },
    { operation: 'orders', startDate: '2026-02-30' }, { operation: 'orders', startDate: '2026-12-02', endDate: '2026-12-01' },
    { operation: 'orders', page: '0' }, { operation: 'category-one', categoryCode: '../order-status' },
    { operation: 'warehouse-stock', shippingProductId: '9223372036854775808' },
    { operation: 'warehouse-release-items', releaseCodes: Array(101).fill('MOCK').join(',') },
    { operation: 'warehouse-expiring-stock', shippingProductIds: Array(51).fill('984').join(',') },
    { operation: 'orders', startDate: '2026-10-02', endDate: '2026-12-01' },
    { operation: 'claims', startDate: '2026-06-04', endDate: '2026-12-01' },
  ]) assert.equal(prepare(inputs).error, 'invalid_input', JSON.stringify(inputs))
  assert.equal(planLiveReads(new URLSearchParams('operation=all&page=1&page=2'), now).error, 'invalid_input')
  assert.ok(prepare({ operation: 'orders', startDate: '2026-10-03', endDate: '2026-12-01' }).plan[0].request)
  assert.ok(prepare({ operation: 'claims', startDate: '2026-06-05', endDate: '2026-12-01' }).plan[0].request)
  const { plan } = prepare({ operation: 'all', startDate: '2026-08-01', endDate: '2026-12-01' })
  assert.equal(plan.find(item => item.id === 'orders').state, 'failed')
  assert.ok(plan.find(item => item.id === 'claims').request)
  assert.ok(plan.find(item => item.id === 'inquiries').request)
})

test('uses one live token and isolates business failures, empty lists and each pagination format', async () => {
  const calls = [], waits = []
  let orderCount = 0
  const result = await readLiveReads(new URLSearchParams({ operation: 'all', page: '3' }), () => liveCredentials, async (url, options) => {
    calls.push({ url: new URL(url), options })
    assert.equal(new URL(url).origin, 'https://api.sabangnet.co.kr')
    if (url.endsWith('/oauth2/token')) return Response.json({ access_token: token })
    assert.equal(options.cache, 'no-store')
    assert.equal(options.redirect, 'error')
    const pathname = new URL(url).pathname
    if (pathname === '/v3/sb/order') {
      if (orderCount++ === 0) return Response.json({ code: 'GW_RATE_001' }, { status: 429 })
      return Response.json({ code: 200, data: { page: 3, totalPage: 9, totalItemCnt: 803, hasNext: true,
        results: [{ ORDER_STATUS: 'ORDER_CONFIRM', authToken: token, note: liveCredentials.serviceAccountId }] } })
    }
    if (pathname === '/v3/sb/cs') return Response.json({ code: 200, data: null })
    if (pathname === '/v3/sb/claim') throw new Error(token)
    if (pathname === '/v3/sb/mall/CHOP') return Response.json({ code: 400, message: 'BAD_REQUEST', data: { totalCount: 0, malls: null } }, { status: 400 })
    if (pathname === '/v3/sb/mall/SHOP') return Response.json({ code: 400, data: { totalCount: 0, malls: [] } }, { status: 403 })
    if (pathname === '/v3/sb/mall/GLOBAL') return Response.json({ code: 400, data: { malls: null } }, { status: 400 })
    if (pathname === '/v3/sbf/locations') return Response.json({ code: '9999', response: { current_page: 3, total_page: 3, total_count: 45, data_list: [] } })
    if (pathname === '/v3/sbf/request/orders') return Response.json({ code: '4115' }, { status: 400 })
    if (pathname === '/v3/sbf/release/shipping_codes') return Response.json({ code: '4115' }, { status: 403 })
    if (pathname.startsWith('/v3/sbf')) return Response.json({ code: '4102', message: `모의 필수값 오류 ${token}` })
    return Response.json({ results: [], totalPage: 0, totalItemCnt: 0 })
  }, () => timestamp, async ms => { waits.push(ms) })
  assert.equal(calls.filter(({ url }) => url.pathname === '/oauth2/token').length, 1)
  const posts = calls.filter(({ options }) => options.method === 'POST').map(({ url }) => url.pathname)
  assert.deepEqual(posts, ['/oauth2/token', '/v3/sb/order', '/v3/sb/order', '/v3/sb/cs', '/v3/sb/claim'])
  const requests = calls.filter(({ url }) => url.pathname === '/v3/sb/order')
  assert.equal(requests[0].options.body, requests[1].options.body)
  assert.equal(JSON.parse(requests[1].options.body).updateOrderStsYn, 'N')
  assert.equal(JSON.parse(requests[1].options.body).page, 3)
  assert.deepEqual(waits.filter(ms => ms !== 250), [1000])
  assert.equal(result.results.length, 30)
  const byId = Object.fromEntries(result.results.map(item => [item.id, item]))
  assert.deepEqual([byId.orders.state, byId.orders.page, byId.orders.totalPages, byId.orders.totalCount, byId.orders.hasNextPage], ['ok', 3, 9, 803, true])
  assert.deepEqual(byId.orders.data.data.results[0], { ORDER_STATUS: 'ORDER_CONFIRM', authToken: '[가림]', note: '[가림]' })
  assert.equal(byId.inquiries.state, 'failed')
  assert.equal(byId.claims.state, 'failed')
  assert.deepEqual([byId['mall-chop'].state, byId['mall-chop'].status, byId['mall-chop'].totalCount], ['ok', 400, 0])
  assert.equal(byId['mall-shop'].state, 'failed')
  assert.equal(byId['mall-global'].state, 'failed')
  assert.equal(byId['warehouse-locations'].state, 'ok')
  assert.equal(byId['warehouse-locations'].hasNextPage, false)
  assert.equal(byId['warehouse-locations'].totalCount, 45)
  assert.deepEqual([byId['warehouse-orders'].state, byId['warehouse-orders'].status, byId['warehouse-orders'].totalCount, byId['warehouse-orders'].hasNextPage], ['ok', 400, 0, false])
  assert.equal(byId['warehouse-shipping-codes'].state, 'failed')
  assert.equal(byId['warehouse-releases'].reason, '모의 필수값 오류 [가림]')
})

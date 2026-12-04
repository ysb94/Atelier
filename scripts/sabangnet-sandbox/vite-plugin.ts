import { readFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { isAbsolute, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { parseEnv } from 'node:util'
import { hash } from 'bcryptjs'
import type { Plugin } from 'vite'
import {
  exampleProductCode,
  sandboxExampleAreas,
  sandboxExamples,
  sandboxExamplesPath,
  sandboxProductPath,
  type JsonValue,
  type SandboxExampleResult,
  type SandboxExamplesResult,
  type SandboxProductError,
  type SandboxProductResult,
} from '../../src/features/sabangnet/sandbox-product-contract.ts'
import {
  isLiveProductCode,
  liveProductPath,
  type LiveOrderChannels,
  type LiveProduct,
  type LiveProductError,
  type LiveProductResult,
} from '../../src/features/sabangnet/live-product-contract.ts'
import {
  liveChannelDescriptionPath,
  liveChannelMallsPath,
  maxLiveChannelDescriptionBytes,
  type LiveChannelDescriptionError,
  type LiveChannelDescriptionResult,
  type LiveChannelMallsResult,
} from '../../src/features/sabangnet/live-channel-description-contract.ts'
import { parseLiveChannelDescription, readChannelMallGroups, verifyChannelDescriptionResponse } from './live-channel-description.ts'
import { sandboxClaimResponseItems, sandboxOrderResponseItems } from './response-fields.ts'
import { liveReadsPath, type LiveReadItem, type LiveReadsResult } from '../../src/features/sabangnet/live-read-contract.ts'
import { liveReadResponse, planLiveReads } from './live-read.ts'
import { liveOrderMatrixPath, type LiveOrderMatrixResult } from '../../src/features/sabangnet/live-order-matrix-contract.ts'
import { collectLiveOrderLinks, collectLiveOrderMatrix, responseProductCode } from './live-order-matrix.ts'
import { liveOrderLinksPath, parseOrderLinksQuery, type LiveOrderLinksResult } from '../../src/features/sabangnet/live-order-links-contract.ts'
import {
  editableLiveProductCode,
  liveProductEditPath,
  type LiveProductEditResult,
} from '../../src/features/sabangnet/live-product-edit-contract.ts'
import {
  maxLiveProductEditBytes,
  parseLiveProductEdit,
  planLiveProductEdit,
  productOptionNames,
  readLimitedJsonBody,
  record,
  verifyLiveProductEdit,
} from './live-product-edit.ts'

const sandboxOrigin = 'https://sandbox.sabangnet.co.kr'
const liveOrigin = 'https://api.sabangnet.co.kr'
const allowedAddresses = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
const outputTimeoutMs = 10_000
const envFile = '.env.sabangnet-sandbox.local'

type Credentials = { clientCd: string; secret: string; serviceAccountId: string }

function parseCredentials(source: string, prefix: 'SABANGNET_SANDBOX' | 'SABANGNET_LIVE'): Credentials | undefined {
  const env = parseEnv(source)
  const clientCd = env[`${prefix}_CLIENT_CD`]
  const secret = env[`${prefix}_SECRET`]
  const serviceAccountId = env[`${prefix}_SERVICE_ACCOUNT_ID`]
  if (!clientCd || !secret || !serviceAccountId) return undefined
  return { clientCd, secret, serviceAccountId }
}

export function parseSandboxCredentials(source: string) {
  return parseCredentials(source, 'SABANGNET_SANDBOX')
}

export function readSandboxCredentials(
  root: string,
  localAppData = process.platform === 'win32' ? process.env.LOCALAPPDATA : undefined,
): Credentials | undefined {
  if (localAppData && isAbsolute(localAppData)) {
    try {
      return parseSandboxCredentials(readFileSync(resolve(localAppData, 'Atelier', 'sabangnet-sandbox.env'), 'utf8'))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return undefined
    }
  }
  try {
    return parseSandboxCredentials(readFileSync(resolve(root, envFile), 'utf8'))
  } catch {
    return undefined
  }
}

export function readLiveCredentials(
  localAppData = process.platform === 'win32' ? process.env.LOCALAPPDATA : undefined,
): Credentials | undefined {
  if (!localAppData || !isAbsolute(localAppData)) return undefined
  try {
    const source = readFileSync(resolve(localAppData, 'Atelier', 'sabangnet-live.env'), 'utf8')
    return parseCredentials(source, 'SABANGNET_LIVE')
  } catch {
    return undefined
  }
}

function errorResult(error: SandboxProductError): SandboxProductResult {
  return { error }
}

async function getAccessToken(
  { clientCd, secret }: Credentials, mode: 'sandbox' | 'live', fetcher: typeof fetch, now: () => number, signal?: AbortSignal,
) {
  try {
    signal?.throwIfAborted()
    const timestamp = String(now())
    const secretSign = Buffer.from(await hash(`${clientCd}_${timestamp}`, secret), 'utf8').toString('base64')
    const form = new URLSearchParams({ grant_type: 'client_credentials', clientType: 'SB_APP', clientCd, timestamp, secretSign })
    if (mode === 'sandbox') form.set('authMode', 'SANDBOX')
    signal?.throwIfAborted()
    const timeout = AbortSignal.timeout(outputTimeoutMs)
    const tokenResponse = await fetcher(`${mode === 'sandbox' ? sandboxOrigin : liveOrigin}/oauth2/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form,
      redirect: 'error',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    })
    if (!tokenResponse.ok) return undefined
    const token = record(await tokenResponse.json())?.access_token
    return typeof token === 'string' && token.trim() ? { accessToken: token, secretSign } : undefined
  } catch {
    return undefined
  }
}

export async function readSandboxProduct(
  credentials: Credentials | undefined,
  fetcher: typeof fetch = globalThis.fetch,
  now: () => number = Date.now,
): Promise<SandboxProductResult> {
  if (!credentials) return errorResult('not_configured')
  const session = await getAccessToken(credentials, 'sandbox', fetcher, now)
  if (!session) return errorResult('authentication')
  try {
    const productResponse = await fetcher(`${sandboxOrigin}/v3/sb/product?productCode=${exampleProductCode}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${session.accessToken}`, 'X-Svc-Acnt-Id': credentials.serviceAccountId },
      redirect: 'error',
      signal: AbortSignal.timeout(outputTimeoutMs),
    })
    if (!productResponse.ok) return errorResult('lookup')
    const payload: unknown = await productResponse.json().catch((error: unknown) => {
      if (error instanceof SyntaxError) return undefined
      throw error
    })
    const envelope = record(payload)
    const product = envelope && 'data' in envelope ? record(envelope.data) : envelope
    const code = product?.productCode
    const name = product?.productName
    const productCode = typeof code === 'string' ? code.trim()
      : typeof code === 'number' && Number.isSafeInteger(code) ? String(code) : ''
    if (!productCode || typeof name !== 'string' || !name.trim()) return errorResult('response_format')
    return { product: { productCode, productName: name.trim() } }
  } catch {
    return errorResult('lookup')
  }
}

function exampleSearchBodies(date: number) {
  // Use the previous completed calendar day in Seoul for every fixed search.
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' })
    .format(date - 86_400_000).replaceAll('-', '')
  const page = { page: 1, perPage: 100 }
  return {
    orders: {
      ...page, startDate: day, endDate: day, dateSearchCondition: 1,
      updateOrderStsYn: 'N', responseItems: sandboxOrderResponseItems,
    },
    inquiries: { ...page, startDate: `${day}000000`, endDate: `${day}235959` },
    claims: {
      ...page, startDate: day, endDate: day,
      responseItems: sandboxClaimResponseItems,
    },
  }
}

const secretFields = /(?:authorization|bearer|token|credential|password|apikey|clientid|clientcd|secret|svcacnt|serviceaccount|servicecode)/i
const masked = '[가림]'

function sanitizeJson(value: JsonValue, redactText: (value: string) => string): JsonValue {
  if (typeof value === 'string') return redactText(value)
  if (typeof value === 'number' && redactText(String(value)) !== String(value)) return masked
  if (Array.isArray(value)) return value.map(item => sanitizeJson(item, redactText))
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [
    redactText(key),
    secretFields.test(key.replace(/[^a-z0-9]/gi, '')) ? masked : sanitizeJson(item, redactText),
  ]))
}

function createRedactor(credentials: Credentials, session: { accessToken: string; secretSign: string }, maskIdentifiers = true) {
  const secrets = [credentials.secret, session.accessToken, session.secretSign]
  if (maskIdentifiers) secrets.push(credentials.clientCd, credentials.serviceAccountId)
  secrets.sort((left, right) => right.length - left.length)
  return (value: string) => secrets.reduce(
    (text, secret) => text.replaceAll(secret, () => masked),
    value.replace(/\bBearer\s+[^\s"'<>]+/gi, masked),
  )
}

function sandboxResponse(id: SandboxExampleResult['id'], area: keyof typeof sandboxExampleAreas, upstream: Response, data: JsonValue): SandboxExampleResult {
  const envelope = record(data)
  const code = envelope?.code
  const responseCode = typeof code === 'string' || typeof code === 'number' ? String(code) : undefined
  const message = typeof envelope?.message === 'string' ? envelope.message.trim() : undefined
  const recordResult = { id, status: upstream.status, data, ...(responseCode !== undefined ? { responseCode } : {}) }
  const expectedCode = area === 'warehouse' ? '9999' : '200'
  if (!upstream.ok || envelope?.success === false || (responseCode && responseCode !== expectedCode)) {
    return { ...recordResult, error: 'lookup', ...(message ? { reason: message } : {}) }
  }
  if (area === 'warehouse' && (!record(envelope?.response) || responseCode !== '9999')) {
    return { ...recordResult, error: 'response_format', reason: '창고관리 응답 코드 또는 데이터 본문(response)을 확인할 수 없습니다.' }
  }
  return recordResult
}

const seoulDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' })
const orderPageSize = 100
const orderPageLimit = 5

function paginationCount(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

async function readLiveOrderChannels(
  productCode: string,
  productName: string,
  date: number,
  headers: Record<string, string>,
  fetcher: typeof fetch,
  redactText: (value: string) => string,
): Promise<LiveOrderChannels> {
  const startDate = seoulDate.format(date - 29 * 86_400_000).replaceAll('-', '')
  const endDate = seoulDate.format(date).replaceAll('-', '')
  const rows: LiveOrderChannels['rows'] = []
  const seen = new Set<string>()
  const signal = AbortSignal.timeout(outputTimeoutMs)
  let totalPages: number | undefined
  let totalItems: number | undefined
  let legacyTotal: number | undefined
  for (let page = 1; page <= orderPageLimit; page++) {
    try {
      signal.throwIfAborted()
      const response = await fetcher(`${liveOrigin}/v3/sb/order`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          startDate, endDate, dateSearchCondition: 2, page, perPage: orderPageSize, cmPrdNm: productName,
          updateOrderStsYn: 'N', responseItems: ['SB_PRD_CD', 'SHOP_NM', 'SHOP_PRD_CD'],
        }),
        redirect: 'error',
        signal,
      })
      if (!response.ok && response.status !== 404) throw new Error('Order lookup failed')
      const envelope = record(await response.json())
      const data = envelope && 'data' in envelope ? envelope.data : envelope
      const body = record(data)
      const orders = Array.isArray(data) ? data : body?.results
      if (response.status === 404) {
        const emptyOrderPage = page === 1 && body?.page === page
          && body.totalPage === 0 && body.curItemCnt === 0 && body.totalItemCnt === 0
          && body.hasNext === false && Array.isArray(orders) && orders.length === 0
        if (emptyOrderPage) return { status: 'complete', startDate, endDate, rows }
        throw new Error('Order lookup not found')
      }
      if (envelope?.success === false || body?.success === false || body?.status === false || !Array.isArray(orders)) {
        throw new Error('Invalid order lookup response')
      }
      for (const value of orders) {
        const order = record(value)
        if (!order || responseProductCode(order.SB_PRD_CD ?? order.sbPrdCd) !== productCode) continue
        const name = order.SHOP_NM ?? order.shopNm
        const code = responseProductCode(order.SHOP_PRD_CD ?? order.shopPrdCd)?.trim()
        if (typeof name !== 'string' || !name.trim() || !code) continue
        const key = JSON.stringify([name.trim(), code])
        if (seen.has(key)) continue
        seen.add(key)
        rows.push({ shopName: redactText(name.trim()), mallProductCode: redactText(code) })
      }
      const hasNext = body?.hasNext ?? envelope?.hasNext
      totalPages = paginationCount(body?.totalPage ?? envelope?.totalPage) ?? totalPages
      totalItems = paginationCount(body?.totalItemCnt ?? envelope?.totalItemCnt) ?? totalItems
      legacyTotal = paginationCount(body?.totalCount ?? envelope?.totalCount) ?? legacyTotal
      const total = totalItems ?? legacyTotal
      const hasMore = typeof hasNext === 'boolean' ? hasNext
        : totalPages !== undefined ? page < totalPages
          : total !== undefined ? page * orderPageSize < total
            : orders.length >= orderPageSize
      if (!hasMore) return { status: 'complete', startDate, endDate, rows }
    } catch {
      return { status: page === 1 ? 'unavailable' : 'partial', startDate, endDate, rows }
    }
  }
  return { status: 'partial', startDate, endDate, rows }
}

async function lookupLiveProduct(
  productCode: string,
  headers: Record<string, string>,
  fetcher: typeof fetch,
  options?: { customProductCode?: string },
): Promise<LiveProductResult> {
  try {
    const { customProductCode } = options ?? {}
    const search = new URLSearchParams(customProductCode === undefined ? { productCode } : { customProductCode })
    const response = await fetcher(`${liveOrigin}/v3/sb/product?${search}`, {
      method: 'GET',
      headers,
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(outputTimeoutMs),
    })
    if (response.status === 401) return { error: 'authentication' }
    if (response.status === 403) return { error: 'permission' }
    if (response.status === 404) return { error: 'not_found' }
    if (!response.ok) return { error: 'lookup' }
    const outer = record(await response.json())
    if (options) {
      const code = responseProductCode(outer?.code)
      if (code === '401') return { error: 'authentication' }
      if (code === '403') return { error: 'permission' }
      if (code === '404') return { error: 'not_found' }
      if ((code !== undefined && code !== '200') || outer?.success === false) return { error: 'lookup' }
    }
    if (outer?.data === null) return { error: 'not_found' }
    const payload = outer && 'data' in outer ? record(outer.data) : outer
    if (!payload) return { error: 'response_format' }
    if (options && payload.success === false) return { error: 'lookup' }
    const rows = Array.isArray(payload.results) ? payload.results
      : Object.hasOwn(payload, 'productCode') ? [payload] : undefined
    if (!rows) return { error: 'response_format' }
    const hasFailures = typeof payload.failCount === 'number' && payload.failCount > 0
    if (rows.length === 0) return { error: hasFailures ? 'product_failed' : 'not_found' }
    if (options && (rows.length !== 1 || hasFailures)) return { error: 'response_format' }
    const identified = rows.map(record).filter(item => responseProductCode(item?.productCode) !== undefined)
    if (identified.length === 0) return { error: hasFailures ? 'product_failed' : 'response_format' }
    const matching = identified.filter(item => responseProductCode(item?.productCode) === productCode)
    if (matching.length === 0) return { error: 'code_mismatch' }
    const successful = matching.filter(item => item?.status === true
      || (typeof item?.status === 'string' && item.status.toUpperCase() === 'SUCCESS'))
    if (successful.length === 0) return { error: 'product_failed' }
    const product = successful[0]
    if (successful.length !== 1 || typeof product?.productName !== 'string' || !product.productName.trim()) {
      return { error: 'response_format' }
    }
    return { product: product as LiveProduct }
  } catch (error) {
    return { error: error instanceof SyntaxError ? 'response_format' : 'lookup' }
  }
}

export async function readLiveProduct(
  productCode: string,
  credentials: Credentials | undefined,
  fetcher: typeof fetch = globalThis.fetch,
  now: () => number = Date.now,
): Promise<LiveProductResult> {
  if (!isLiveProductCode(productCode)) return { error: 'invalid_code' }
  if (!credentials) return { error: 'not_configured' }
  const date = now()
  const session = await getAccessToken(credentials, 'live', fetcher, () => date)
  if (!session) return { error: 'authentication' }
  const headers = { Authorization: `Bearer ${session.accessToken}`, 'X-Svc-Acnt-Id': credentials.serviceAccountId }
  const result = await lookupLiveProduct(productCode, headers, fetcher)
  if ('error' in result) return result
  const redactText = createRedactor(credentials, session, false)
  const product = sanitizeJson(result.product, redactText) as LiveProduct
  const orderChannels = await readLiveOrderChannels(productCode, result.product.productName as string, date, headers, fetcher, redactText)
  return { product, orderChannels }
}

export async function editLiveProduct(
  body: unknown,
  loadCredentials: () => Credentials | undefined,
  fetcher: typeof fetch = globalThis.fetch,
  now: () => number = Date.now,
): Promise<LiveProductEditResult> {
  const edit = parseLiveProductEdit(body)
  if (!edit) return { error: 'invalid_input', reason: '시험 품번과 변경할 값의 형식을 확인해 주세요.' }
  const credentials = loadCredentials()
  if (!credentials) return { error: 'not_configured' }
  const session = await getAccessToken(credentials, 'live', fetcher, now)
  if (!session) return { error: 'authentication' }
  const headers = { Authorization: `Bearer ${session.accessToken}`, 'X-Svc-Acnt-Id': credentials.serviceAccountId }
  const redactText = createRedactor(credentials, session, false)
  const publicProduct = (product: LiveProduct) => sanitizeJson(product, redactText) as LiveProduct
  const initial = await lookupLiveProduct(editableLiveProductCode, headers, fetcher, {})
  if ('error' in initial) {
    const { error } = initial
    return { error: error === 'not_found' || error === 'authentication' || error === 'permission' ? error : 'lookup' }
  }
  const initialProduct = publicProduct(initial.product)
  const key = initial.product.customProductCode
  if (typeof key !== 'string' || !key.trim() || key !== key.trim()) {
    return { error: 'conflict', reason: '안전하게 사용할 자체상품코드를 확인하지 못했습니다.', product: initialProduct }
  }
  const keyed = await lookupLiveProduct(editableLiveProductCode, headers, fetcher, { customProductCode: key })
  if ('error' in keyed || keyed.product.customProductCode !== key) {
    if ('error' in keyed && (keyed.error === 'authentication' || keyed.error === 'permission')) return { error: keyed.error }
    return { error: 'conflict', reason: '자체상품코드로 동일한 품번을 확인하지 못했습니다.', product: initialProduct }
  }
  const current = publicProduct(keyed.product)
  const plan = planLiveProductEdit(edit, keyed.product, key)
  if (!plan) {
    return { error: 'conflict', reason: '최신 값이 달라졌거나 옵션을 하나로 식별할 수 없습니다. 다시 조회해 주세요.', product: current }
  }
  const { patch, requested } = plan
  if (patch.prtProductName === undefined && patch.productDetailDescription === undefined && !patch.optionInfo) {
    return {
      status: 'verified', product: current, checks: verifyLiveProductEdit(requested, keyed.product, redactText),
      reason: requested.length ? '요청한 값이 이미 사방넷에 반영되어 있습니다.' : '변경된 값이 없습니다.',
    }
  }
  const verifyOptions = requested.some(field => field.field === 'optionAlias')
  const optionNames = verifyOptions ? productOptionNames(keyed.product) : undefined
  if (verifyOptions && !optionNames) {
    return { error: 'conflict', reason: '현재 옵션 목록을 확인하지 못했습니다.', product: current }
  }

  let rejected = false
  let wrongTarget = false
  let acknowledged = false
  try {
    const response = await fetcher(`${liveOrigin}/v3/sb/product/upsert`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ products: [patch] }),
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(outputTimeoutMs),
    })
    if (response.status === 401 || response.status === 403) {
      await response.body?.cancel().catch(() => undefined)
      return { error: response.status === 401 ? 'authentication' : 'permission', product: current }
    }
    rejected = response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429
    const outer = record(await response.json())
    const data = outer && 'data' in outer ? record(outer.data) : outer
    const rows = Array.isArray(data?.results) ? data.results.map(record) : []
    wrongTarget = rows.some(row => {
      const returnedCode = responseProductCode(row?.productCode)
      return row?.mode === 'I' || (returnedCode !== undefined && returnedCode !== editableLiveProductCode)
        || (typeof row?.customProductCode === 'string' && row.customProductCode !== key)
    })
    const item = rows[0]
    rejected ||= outer?.success === false || (typeof data?.failCount === 'number' && data.failCount > 0) || item?.status === false
    acknowledged = response.ok && !rejected && rows.length === 1 && item?.mode === 'U' && item.status === true
      && responseProductCode(item.productCode) === editableLiveProductCode
  } catch {
    // A write with an unknown result is reconciled by reading the product once.
  }

  const verified = await lookupLiveProduct(editableLiveProductCode, headers, fetcher, {})
  const savedProduct = 'product' in verified ? verified.product : undefined
  const product = savedProduct && publicProduct(savedProduct)
  const checks = verifyLiveProductEdit(requested, savedProduct, redactText)
  const currentOptionNames = savedProduct && optionNames ? productOptionNames(savedProduct) : undefined
  const optionsChanged = optionNames && JSON.stringify(currentOptionNames) !== JSON.stringify(optionNames)
  if (wrongTarget) {
    return { status: 'unverified', product, checks, reason: '사방넷이 신규 등록 또는 다른 상품의 처리 결과를 반환했습니다. 사방넷에서 확인해 주세요.' }
  }
  if (!savedProduct) {
    return { status: 'unverified', checks, reason: '저장 요청 뒤 상품을 다시 읽지 못했습니다. 다시 저장하기 전에 사방넷에서 값을 확인해 주세요.' }
  }
  if (savedProduct.customProductCode !== key || optionsChanged) {
    return { status: 'unverified', product, checks, reason: '저장 후 상품의 자체상품코드 또는 기존 옵션 목록이 달라졌습니다. 사방넷에서 확인해 주세요.' }
  }
  if (rejected && !checks.some(check => check.applied)) {
    return { error: 'vendor_rejected', product, reason: '사방넷이 수정을 거부했고 조회한 값에 반영되지 않았습니다.' }
  }
  if (rejected || checks.some(check => !check.applied)) {
    return { status: 'unverified', product, checks, reason: '사방넷 응답과 다시 조회한 값을 확인해 주세요.' }
  }
  return { status: 'verified', product, checks, ...(!acknowledged ? { reason: '저장 응답이 명확하지 않아 다시 조회한 값으로 반영을 확인했습니다.' } : {}) }
}

export async function readSandboxExamples(
  credentials: Credentials | undefined,
  fetcher: typeof fetch = globalThis.fetch,
  now: () => number = Date.now,
  wait: (ms: number) => Promise<void> = delay,
): Promise<SandboxExamplesResult> {
  if (!credentials) return { error: 'not_configured' }
  const date = now()
  const session = await getAccessToken(credentials, 'sandbox', fetcher, () => date)
  if (!session) return { error: 'authentication' }
  const bodies = exampleSearchBodies(date)
  const redactText = createRedactor(credentials, session)
  const headers = { Authorization: `Bearer ${session.accessToken}`, 'X-Svc-Acnt-Id': credentials.serviceAccountId }
  let rateLimitRetryAvailable = true

  async function readExample({ id, area, method, path }: typeof sandboxExamples[number]): Promise<SandboxExampleResult> {
    const request = () => fetcher(`${sandboxOrigin}${sandboxExampleAreas[area].prefix}${path}`, {
      method,
      headers: method === 'POST' ? { ...headers, 'Content-Type': 'application/json' } : headers,
      body: method === 'POST' ? JSON.stringify(bodies[id]) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(outputTimeoutMs),
    })
    let upstream: Response
    try {
      upstream = await request()
      const retryAfter = upstream.headers.get('Retry-After')
      if (upstream.status === 429 && rateLimitRetryAvailable && (retryAfter === null || /^(0|1)$/.test(retryAfter))) {
        rateLimitRetryAvailable = false
        await upstream.body?.cancel().catch(() => undefined)
        await wait(1_000)
        upstream = await request()
      }
    } catch {
      return { id, status: null, error: 'lookup' }
    }
    try {
      const data = sanitizeJson(await upstream.json() as JsonValue, redactText)
      return sandboxResponse(id, area, upstream, data)
    } catch (error) {
      return { id, status: upstream.status, error: upstream.ok && error instanceof SyntaxError ? 'response_format' : 'lookup' }
    }
  }

  const results: SandboxExampleResult[] = []
  for (const example of sandboxExamples) {
    await wait(250)
    results.push(await readExample(example))
  }
  return { results }
}

export async function readLiveReads(
  params: URLSearchParams,
  loadCredentials: () => Credentials | undefined,
  fetcher: typeof fetch = globalThis.fetch,
  now: () => number = Date.now,
  wait: (ms: number) => Promise<void> = delay,
): Promise<LiveReadsResult> {
  const date = now()
  const planned = planLiveReads(params, date)
  if ('error' in planned) return planned
  const { plan } = planned
  if (plan.every(item => 'state' in item)) return { results: plan }
  const credentials = loadCredentials()
  if (!credentials) return { error: 'not_configured' }
  const session = await getAccessToken(credentials, 'live', fetcher, () => date)
  if (!session) return { error: 'authentication' }
  const redactText = createRedactor(credentials, session)
  const headers = { Authorization: `Bearer ${session.accessToken}`, 'X-Svc-Acnt-Id': credentials.serviceAccountId }
  const results: LiveReadItem[] = []
  let retryAvailable = true

  for (const item of plan) {
    if ('state' in item) {
      results.push(item)
      continue
    }
    const { method, path, body } = item.request
    const request = () => fetcher(`${liveOrigin}${path}`, {
      method,
      headers: method === 'POST' ? { ...headers, 'Content-Type': 'application/json' } : headers,
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(outputTimeoutMs),
    })
    let status: number | undefined
    try {
      await wait(250)
      let upstream = await request()
      status = upstream.status
      const retryAfter = upstream.headers.get('Retry-After')
      if (status === 429 && retryAvailable && (retryAfter === null || /^(0|1)$/.test(retryAfter))) {
        retryAvailable = false
        await upstream.body?.cancel().catch(() => undefined)
        await wait(1000)
        upstream = await request()
        status = upstream.status
      }
      const data = sanitizeJson(await upstream.json() as JsonValue, redactText)
      results.push(liveReadResponse(item, status, data))
    } catch {
      results.push({ id: item.id, state: 'failed', page: item.page, status,
        reason: status === undefined ? '사방넷에 연결하지 못했습니다.' : '사방넷 응답 본문을 읽지 못했습니다.' })
    }
  }
  return { results }
}

async function liveOrderReader(
  credentials: Credentials | undefined,
  fetcher: typeof fetch,
  date: number,
  signal?: AbortSignal,
) {
  if (!credentials) return { error: 'not_configured' } as const
  const session = await getAccessToken(credentials, 'live', fetcher, () => date, signal)
  if (signal?.aborted) return { error: 'lookup' } as const
  if (!session) return { error: 'authentication' } as const
  const headers = {
    Authorization: 'Bearer ' + session.accessToken,
    'X-Svc-Acnt-Id': credentials.serviceAccountId,
    'Content-Type': 'application/json',
  }
  const redact = createRedactor(credentials, session, false)
  const request = (body: string) => {
    const timeout = AbortSignal.timeout(outputTimeoutMs)
    return fetcher(liveOrigin + '/v3/sb/order', {
      method: 'POST', headers, body, cache: 'no-store', redirect: 'error',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    })
  }
  return { request, redact }
}

export async function readLiveOrderMatrix(
  credentials: Credentials | undefined,
  fetcher: typeof fetch = globalThis.fetch,
  now: () => number = Date.now,
  signal?: AbortSignal,
  wait?: (ms: number, signal?: AbortSignal) => Promise<void>,
): Promise<LiveOrderMatrixResult> {
  const date = now()
  const reader = await liveOrderReader(credentials, fetcher, date, signal)
  if (reader.error) return { error: reader.error }
  return collectLiveOrderMatrix(date, reader.request, reader.redact, signal, wait)
}

function liveChannelApi(credentials: Credentials, accessToken: string, fetcher: typeof fetch) {
  const headers = { Authorization: 'Bearer ' + accessToken, 'X-Svc-Acnt-Id': credentials.serviceAccountId }
  return {
    headers,
    request: (path: string, body?: string) => fetcher(liveOrigin + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined ? headers : { ...headers, 'Content-Type': 'application/json' },
      body, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(outputTimeoutMs),
    }),
  }
}

export async function readLiveChannelMalls(
  credentials: Credentials | undefined,
  fetcher: typeof fetch = globalThis.fetch,
  now: () => number = Date.now,
): Promise<LiveChannelMallsResult> {
  if (!credentials) return { error: 'not_configured' }
  const session = await getAccessToken(credentials, 'live', fetcher, now)
  if (!session) return { error: 'authentication' }
  const api = liveChannelApi(credentials, session.accessToken, fetcher)
  return readChannelMallGroups(api.request, createRedactor(credentials, session, false))
}

function channelProductLookupError(error: LiveProductError, byCustomCode: boolean): LiveChannelDescriptionError {
  if (error === 'authentication' || error === 'permission') return error
  if (error === 'not_found') return byCustomCode ? 'conflict' : 'not_found'
  if (error === 'code_mismatch' || error === 'response_format') return 'conflict'
  return 'lookup'
}

export async function saveLiveChannelDescription(
  body: unknown,
  loadCredentials: () => Credentials | undefined,
  fetcher: typeof fetch = globalThis.fetch,
  now: () => number = Date.now,
): Promise<LiveChannelDescriptionResult> {
  const patch = parseLiveChannelDescription(body)
  if (!patch) return { error: 'invalid_input' }
  const credentials = loadCredentials()
  if (!credentials) return { error: 'not_configured' }
  const session = await getAccessToken(credentials, 'live', fetcher, now)
  if (!session) return { error: 'authentication' }
  const { productCode, customProductCode, shopCode, detailHtml } = patch
  const api = liveChannelApi(credentials, session.accessToken, fetcher)
  const byProduct = await lookupLiveProduct(productCode, api.headers, fetcher, {})
  if ('error' in byProduct) return { error: channelProductLookupError(byProduct.error, false) }
  if (byProduct.product.customProductCode !== customProductCode) return { error: 'conflict' }
  const byCustom = await lookupLiveProduct(productCode, api.headers, fetcher, { customProductCode })
  if ('error' in byCustom) return { error: channelProductLookupError(byCustom.error, true) }
  if (byCustom.product.customProductCode !== customProductCode) return { error: 'conflict' }

  const available = await readChannelMallGroups(api.request, createRedactor(credentials, session, false))
  if ('error' in available) return available
  if (!available.malls.some(mall => mall.shopCode === shopCode)) {
    return { error: available.partial ? 'lookup' : 'not_found', reason: '선택한 쇼핑몰을 사방넷 목록에서 확인하지 못했습니다.' }
  }

  try {
    const result = await api.request('/v3/sb/channels-product', JSON.stringify({
      products: [{ shopCode, customProductCode, productDetailDescription: detailHtml }],
    }))
    return await verifyChannelDescriptionResponse(result, patch)
  } catch {
    return { error: 'unverified', reason: '사방넷 응답으로 저장 여부를 확인하지 못했습니다.' }
  }
}

function writeResult(
  res: ServerResponse,
  status: number,
  result: SandboxProductResult | SandboxExamplesResult | LiveProductResult | LiveReadsResult | LiveProductEditResult
    | LiveOrderMatrixResult | LiveOrderLinksResult | LiveChannelMallsResult | LiveChannelDescriptionResult,
) {
  if (res.destroyed) return
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  res.end(JSON.stringify(result))
}

const editErrorStatuses: Record<Extract<LiveProductEditResult, { error: string }>['error'], number> = {
  invalid_input: 400,
  not_configured: 503,
  authentication: 502,
  permission: 403,
  unavailable: 503,
  busy: 409,
  not_found: 404,
  conflict: 409,
  vendor_rejected: 422,
  lookup: 502,
}

const channelErrorStatuses: Record<LiveChannelDescriptionError, number> = { ...editErrorStatuses, unverified: 502 }

export function sandboxProductMiddleware(
  load: () => Credentials | undefined,
  protocol: 'http' | 'https',
  fetcher?: typeof fetch,
  loadLive: () => Credentials | undefined = () => undefined,
) {
  let pending = false
  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const path = req.url?.split('?', 1)[0]
    if (path !== sandboxProductPath && path !== sandboxExamplesPath && path !== liveProductPath
      && path !== liveReadsPath && path !== liveProductEditPath && path !== liveOrderMatrixPath
      && path !== liveOrderLinksPath && path !== liveChannelMallsPath && path !== liveChannelDescriptionPath) return next()
    const {
      host, origin, 'sec-fetch-site': fetchSite, 'content-length': length,
      'transfer-encoding': encoding, 'content-type': contentType, 'content-encoding': contentEncoding,
    } = req.headers
    if (!allowedAddresses.has(req.socket.remoteAddress ?? '')
      || !host || !/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host)
      || origin !== `${protocol}://${host}` || fetchSite !== 'same-origin') {
      return writeResult(res, 403, errorResult('unavailable'))
    }
    const isChannelEdit = path === liveChannelDescriptionPath
    const hasJsonBody = path === liveProductEditPath || isChannelEdit
    if (req.method !== 'POST' || (path !== liveProductPath && path !== liveReadsPath && path !== liveOrderLinksPath && req.url !== path)
      || encoding || (!hasJsonBody && length && length !== '0')) {
      return writeResult(res, 405, errorResult('unavailable'))
    }
    let editBodyLength = 0
    if (hasJsonBody) {
      if (contentEncoding || !contentType || !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(contentType)) {
        return writeResult(res, 415, { error: 'invalid_input' })
      }
      if (!length || !/^[1-9][0-9]*$/.test(length)) return writeResult(res, 400, { error: 'invalid_input' })
      editBodyLength = Number(length)
      const limit = isChannelEdit ? maxLiveChannelDescriptionBytes : maxLiveProductEditBytes
      if (editBodyLength > limit) return writeResult(res, 413, { error: 'invalid_input' })
    }
    let productCode = ''
    if (path === liveProductPath) {
      const params = new URLSearchParams(req.url?.slice(path.length + 1))
      productCode = params.get('productCode') ?? ''
      if (params.size !== 1 || !isLiveProductCode(productCode)) return writeResult(res, 400, { error: 'invalid_code' })
    }
    if (pending) return writeResult(res, 409, errorResult('busy'))
    pending = true
    try {
      if (path === liveOrderMatrixPath || path === liveOrderLinksPath) {
        const abort = new AbortController()
        const disconnect = () => abort.abort()
        res.once('close', disconnect)
        try {
          if (res.destroyed || req.aborted) return
          let result: LiveOrderMatrixResult | LiveOrderLinksResult
          if (path === liveOrderLinksPath) {
            const date = Date.now()
            const query = parseOrderLinksQuery(new URLSearchParams(req.url?.slice(path.length + 1)), date)
            if (!query) return writeResult(res, 400, { error: 'invalid_input' })
            const reader = await liveOrderReader(loadLive(), fetcher ?? globalThis.fetch, date, abort.signal)
            result = reader.error ? { error: reader.error } : await collectLiveOrderLinks(query, reader.request, reader.redact, abort.signal)
          } else {
            result = await readLiveOrderMatrix(loadLive(), fetcher, Date.now, abort.signal)
          }
          const error = 'error' in result ? result.error : undefined
          const status = error === 'not_configured' ? 503 : error === 'permission' ? 403 : error ? 502 : 200
          return writeResult(res, status, result)
        } finally {
          res.off('close', disconnect)
        }
      }
      if (path === liveChannelMallsPath) {
        const result = await readLiveChannelMalls(loadLive(), fetcher)
        return writeResult(res, 'error' in result ? channelErrorStatuses[result.error] : 200, result)
      }
      if (hasJsonBody) {
        const body = await readLimitedJsonBody(req, editBodyLength)
        if (req.aborted || res.destroyed) return
        if (isChannelEdit) {
          const result = await saveLiveChannelDescription(body, loadLive, fetcher)
          return writeResult(res, 'error' in result ? channelErrorStatuses[result.error] : 200, result)
        }
        const result = await editLiveProduct(body, loadLive, fetcher)
        return writeResult(res, 'error' in result ? editErrorStatuses[result.error] : 200, result)
      }
      if (path === liveReadsPath) {
        const params = new URLSearchParams(req.url?.slice(path.length + 1))
        const result = await readLiveReads(params, loadLive, fetcher)
        const error = 'error' in result ? result.error : undefined
        const status = error === 'invalid_input' ? 400 : error === 'not_configured' ? 503 : error ? 502 : 200
        return writeResult(res, status, result)
      }
      if (path === liveProductPath) {
        const result = await readLiveProduct(productCode, loadLive(), fetcher)
        const error = 'error' in result ? result.error : undefined
        const status = error === 'not_configured' ? 503 : error === 'not_found' ? 404 : error === 'permission' ? 403 : error ? 502 : 200
        return writeResult(res, status, result)
      }
      const credentials = load()
      const result = path === sandboxExamplesPath
        ? await readSandboxExamples(credentials, fetcher)
        : await readSandboxProduct(credentials, fetcher)
      writeResult(res, 'error' in result ? result.error === 'not_configured' ? 503 : 502 : 200, result)
    } finally {
      pending = false
    }
  }
}

export function sabangnetSandboxPlugin(): Plugin {
  return {
    name: 'atelier-sabangnet-sandbox',
    apply: 'serve',
    configureServer(server) {
      const protocol = server.config.server.https ? 'https' : 'http'
      const middleware = sandboxProductMiddleware(() => readSandboxCredentials(server.config.root), protocol, undefined, () => readLiveCredentials())
      server.middlewares.use((req, res, next) => {
        void middleware(req, res, next)
      })
    },
  }
}

import { readFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { isAbsolute, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { parseEnv } from 'node:util'
import { hash } from 'bcryptjs'
import type { Plugin } from 'vite'
import {
  exampleProductCode,
  sandboxExamples,
  sandboxExamplesPath,
  sandboxProductPath,
  type JsonValue,
  type SandboxExampleResult,
  type SandboxExamplesResult,
  type SandboxProductError,
  type SandboxProductResult,
} from '../../src/features/sabangnet/sandbox-product-contract.ts'

const sandboxOrigin = 'https://sandbox.sabangnet.co.kr'
const allowedAddresses = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
const outputTimeoutMs = 10_000
const envFile = '.env.sabangnet-sandbox.local'

type Credentials = { clientCd: string; secret: string; serviceAccountId: string }

export function parseSandboxCredentials(source: string): Credentials | undefined {
  const env = parseEnv(source)
  const clientCd = env.SABANGNET_SANDBOX_CLIENT_CD
  const secret = env.SABANGNET_SANDBOX_SECRET
  const serviceAccountId = env.SABANGNET_SANDBOX_SERVICE_ACCOUNT_ID
  if (!clientCd || !secret || !serviceAccountId) return undefined
  return { clientCd, secret, serviceAccountId }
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

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function errorResult(error: SandboxProductError): SandboxProductResult {
  return { error }
}

async function getSandboxAccessToken({ clientCd, secret }: Credentials, fetcher: typeof fetch, now: () => number) {
  try {
    const timestamp = String(now())
    const secretSign = Buffer.from(await hash(`${clientCd}_${timestamp}`, secret), 'utf8').toString('base64')
    const tokenResponse = await fetcher(`${sandboxOrigin}/oauth2/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'client_credentials', clientType: 'SB_APP', clientCd, timestamp, secretSign, authMode: 'SANDBOX' }),
      redirect: 'error',
      signal: AbortSignal.timeout(outputTimeoutMs),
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
  const session = await getSandboxAccessToken(credentials, fetcher, now)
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
      updateOrderStsYn: 'N', orderStatusList: ['001', '002'],
      responseItems: ['SB_ORD_NO', 'SHOP_ORD_NO', 'ORDER_STATUS', 'CM_PRD_NM', 'CM_SKU_NM', 'ORD_CNT', 'CT_DELIVERY_COST'],
    },
    inquiries: { ...page, startDate: `${day}000000`, endDate: `${day}235959`, csStatus: 'NEW_RECEIPT' },
    claims: {
      ...page, startDate: day, endDate: day,
      responseItems: ['SB_ORD_NO', 'SHOP_ORD_NO', 'CLAIM_TEXT', 'CLAIM_STS_DIV_CD'],
    },
  }
}

const secretFields = /(?:authorization|bearer|token|credential|password|apikey|clientid|clientcd|secret|svcacnt|serviceaccount|servicecode)/i
const masked = '[가림]'

function sanitizeSandboxJson(value: JsonValue, redactText: (value: string) => string): JsonValue {
  if (typeof value === 'string') return redactText(value)
  if (typeof value === 'number' && redactText(String(value)) !== String(value)) return masked
  if (Array.isArray(value)) return value.map(item => sanitizeSandboxJson(item, redactText))
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [
    redactText(key),
    secretFields.test(key.replace(/[^a-z0-9]/gi, '')) ? masked : sanitizeSandboxJson(item, redactText),
  ]))
}

export async function readSandboxExamples(
  credentials: Credentials | undefined,
  fetcher: typeof fetch = globalThis.fetch,
  now: () => number = Date.now,
  wait: (ms: number) => Promise<void> = delay,
): Promise<SandboxExamplesResult> {
  if (!credentials) return { error: 'not_configured' }
  const date = now()
  const session = await getSandboxAccessToken(credentials, fetcher, () => date)
  if (!session) return { error: 'authentication' }
  const bodies = exampleSearchBodies(date)
  const secrets = [credentials.clientCd, credentials.secret, credentials.serviceAccountId, session.accessToken, session.secretSign]
    .sort((left, right) => right.length - left.length)
  const redactText = (value: string) => secrets.reduce(
    (text, secret) => text.replaceAll(secret, () => masked),
    value.replace(/\bBearer\s+[^\s"'<>]+/gi, masked),
  )
  const headers = { Authorization: `Bearer ${session.accessToken}`, 'X-Svc-Acnt-Id': credentials.serviceAccountId }
  let rateLimitRetryAvailable = true

  async function readExample({ id, method, path }: typeof sandboxExamples[number]): Promise<SandboxExampleResult> {
    const request = () => fetcher(`${sandboxOrigin}/v3/sb${path}`, {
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
      const data = sanitizeSandboxJson(await upstream.json() as JsonValue, redactText)
      return {
        id, status: upstream.status, data,
        ...(!upstream.ok || record(data)?.success === false ? { error: 'lookup' } : {}),
      }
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

function writeResult(res: ServerResponse, status: number, result: SandboxProductResult | SandboxExamplesResult) {
  if (res.destroyed) return
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  res.end(JSON.stringify(result))
}

export function sandboxProductMiddleware(load: () => Credentials | undefined, protocol: 'http' | 'https', fetcher?: typeof fetch) {
  let pending = false
  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const path = req.url?.split('?', 1)[0]
    if (path !== sandboxProductPath && path !== sandboxExamplesPath) return next()
    const { host, origin, 'sec-fetch-site': fetchSite, 'content-length': length, 'transfer-encoding': encoding } = req.headers
    if (!allowedAddresses.has(req.socket.remoteAddress ?? '')
      || !host || !/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host)
      || origin !== `${protocol}://${host}` || fetchSite !== 'same-origin') {
      return writeResult(res, 403, errorResult('unavailable'))
    }
    if (req.method !== 'POST' || req.url !== path || encoding || (length && length !== '0')) {
      return writeResult(res, 405, errorResult('unavailable'))
    }
    if (pending) return writeResult(res, 409, errorResult('busy'))
    pending = true
    try {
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
      const middleware = sandboxProductMiddleware(() => readSandboxCredentials(server.config.root), protocol)
      server.middlewares.use((req, res, next) => {
        void middleware(req, res, next)
      })
    },
  }
}

import { readFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { isAbsolute, resolve } from 'node:path'
import { parseEnv } from 'node:util'
import { hash } from 'bcryptjs'
import type { Plugin } from 'vite'
import {
  exampleProductCode,
  sandboxProductPath,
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

export async function readSandboxProduct(
  credentials: Credentials | undefined,
  fetcher: typeof fetch = globalThis.fetch,
  now: () => number = Date.now,
): Promise<SandboxProductResult> {
  if (!credentials) return errorResult('not_configured')
  const { clientCd, secret, serviceAccountId } = credentials
  let accessToken: string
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
    if (!tokenResponse.ok) return errorResult('authentication')
    const token = record(await tokenResponse.json())?.access_token
    if (typeof token !== 'string' || !token.trim()) return errorResult('authentication')
    accessToken = token
  } catch {
    return errorResult('authentication')
  }

  try {
    const productResponse = await fetcher(`${sandboxOrigin}/v3/sb/product?productCode=${exampleProductCode}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}`, 'X-Svc-Acnt-Id': serviceAccountId },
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

function writeResult(res: ServerResponse, status: number, result: SandboxProductResult) {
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
    if (path !== sandboxProductPath) return next()
    const { host, origin, 'sec-fetch-site': fetchSite, 'content-length': length, 'transfer-encoding': encoding } = req.headers
    if (!allowedAddresses.has(req.socket.remoteAddress ?? '')
      || !host || !/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host)
      || origin !== `${protocol}://${host}` || fetchSite !== 'same-origin') {
      return writeResult(res, 403, errorResult('unavailable'))
    }
    if (req.method !== 'POST' || req.url !== sandboxProductPath || encoding || (length && length !== '0')) {
      return writeResult(res, 405, errorResult('unavailable'))
    }
    if (pending) return writeResult(res, 409, errorResult('busy'))
    pending = true
    try {
      const result = await readSandboxProduct(load(), fetcher)
      writeResult(res, 'product' in result ? 200 : result.error === 'not_configured' ? 503 : 502, result)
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

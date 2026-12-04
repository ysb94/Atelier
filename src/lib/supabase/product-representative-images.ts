import { useEffect, useState } from 'react'
import { useAuth } from './auth'
import { getSupabase } from './client'

export const PRODUCT_REPRESENTATIVE_IMAGE_BUCKET = 'product-representative-images'
const prefix = `storage://${PRODUCT_REPRESENTATIVE_IMAGE_BUCKET}/`
const uuid = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}'
const objectPath = new RegExp(`^${uuid}/(?:draft|style)/${uuid}/${uuid}/[0-9a-f]{64}\\.webp$`, 'i')
const signedSeconds = 300
const renewBeforeMs = 30_000
const failureMs = 15_000
const requestTimeoutMs = 12_000
const batchSize = 100
const cacheLimit = 2000

export function productRepresentativeImagePath(source: string | null | undefined): string | null {
  const trimmed = source?.trim()
  const path = trimmed?.startsWith(prefix) ? trimmed.slice(prefix.length) : trimmed
  return path && objectPath.test(path) ? path : null
}

export function productRepresentativeImageMarker(path: string | null | undefined): string | null {
  const parsed = productRepresentativeImagePath(path)
  return parsed ? `${prefix}${parsed}` : null
}

function ordinaryImageUrl(source: string | null | undefined): string | null {
  const value = source?.trim()
  return value && /^(https?:\/\/|data:image\/|blob:|\/(?!\/))/i.test(value) ? value : null
}

type SignedImage = { url: string | null; expiresAt: number }
type PendingImage = { resolve: (entry: SignedImage) => void; promise: Promise<SignedImage> }
const cache = new Map<string, SignedImage>()
const pending = new Map<string, Map<string, PendingImage>>()
const cacheKey = (accountId: string, path: string) => `${accountId}:${path}`

function cacheImage(accountId: string, path: string, entry: SignedImage) {
  const key = cacheKey(accountId, path)
  cache.delete(key)
  cache.set(key, entry)
  if (cache.size > cacheLimit) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
}

async function signBatch(accountId: string, entries: [string, PendingImage][]) {
  const startedAt = Date.now()
  const signed = new Map<string, string>()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const deadline = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), requestTimeoutMs) })
    const request = async () => {
      const client = getSupabase()
      const { data: { session }, error: authError } = await client.auth.getSession()
      if (authError || session?.user.id !== accountId || Date.now() - startedAt >= requestTimeoutMs) return null
      const { data, error } = await client.storage.from(PRODUCT_REPRESENTATIVE_IMAGE_BUCKET)
        .setHeader('Authorization', `Bearer ${session.access_token}`)
        .createSignedUrls(entries.map(([path]) => path), signedSeconds)
      return error ? null : data
    }
    for (const result of await Promise.race([request(), deadline]) ?? []) {
      if (result.path && !result.error && result.signedUrl) signed.set(result.path, result.signedUrl)
    }
  } catch {
    // Existing image addresses can still be displayed while Storage is unavailable.
  } finally {
    clearTimeout(timer)
    const accountPending = pending.get(accountId)
    for (const [path, request] of entries) {
      const url = signed.get(path) ?? null
      const entry = { url, expiresAt: url ? startedAt + signedSeconds * 1000 : Date.now() + failureMs }
      if (accountPending?.get(path) === request) accountPending.delete(path)
      cacheImage(accountId, path, entry)
      request.resolve(entry)
    }
    if (accountPending?.size === 0) pending.delete(accountId)
  }
}

const scheduled = new Map<string, [string, PendingImage][]>()
function requestSignedImage(accountId: string, path: string, renew = false): Promise<SignedImage> {
  const cached = cache.get(cacheKey(accountId, path))
  const now = Date.now()
  if (cached && cached.expiresAt > now && (!cached.url || !renew && cached.expiresAt - renewBeforeMs > now)) {
    return Promise.resolve(cached)
  }
  let accountPending = pending.get(accountId)
  if (!accountPending) pending.set(accountId, accountPending = new Map())
  const existing = accountPending.get(path)
  if (existing) return existing.promise
  let resolve!: PendingImage['resolve']
  const promise = new Promise<SignedImage>(complete => { resolve = complete })
  const request = { resolve, promise }
  accountPending.set(path, request)
  const queue = scheduled.get(accountId)
  if (queue) queue.push([path, request])
  else {
    const batch: [string, PendingImage][] = [[path, request]]
    scheduled.set(accountId, batch)
    setTimeout(() => {
      scheduled.delete(accountId)
      for (let offset = 0; offset < batch.length; offset += batchSize) {
        void signBatch(accountId, batch.slice(offset, offset + batchSize))
      }
    }, 0)
  }
  return promise
}

export async function resolveProductRepresentativeUrl(source: string | null | undefined, accountId?: string): Promise<string | null> {
  const path = productRepresentativeImagePath(source)
  if (!path) return ordinaryImageUrl(source)
  if (!accountId) return null
  return (await requestSignedImage(accountId, path)).url
}

export function useProductRepresentativeImage(source: string | null | undefined): { url: string | null; pending: boolean } {
  const { ready, session } = useAuth()
  const accountId = session?.user.id
  const path = productRepresentativeImagePath(source)
  const key = path && accountId ? cacheKey(accountId, path) : null
  const [loaded, setLoaded] = useState<{ key: string; entry: SignedImage }>()

  useEffect(() => {
    if (!key || !accountId || !path) return
    const requestKey = key
    const request = (renew: boolean) => requestSignedImage(accountId, path, renew)
    let active = true
    let timer: ReturnType<typeof setTimeout> | undefined
    async function update(renew = false) {
      const entry = await request(renew)
      if (!active) return
      // A failed refresh may keep a still valid URL until its expiry.
      setLoaded(current => entry.url || current?.key !== requestKey || current.entry.expiresAt <= Date.now()
        ? { key: requestKey, entry } : current)
      if (entry.url) timer = setTimeout(() => { void update(true) }, Math.max(0, entry.expiresAt - renewBeforeMs - Date.now()))
      else if (renew) timer = setTimeout(() => setLoaded(current => current?.key === requestKey ? { key: requestKey, entry } : current), renewBeforeMs)
    }
    void update()
    return () => { active = false; clearTimeout(timer) }
  }, [accountId, key, path])

  if (!path) return { url: ordinaryImageUrl(source), pending: false }
  if (!key) return { url: null, pending: !ready }
  const cached = cache.get(key)
  const now = Date.now()
  const entry = loaded?.key === key ? loaded.entry : cached && cached.expiresAt > now ? cached : undefined
  return { url: entry && entry.expiresAt > now ? entry.url : null, pending: !entry }
}

export function useProductRepresentativeUrl(source: string | null | undefined): string | null {
  return useProductRepresentativeImage(source).url
}

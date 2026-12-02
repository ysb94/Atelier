import {
  assertKeyAllowedForBrand,
  filterItemsForBrand,
  topLevelFolderNameError,
} from '@/lib/design/file-manager-brand'
import { UPLOAD_WORKER_BASE } from './file-manager-config'
import type { HistoryLogEntry, ServerFileItem, UploadConflictResult } from './types'
import {
  buildEmbedKeyForUpload,
  buildUploadUrl,
  buildWorkerAssetUrl,
  getItemStorageKey,
  getListWorkerBase,
  getUploadJobKey,
  isVideoFileName,
} from './file-manager-utils'

export type ServerFileListScope = { workerBase: string; brandSlug: string; accessKey: string }

type ServerFileListEntry = {
  workerBase: string
  type: string
  refresh: boolean
  controller: AbortController
  pending?: Promise<ServerFileItem[]>
  items?: ServerFileItem[]
}

const serverListCache = new Map<string, ServerFileListEntry>()

function listKey(type: string, scope: ServerFileListScope) {
  return JSON.stringify([scope.workerBase, scope.brandSlug, scope.accessKey, type])
}

export async function apiRequest<T = unknown>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const response = await fetch(`${UPLOAD_WORKER_BASE}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  })
  let data: T | { error?: string } | null = null
  try {
    data = (await response.json()) as T
  } catch {
    // 빈 응답은 허용한다.
  }
  if (!response.ok) {
    const message =
      data && typeof data === 'object' && 'error' in data
        ? String(data.error)
        : `HTTP ${response.status}`
    throw new Error(message)
  }
  return data as T
}

export function apiDelete(key: string, brandSlug?: string | null): Promise<unknown> {
  assertKeyAllowedForBrand(key, brandSlug)
  const encodedKey = String(key)
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/')
  return apiRequest(`/${encodedKey}`, { method: 'DELETE' })
}

export function apiMove(
  from: string,
  to: string,
  brandSlug?: string | null,
): Promise<unknown> {
  assertKeyAllowedForBrand(from, brandSlug)
  assertKeyAllowedForBrand(to, brandSlug)
  return apiRequest('/move', {
    method: 'POST',
    body: JSON.stringify({ from, to }),
  })
}

export function apiMkdir(path: string, brandSlug?: string | null): Promise<unknown> {
  assertKeyAllowedForBrand(path, brandSlug)
  return apiRequest('/mkdir', {
    method: 'POST',
    body: JSON.stringify({ path }),
  })
}

export function apiRmdir(prefix: string, brandSlug?: string | null): Promise<unknown> {
  assertKeyAllowedForBrand(prefix, brandSlug)
  return apiRequest('/rmdir', {
    method: 'POST',
    body: JSON.stringify({ prefix }),
  })
}

export function apiMvdir(
  from: string,
  to: string,
  brandSlug?: string | null,
): Promise<unknown> {
  assertKeyAllowedForBrand(from, brandSlug)
  assertKeyAllowedForBrand(to, brandSlug)
  return apiRequest('/mvdir', {
    method: 'POST',
    body: JSON.stringify({ from, to }),
  })
}

export async function fetchTopLevelFolders(workerBase = getListWorkerBase()): Promise<string[]> {
  const response = await fetch(`${workerBase}/folders`)
  if (response.status === 404 || response.status === 405) {
    throw new Error('FOLDERS_API_NOT_READY')
  }
  if (!response.ok) throw new Error(`HTTP_${response.status}`)
  const data = (await response.json()) as { folders?: unknown }
  if (!Array.isArray(data?.folders)) throw new Error('INVALID_RESPONSE')
  return data.folders.filter((folder): folder is string => typeof folder === 'string')
}

export async function fetchServerFiles(
  type: string,
  scope: ServerFileListScope,
  refresh = false,
): Promise<ServerFileItem[]> {
  const nameError = topLevelFolderNameError(type)
  if (nameError) throw new Error(nameError)
  assertKeyAllowedForBrand(type, scope.brandSlug)
  const key = listKey(type, scope)
  const previous = serverListCache.get(key)
  if (previous?.pending && (!refresh || previous.refresh)) return previous.pending
  if (!refresh && previous?.items) return previous.items
  previous?.controller.abort()

  const controller = new AbortController()
  const entry: ServerFileListEntry = { workerBase: scope.workerBase, type, refresh, controller }
  serverListCache.set(key, entry)
  entry.pending = (async () => {
    try {
      const response = await fetch(`${scope.workerBase}/list?type=${encodeURIComponent(type)}`, { signal: controller.signal, cache: 'no-cache' })
      if (response.status === 404 || response.status === 405) throw new Error('LIST_API_NOT_READY')
      if (!response.ok) throw new Error(`HTTP_${response.status}`)
      const data = (await response.json()) as { items?: unknown }
      if (!Array.isArray(data?.items)) throw new Error('INVALID_RESPONSE')
      controller.signal.throwIfAborted()
      const items = filterItemsForBrand(data.items as ServerFileItem[], type, scope.brandSlug)
      entry.items = items
      return items
    } finally {
      entry.pending = undefined
      if (!entry.items && serverListCache.get(key) === entry) serverListCache.delete(key)
    }
  })()
  return entry.pending
}

function getCachedServerList(type: string, scope: ServerFileListScope) {
  return serverListCache.get(listKey(type, scope))?.items
}

export function invalidateServerListCache(workerBase: string, type?: string): void {
  for (const [key, entry] of serverListCache) {
    if (entry.workerBase !== workerBase || (type && entry.type !== type)) continue
    serverListCache.delete(key)
    entry.controller.abort()
  }
}

function lookupEmbedExistsInCache(embedKey: string, scope: ServerFileListScope): boolean | null {
  const items = getCachedServerList('embed', scope)
  if (!items) return null
  const embedName = embedKey.startsWith('embed/')
    ? embedKey.slice('embed/'.length)
    : embedKey
  return items.some((item) => {
    const key = item.key || `embed/${item.name || ''}`
    return key === embedKey || item.name === embedName
  })
}

async function checkEmbedExists(embedKey: string, scope: ServerFileListScope): Promise<boolean> {
  if (lookupEmbedExistsInCache(embedKey, scope) === true) return true
  try {
    return (await fetch(buildWorkerAssetUrl(embedKey), { method: 'HEAD' })).ok
  } catch {
    return false
  }
}

function lookupExistsInListCache(
  targetPath: string,
  fileName: string,
  scope: ServerFileListScope,
): boolean | null {
  const type = targetPath.split('/')[0]
  if (!type) return null
  const items = getCachedServerList(type, scope)
  if (!items) return null
  const storageKey = `${targetPath}/${fileName}`
  return items.some((item) => getItemStorageKey(item, type) === storageKey)
}

async function checkUploadExists(
  targetPath: string,
  fileName: string,
  scope: ServerFileListScope,
): Promise<boolean> {
  if (lookupExistsInListCache(targetPath, fileName, scope) === true) return true
  try {
    return (await fetch(buildUploadUrl(targetPath, fileName), { method: 'HEAD' })).ok
  } catch {
    return false
  }
}

export async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  mapper: (item: T, index: number) => Promise<R> | R,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let nextIndex = 0
  async function worker(): Promise<void> {
    while (nextIndex < items.length) {
      const index = nextIndex++
      results[index] = await mapper(items[index], index)
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(Math.max(1, limit), items.length) }, worker),
  )
  return results
}

async function classifyUploadConflict(
  job: { targetPath: string; file: File },
  scope: ServerFileListScope,
): Promise<'file' | 'embed' | 'none'> {
  if (await checkUploadExists(job.targetPath, job.file.name, scope)) return 'file'
  if (!isVideoFileName(job.file.name)) return 'none'
  const embedKey = buildEmbedKeyForUpload(job.targetPath, job.file.name)
  return embedKey && (await checkEmbedExists(embedKey, scope)) ? 'embed' : 'none'
}

export async function findUploadConflicts<T extends { targetPath: string; file: File }>(
  jobs: T[],
  scope: ServerFileListScope,
): Promise<UploadConflictResult<T>> {
  const conflicts = await mapWithConcurrency(jobs, 20, (job) => classifyUploadConflict(job, scope))
  return {
    fileDuplicates: jobs.filter((_, index) => conflicts[index] === 'file'),
    embedDuplicates: jobs.filter((_, index) => conflicts[index] === 'embed'),
    duplicateKeys: new Set(
      jobs
        .filter((_, index) => conflicts[index] !== 'none')
        .map(getUploadJobKey),
    ),
  }
}

export async function fetchLogMonths(): Promise<string[]> {
  const response = await fetch(`${UPLOAD_WORKER_BASE}/logs/months`)
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const data = (await response.json()) as { months?: unknown }
  return Array.isArray(data.months)
    ? data.months.filter((month): month is string => typeof month === 'string')
    : []
}

export async function fetchLogMonth(month: string): Promise<HistoryLogEntry[]> {
  const response = await fetch(
    `${UPLOAD_WORKER_BASE}/logs?month=${encodeURIComponent(month)}`,
  )
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const data = (await response.json()) as { entries?: unknown }
  return Array.isArray(data.entries) ? (data.entries as HistoryLogEntry[]) : []
}

export function uploadFilePut(
  file: File,
  targetPath: string,
  forceOverwrite = false,
  brandSlug?: string | null,
): Promise<Response> {
  assertKeyAllowedForBrand(`${targetPath}/${file.name}`, brandSlug)
  return fetch(buildUploadUrl(targetPath, file.name, forceOverwrite), {
    method: 'PUT',
    headers: { 'Content-Type': file.type || 'application/octet-stream' },
    body: file,
  })
}

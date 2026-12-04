import { diagnosticOperation, tracedQuery, type DiagnosticContext } from '@/lib/diagnostics/workflow-trace'
import { getSupabase } from '@/lib/supabase/client'
import {
  applyShipmentDocumentAction, compactLegacyShipmentLabelImages, createShipmentDocument, isLegacyExampleShipmentDocument,
  type ShipmentDocument, type ShipmentDocumentAction, type ShipmentStorageScope,
} from './china-shipment-documents'

const DATABASE = 'atelier-china-shipment-documents'
const STORE = 'documents'
const SCOPE_INDEX = 'scope'
const MAX_SHIPMENT_DOCUMENT_BYTES = 32 * 1024 * 1024

type StoredShipment = ShipmentStorageScope & { fileId: string; document: ShipmentDocument }
type ShipmentListFields = Pick<ShipmentDocument,
  'fileId' | 'shipmentRegion' | 'shippedOn' | 'createdOn' | 'updatedAt' | 'finalizedAt' | 'pendingLabelChange'>
export type ShipmentDocumentSummary = ShipmentListFields & { boxCount: number }
type WatchGroup = { listeners: Set<() => void>; channel: BroadcastChannel | undefined }
const watchers = new Map<string, WatchGroup>()

export class ShipmentRevisionConflictError extends Error {
  constructor() {
    super('다른 기기나 탭에서 납품서가 변경되었습니다. 다시 불러온 뒤 시도해 주세요.')
    this.name = 'ShipmentRevisionConflictError'
  }
}

function scopeKey(scope: ShipmentStorageScope): [string, string] {
  if (!scope?.companyId?.trim() || !scope.accountId?.trim()) throw new Error('납품서를 열려면 회사와 로그인 계정을 확인해 주세요.')
  return [scope.companyId, scope.accountId]
}

function shipmentKey(scope: ShipmentStorageScope, fileId: string): [string, string, string] {
  if (!fileId?.trim()) throw new Error('납품서 번호를 확인해 주세요.')
  return [...scopeKey(scope), fileId]
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('이 브라우저에서 납품서 저장소를 사용할 수 없습니다.'))
      return
    }
    const request = indexedDB.open(DATABASE, 1)
    let blocked = false
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(STORE, { keyPath: ['companyId', 'accountId', 'fileId'] })
      store.createIndex(SCOPE_INDEX, ['companyId', 'accountId'])
    }
    request.onsuccess = () => {
      if (blocked) request.result.close()
      else resolve(request.result)
    }
    request.onerror = () => reject(new Error('이 브라우저의 납품서 저장소를 열 수 없습니다.'))
    request.onblocked = () => {
      blocked = true
      reject(new Error('다른 탭이 납품서 저장소를 사용 중입니다. 탭을 닫고 다시 시도해 주세요.'))
    }
  })
}

async function readShipment<T>(
  makeRequest: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDatabase()
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(STORE, 'readonly')
      const request = makeRequest(transaction.objectStore(STORE))
      transaction.oncomplete = () => resolve(request.result)
      transaction.onabort = () => reject(new Error('저장된 납품서를 불러오지 못했습니다.'))
    })
  } finally {
    db.close()
  }
}

function serializeDocument(document: ShipmentDocument): string {
  return JSON.stringify(document, (_key, value: unknown) => {
    if (typeof value === 'bigint') return value.toString()
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a === b ? 0 : 1))
    }
    return value
  })
}

function exceedsDocumentLimit(json: string) {
  const bytes = new TextEncoder().encode(json).byteLength
  if (bytes > MAX_SHIPMENT_DOCUMENT_BYTES) return true
  if (bytes * 2 <= MAX_SHIPMENT_DOCUMENT_BYTES) return false
  // PostgreSQL jsonb::text adds a space after each structural colon and comma.
  let size = bytes
  let quoted = false
  for (let index = 0; index < json.length; index += 1) {
    const char = json[index]
    if (quoted && char === '\\') index += 1
    else if (char === '"') quoted = !quoted
    else if (!quoted && (char === ':' || char === ',') && ++size > MAX_SHIPMENT_DOCUMENT_BYTES) return true
  }
  return false
}

function invalidResponse(): Error {
  return new Error('서버에서 납품서 응답을 확인하지 못했습니다. 다시 조회해 주세요.')
}

function hasShipmentDetails(value: unknown): value is ShipmentListFields {
  if (!value || typeof value !== 'object') return false
  const row = value as Partial<ShipmentDocumentSummary>
  return [row.fileId, row.shipmentRegion, row.shippedOn, row.createdOn, row.updatedAt].every(field => typeof field === 'string' && field.length > 0)
    && (row.finalizedAt === null || typeof row.finalizedAt === 'string')
    && (row.pendingLabelChange === null || Boolean(row.pendingLabelChange && typeof row.pendingLabelChange === 'object'))
}

function decodeDocument(data: unknown, fileId: string): ShipmentDocument {
  if (!hasShipmentDetails(data) || data.fileId !== fileId) throw invalidResponse()
  const document = data as unknown as ShipmentDocument
  if (!Number.isSafeInteger(document.revision) || document.revision < 1 || !Array.isArray(document.draft?.lines)
    || !Array.isArray(document.draft.merges) || !Array.isArray(document.boxes) || !Array.isArray(document.history)) throw invalidResponse()
  const merges = document.draft.merges.map(group => {
    if (!Array.isArray(group)) throw invalidResponse()
    return group.map((ref: { productId?: unknown; packIndex?: unknown; offset?: unknown } | null) => {
      if (typeof ref?.productId !== 'string' || typeof ref.packIndex !== 'number' || !Number.isSafeInteger(ref.packIndex) || ref.packIndex < 0) {
        throw invalidResponse()
      }
      const { productId, packIndex, offset } = ref
      if ((typeof offset === 'string' && /^\d+$/.test(offset)) || (typeof offset === 'number' && Number.isSafeInteger(offset) && offset >= 0)) {
        return { productId, packIndex, offset: BigInt(offset) }
      }
      throw invalidResponse()
    })
  })
  return { ...document, draft: { ...document.draft, merges } }
}

type ShipmentRpc = 'list_china_shipment_documents' | 'get_china_shipment_document' | 'save_china_shipment_document'

async function shipmentRpc(scope: ShipmentStorageScope, name: ShipmentRpc, params: Record<string, unknown>, context: DiagnosticContext): Promise<unknown> {
  const db = getSupabase()
  const { data: { session }, error: sessionError } = await db.auth.getSession()
  if (sessionError || !session || session.user.id !== scope.accountId) throw new Error('같은 계정으로 다시 로그인해 주세요.')
  // Pin the verified account's token even if another tab switches the SDK session before send.
  const { data, error } = await tracedQuery(db.rpc(name, { p_company_id: scope.companyId, ...params })
    .setHeader('Authorization', `Bearer ${session.access_token}`), context)
  if (error?.code === 'PT409') throw new ShipmentRevisionConflictError()
  if (error) throw new Error(error.message || '서버에서 납품서를 처리하지 못했습니다.')
  return data
}

async function getRemote(scope: ShipmentStorageScope, fileId: string, context: DiagnosticContext) {
  const data = await shipmentRpc(scope, 'get_china_shipment_document', { p_file_id: fileId }, context)
  return data === null ? undefined : decodeDocument(data, fileId)
}

async function saveRemote(scope: ShipmentStorageScope, document: ShipmentDocument, expectedRevision: number, context: DiagnosticContext) {
  const payload = serializeDocument(document)
  if (exceedsDocumentLimit(payload)) {
    throw new Error('납품서 저장 크기가 32 MiB를 넘었습니다. 이번 발행은 상품 사진 용량을 줄이거나 새 출고 파일에서 나눠 진행해 주세요.')
  }
  const data = await shipmentRpc(scope, 'save_china_shipment_document', {
    p_file_id: document.fileId, p_expected_revision: expectedRevision, p_document: JSON.parse(payload),
  }, context)
  const saved = decodeDocument(data, document.fileId)
  if (saved.revision !== document.revision) throw invalidResponse()
  return saved
}

async function removeImportedLegacy(key: ReturnType<typeof shipmentKey>, confirmed: string) {
  const db = await openDatabase()
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE, 'readwrite')
      const store = transaction.objectStore(STORE)
      const read = store.get(key)
      read.onsuccess = () => {
        try {
          const latest = (read.result as StoredShipment | undefined)?.document
          if (latest && serializeDocument(latest) === confirmed) store.delete(key)
        } catch {
          transaction.abort()
        }
      }
      transaction.oncomplete = () => resolve()
      transaction.onabort = () => reject(new Error('이전 브라우저 납품서의 정리를 완료하지 못했습니다.'))
    })
  } finally {
    db.close()
  }
}

async function importLegacy(scope: ShipmentStorageScope, legacy: StoredShipment, server: ShipmentDocument | undefined, context: DiagnosticContext) {
  if (await isLegacyExampleShipmentDocument(legacy.document)) return server ?? legacy.document
  const original = serializeDocument(legacy.document)
  const candidate = exceedsDocumentLimit(original) ? compactLegacyShipmentLabelImages(legacy.document) : legacy.document
  if (!server) {
    try {
      server = await saveRemote(scope, candidate, 0, context)
    } catch (error) {
      if (!(error instanceof ShipmentRevisionConflictError)) throw error
      server = await getRemote(scope, legacy.fileId, context)
      if (!server) throw error
    }
  }
  const confirmed = serializeDocument(server)
  if (confirmed === (candidate === legacy.document ? original : serializeDocument(candidate))) {
    await removeImportedLegacy(shipmentKey(scope, legacy.fileId), original).catch(() => undefined)
  }
  return server
}

export async function getShipmentDocument(scope: ShipmentStorageScope, fileId: string): Promise<ShipmentDocument | undefined> {
  const key = shipmentKey(scope, fileId)
  return diagnosticOperation('app', 'china_shipment_document_get', async trace => {
    const [server, legacy] = await Promise.all([
      trace.run('get_server', context => getRemote(scope, fileId, context)),
      readShipment<StoredShipment | undefined>(store => store.get(key)).catch(() => undefined),
    ])
    return legacy ? trace.run('import_legacy', context => importLegacy(scope, legacy, server, context)) : server
  })
}

function summarizeDocument({ fileId, shipmentRegion, shippedOn, createdOn, updatedAt, finalizedAt, pendingLabelChange, boxes }: ShipmentDocument): ShipmentDocumentSummary {
  return { fileId, shipmentRegion, shippedOn, createdOn, updatedAt, finalizedAt, pendingLabelChange, boxCount: boxes.length }
}

export async function listShipmentDocuments(scope: ShipmentStorageScope): Promise<readonly ShipmentDocumentSummary[]> {
  const key = scopeKey(scope)
  return diagnosticOperation('app', 'china_shipment_document_list', async trace => {
    const [data, legacyRows] = await Promise.all([
      trace.run('list_server', context => shipmentRpc(scope, 'list_china_shipment_documents', {}, context)),
      readShipment<StoredShipment[]>(store => store.index(SCOPE_INDEX).getAll(key)).catch(() => []),
    ])
    if (!Array.isArray(data)) throw invalidResponse()
    const rows = new Map<string, ShipmentDocumentSummary>()
    for (const row of data) {
      if (!hasShipmentDetails(row) || !('boxCount' in row) || typeof row.boxCount !== 'number'
        || !Number.isSafeInteger(row.boxCount) || row.boxCount < 0) throw invalidResponse()
      rows.set(row.fileId, { ...row, boxCount: row.boxCount })
    }
    for (const legacy of legacyRows) {
      const document = await trace.run('import_legacy', async context => {
        const server = rows.has(legacy.fileId) ? await getRemote(scope, legacy.fileId, context) : undefined
        return importLegacy(scope, legacy, server, context)
      })
      rows.set(document.fileId, summarizeDocument(document))
    }
    return [...rows.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.fileId.localeCompare(b.fileId))
  })
}

export async function commitShipmentDocument(
  scope: ShipmentStorageScope, document: ShipmentDocument, action: ShipmentDocumentAction,
): Promise<ShipmentDocument> {
  shipmentKey(scope, document.fileId)
  if (!Number.isSafeInteger(document.revision) || document.revision < 0) {
    throw new ShipmentRevisionConflictError()
  }
  const result = await diagnosticOperation('app', 'china_shipment_document_commit', async trace => {
    const persisted = await trace.run('get_server', context => getRemote(scope, document.fileId, context))
    if ((persisted?.revision ?? 0) !== document.revision) throw new ShipmentRevisionConflictError()
    const next = applyShipmentDocumentAction(persisted ?? createShipmentDocument(document), document.draft, action, {
      at: new Date().toISOString(), newId: () => crypto.randomUUID(),
    })
    if (await isLegacyExampleShipmentDocument(next)) throw new Error('브라우저에 남은 예시 납품서는 읽기와 라벨 재출력만 할 수 있습니다.')
    return trace.run('save_server', context => saveRemote(scope, next, document.revision, context))
  })
  notifyShipmentChange(scope)
  return result
}

function openChannel(key: string): BroadcastChannel | undefined {
  try {
    return typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel('atelier:china-shipment-documents:' + key)
  } catch {
    return undefined
  }
}

function notifyListeners(group: WatchGroup | undefined) {
  group?.listeners.forEach(listener => queueMicrotask(() => {
    if (group.listeners.has(listener)) listener()
  }))
}

function notifyShipmentChange(scope: ShipmentStorageScope) {
  const key = JSON.stringify(scopeKey(scope))
  const group = watchers.get(key)
  notifyListeners(group)
  const channel = group?.channel ?? openChannel(key)
  try {
    channel?.postMessage('changed')
  } catch {
    // Other tabs can still reload the saved copy if cross-tab notification is unavailable.
  } finally {
    if (channel !== group?.channel) channel?.close()
  }
}

export function watchShipmentDocuments(scope: ShipmentStorageScope, listener: () => void): () => void {
  const key = JSON.stringify(scopeKey(scope))
  let group = watchers.get(key)
  if (!group) {
    const channel = openChannel(key)
    group = { listeners: new Set(), channel }
    watchers.set(key, group)
    if (channel) channel.onmessage = event => {
      if (event.data === 'changed') notifyListeners(watchers.get(key))
    }
  }
  const subscriber = () => listener()
  group.listeners.add(subscriber)
  return () => {
    group.listeners.delete(subscriber)
    if (!group.listeners.size && watchers.get(key) === group) {
      group.channel?.close()
      watchers.delete(key)
    }
  }
}

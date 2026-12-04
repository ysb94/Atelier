import {
  applyShipmentDocumentAction, createShipmentDocument,
  type ShipmentDocument, type ShipmentDocumentAction, type ShipmentStorageScope,
} from './china-shipment-documents'

const DATABASE = 'atelier-china-shipment-documents'
const STORE = 'documents'
const SCOPE_INDEX = 'scope'

type StoredShipment = ShipmentStorageScope & { fileId: string; document: ShipmentDocument }
type WatchGroup = { listeners: Set<() => void>; channel: BroadcastChannel | undefined }
const watchers = new Map<string, WatchGroup>()

export class ShipmentRevisionConflictError extends Error {
  constructor() {
    super('다른 탭에서 납품서가 변경되었습니다. 다시 불러온 뒤 시도해 주세요.')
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

export async function getShipmentDocument(scope: ShipmentStorageScope, fileId: string): Promise<ShipmentDocument | undefined> {
  const key = shipmentKey(scope, fileId)
  const record = await readShipment<StoredShipment | undefined>(store => store.get(key))
  return record?.document
}

export async function listShipmentDocuments(scope: ShipmentStorageScope): Promise<readonly ShipmentDocument[]> {
  const key = scopeKey(scope)
  const rows = await readShipment<StoredShipment[]>(store => store.index(SCOPE_INDEX).getAll(key))
  return rows.map(row => row.document)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.fileId.localeCompare(b.fileId))
}

export async function commitShipmentDocument(
  scope: ShipmentStorageScope, document: ShipmentDocument, action: ShipmentDocumentAction,
): Promise<ShipmentDocument> {
  const key = shipmentKey(scope, document.fileId)
  if (!Number.isSafeInteger(document.revision) || document.revision < 0) {
    throw new ShipmentRevisionConflictError()
  }
  const db = await openDatabase()
  let result: ShipmentDocument
  try {
    result = await new Promise<ShipmentDocument>((resolve, reject) => {
      const transaction = db.transaction(STORE, 'readwrite')
      const store = transaction.objectStore(STORE)
      const read = store.get(key)
      let next: ShipmentDocument
      let failure: unknown
      // Read, compare and put synchronously in this callback to keep one transaction active across tabs.
      read.onsuccess = () => {
        try {
          const persisted = (read.result as StoredShipment | undefined)?.document
          if ((persisted?.revision ?? 0) !== document.revision) throw new ShipmentRevisionConflictError()
          const current = persisted ?? createShipmentDocument(document)
          next = applyShipmentDocumentAction(current, document.draft, action, {
            at: new Date().toISOString(), newId: () => crypto.randomUUID(),
          })
          store.put({ companyId: key[0], accountId: key[1], fileId: key[2], document: next } satisfies StoredShipment)
        } catch (error) {
          failure = error
          transaction.abort()
        }
      }
      transaction.oncomplete = () => resolve(next)
      transaction.onabort = () => reject(failure ?? new Error('납품서를 저장하지 못했습니다. 브라우저의 저장 공간을 확인해 주세요.'))
    })
  } finally {
    db.close()
  }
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

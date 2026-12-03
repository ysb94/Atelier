import type { ChinaShipmentRegion } from './china-purchase-model'

const defaultRegions: readonly ChinaShipmentRegion[] = [
  { id: 'guangzhou', name: '광저우' },
  { id: 'yiwu', name: '이우' },
]

export function shipmentRegionDirectoryKey(localImportKey: string) {
  return `${localImportKey}:shipment-regions:v1`
}

export function readLocalShipmentRegions(key?: string): readonly ChinaShipmentRegion[] {
  if (!key) return defaultRegions
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(key) ?? 'null')
    if (Array.isArray(stored) && stored.every(region =>
      typeof region?.id === 'string' && region.id && typeof region.name === 'string' && region.name.trim())
      && new Set(stored.map(region => region.id)).size === stored.length) return stored
  } catch {
    // 기본 지역은 브라우저 저장소에 접근할 수 없는 경우에도 표시한다.
  }
  return defaultRegions
}

export function saveLocalShipmentRegions(key: string, regions: readonly ChinaShipmentRegion[]) {
  window.localStorage.setItem(key, JSON.stringify(regions))
}

export function normalizeShipmentRegionName(name: string) {
  return name.normalize('NFKC').trim().replace(/\s+/g, ' ')
}

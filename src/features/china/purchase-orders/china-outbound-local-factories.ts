export type OutboundFactory = { id: string; name: string }

const exampleFactories: readonly OutboundFactory[] = [
  { id: 'guangzhou-bags', name: '광저우 가방' },
  { id: 'guangzhou-wallets', name: '광저우 지갑' },
  { id: 'yiwu', name: '이우' },
  { id: 'seonbae', name: '선배' },
  { id: 'low', name: '로우' },
]

export function outboundFactoryDirectoryKey(localImportKey: string) {
  return `${localImportKey}:factory-directory:v1`
}

export function readOutboundFactories(key?: string): readonly OutboundFactory[] {
  if (!key) return exampleFactories
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(key) ?? 'null')
    if (Array.isArray(stored) && stored.every(factory =>
      typeof factory?.id === 'string' && factory.id && typeof factory.name === 'string' && factory.name.trim())
      && new Set(stored.map(factory => factory.id)).size === stored.length) return stored
  } catch {
    // The default factories remain available when the browser store cannot be read.
  }
  return exampleFactories
}

export function saveOutboundFactories(key: string, factories: readonly OutboundFactory[]) {
  window.localStorage.setItem(key, JSON.stringify(factories))
}

export function normalizeFactoryName(name: string) {
  return name.normalize('NFKC').trim().replace(/\s+/g, ' ')
}

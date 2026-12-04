import { useLayoutEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useWorkspaceTabActivity } from '@/components/layout/workspace-tab-activity'
import { usePagePreview } from '@/lib/company/page-preview-context'
import { sharedReadPolicy } from '@/lib/query/shared-read-policy'
import {
  chinaOutboundFactoriesKey, chinaOutboundPurchasePhotoKey, chinaOutboundPurchaseProductsKey, chinaOutboundWriteErrorCode,
  deleteChinaOutboundFactory, getChinaOutboundPurchasePhoto, listChinaOutboundFactories, listChinaOutboundPurchaseProducts,
  saveChinaOutboundFactory, saveChinaOutboundProductSettings,
  type ChinaOutboundEditor, type ChinaOutboundFactory, type ChinaOutboundPurchaseProduct,
} from '@/lib/supabase/china-outbound-purchases'
import { useAuth } from '@/lib/supabase/auth'
import { isMissingRpc } from '@/lib/supabase/map-error'
import type { ChinaPurchaseBrand, ChinaPurchaseData } from './china-purchase-model'

export function outboundBrandTone(code: string): ChinaPurchaseBrand['tone'] {
  switch (code.trim().toUpperCase()) {
    case 'M': case 'MAS': case 'ATELIER': case 'MASMARULEZ': return 'mas'
    case 'N': case 'NEE': case 'NEEORU': return 'nee'
    case 'V': case 'VOY': case 'VOYATTON': return 'voy'
    case 'KB': case 'KINKBLACK': return 'kb'
    default: return 'neutral'
  }
}

function toOutboundCatalog(rows: ChinaOutboundPurchaseProduct[]) {
  const brands = new Map<string, ChinaPurchaseBrand>()
  const products = rows.map(row => {
    const existing = brands.get(row.brandId)
    const code = existing?.code || row.brandCode?.trim() || ''
    const name = existing?.name || row.brandName?.trim() || ''
    brands.set(row.brandId, { id: row.brandId, code, name, tone: outboundBrandTone(code) })
    return {
      id: row.id, brandId: row.brandId, sku: row.sku, name: row.name ?? '', chineseName: row.chineseName?.trim() ?? '',
      imageUrl: row.imageUrl ?? undefined, photoAvailable: row.photoAvailable, lookupPending: row.lookupPending, rounds: [],
      representativeImagePath: row.representativeImagePath,
      boxQuantities: row.boxQuantities, factoryIds: row.factoryIds, settingsRevision: row.settingsRevision,
    }
  })
  return { brands: [...brands.values()], products, folders: [], requests: [] } satisfies ChinaPurchaseData
}

export function useChinaOutboundPurchasePhoto(productId: string, enabled: boolean) {
  const { profile, session } = useAuth()
  const active = useWorkspaceTabActivity()
  const preview = usePagePreview()
  const companyId = profile?.companyId ?? undefined
  const actorId = profile?.status === 'active' && session?.user.id === profile.id ? profile.id : undefined
  const canLoad = enabled && active && !preview?.active
    && Boolean(companyId && actorId && productId)
  const query = useQuery({
    ...sharedReadPolicy,
    queryKey: chinaOutboundPurchasePhotoKey(companyId, actorId, productId),
    queryFn: ({ signal }) => getChinaOutboundPurchasePhoto(productId, signal),
    enabled: canLoad,
  })
  return { data: canLoad ? query.data : undefined }
}

export function useChinaOutboundFactories(companyId: string | undefined, actorId: string | undefined, active: boolean) {
  return useQuery({
    ...sharedReadPolicy,
    queryKey: chinaOutboundFactoriesKey(companyId, actorId),
    queryFn: ({ signal }) => listChinaOutboundFactories(signal),
    enabled: active && Boolean(companyId && actorId),
  })
}

export function useChinaOutboundEditor(companyId: string | undefined, actorId: string | undefined, active: boolean): ChinaOutboundEditor | undefined {
  const cache = useQueryClient()
  const scope = active && companyId && actorId ? JSON.stringify([companyId, actorId]) : undefined
  const factoryKey = chinaOutboundFactoriesKey(companyId, actorId)
  const productKey = chinaOutboundPurchaseProductsKey(companyId, actorId)
  const factories = useChinaOutboundFactories(companyId, actorId, active)
  const [blockedScope, setBlockedScope] = useState<string>()
  const ready = scope && scope !== blockedScope && factories.isSuccess ? scope : undefined
  const currentScope = useRef<string | undefined>(undefined)
  const writes = useRef(new Set<string>())
  useLayoutEffect(() => {
    currentScope.current = ready
    return () => { currentScope.current = undefined }
  }, [ready])

  if (!ready || !factories.data) return undefined

  async function write<T>(key: string, action: () => Promise<T>) {
    if (!ready || currentScope.current !== ready) throw new Error('현재 계정에서 출고 정보를 저장할 수 없습니다.')
    const lock = ready + ':' + key
    if (writes.current.has(lock)) throw new Error('저장 중입니다. 완료 후 다시 확인해 주세요.')
    writes.current.add(lock)
    try {
      return await action()
    } catch (error) {
      const code = chinaOutboundWriteErrorCode(error)
      if (code === '42501' || code === 'PGRST301' || code === 'PGRST202' || code === '42883') {
        if (currentScope.current === ready) {
          currentScope.current = undefined
          setBlockedScope(ready)
        }
      }
      void cache.invalidateQueries({ queryKey: factoryKey, exact: true })
      void cache.invalidateQueries({ queryKey: productKey, exact: true })
      throw error
    } finally {
      writes.current.delete(lock)
    }
  }

  return {
    factories: factories.data,
    saveFactory: input => write('factory:' + input.id, async () => {
      const saved = await saveChinaOutboundFactory(input)
      await cache.cancelQueries({ queryKey: factoryKey, exact: true })
      cache.setQueryData<ChinaOutboundFactory[]>(factoryKey, (current = []) => {
        const found = current.some(factory => factory.id === saved.id)
        return found ? current.map(factory => factory.id === saved.id ? saved : factory) : [...current, saved]
      })
      void cache.invalidateQueries({ queryKey: factoryKey, exact: true })
    }),
    deleteFactory: input => write('factory:' + input.id, async () => {
      const deleted = await deleteChinaOutboundFactory(input)
      await cache.cancelQueries({ queryKey: factoryKey, exact: true })
      cache.setQueryData<ChinaOutboundFactory[]>(factoryKey, current => current?.filter(factory => factory.id !== deleted))
      void cache.invalidateQueries({ queryKey: factoryKey, exact: true })
    }),
    saveProduct: input => write('product:' + input.id, async () => {
      const saved = await saveChinaOutboundProductSettings(input)
      await cache.cancelQueries({ queryKey: productKey, exact: true })
      cache.setQueryData<ChinaOutboundPurchaseProduct[]>(productKey, current => current?.map(product =>
        product.id === saved.id ? { ...product, ...saved } : product))
      void cache.invalidateQueries({ queryKey: factoryKey, exact: true })
      return saved
    }),
  }
}

export function useChinaOutboundCatalog(companyId: string | undefined, actorId: string | undefined, active: boolean) {
  const enabled = active && Boolean(companyId && actorId)
  const query = useQuery({
    ...sharedReadPolicy,
    queryKey: chinaOutboundPurchaseProductsKey(companyId, actorId),
    queryFn: ({ signal }) => listChinaOutboundPurchaseProducts(signal),
    select: toOutboundCatalog,
    enabled,
  })
  const cause = (query.error as { cause?: { code?: string; message?: string } } | null)?.cause
  const error = enabled && query.isError
    ? isMissingRpc(cause) ? '출고 품목 조회 서버 연결 대기 중입니다.' : '출고 품목을 불러오지 못했습니다.'
    : undefined
  return {
    data: enabled ? query.data : undefined,
    loading: enabled && query.isPending,
    error,
  }
}

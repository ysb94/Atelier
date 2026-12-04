import { useQuery } from '@tanstack/react-query'
import { sharedReadPolicy } from '@/lib/query/shared-read-policy'
import {
  chinaShipmentPurchaseSourcesPrefix, listChinaShipmentPurchaseSources, type ChinaShipmentPurchaseSources,
} from '@/lib/supabase/china-outbound-purchases'
import { isMissingRpc } from '@/lib/supabase/map-error'
import { validPurchaseShippingDate, type ChinaPurchaseBrand, type ChinaPurchaseData } from './china-purchase-model'
import { outboundBrandTone } from './use-china-outbound-catalog'

export function toShipmentPurchases(input: ChinaShipmentPurchaseSources) {
  if (!input || !Array.isArray(input.products)
    || !Number.isSafeInteger(input.unavailableDispatchCount) || input.unavailableDispatchCount < 0) {
    throw new Error('서버에서 발주 수량을 확인하지 못했습니다.')
  }
  const brands = new Map<string, ChinaPurchaseBrand>()
  const products: ChinaPurchaseData['products'] = input.products.map((row: ChinaShipmentPurchaseSources['products'][number]) => {
    if (!row?.id || !row.brandId || !row.sku || !Array.isArray(row.rounds) || !row.rounds.length
      || row.rounds.some(round => !round?.id || !validPurchaseShippingDate(round.orderedOn)
        || !Number.isSafeInteger(round.number) || round.number < 1
        || !Number.isSafeInteger(round.orderedQuantity) || round.orderedQuantity <= 0)) {
      throw new Error('서버에서 발주 수량을 확인하지 못했습니다.')
    }
    const code = row.brandCode ?? ''
    brands.set(row.brandId, { id: row.brandId, code, name: row.brandName ?? '', tone: outboundBrandTone(code) })
    return {
      id: row.id, brandId: row.brandId, sku: row.sku, name: row.name ?? row.sku, imageUrl: row.imageUrl ?? undefined,
      factoryIds: row.factoryIds, boxQuantities: row.boxQuantities ?? undefined,
      rounds: row.rounds.map(round => ({ ...round, source: 'planning', receipts: [] })),
    }
  })
  const data: ChinaPurchaseData = { brands: [...brands.values()], products, folders: [], requests: [] }
  return { data, unavailableDispatchCount: input.unavailableDispatchCount }
}

export function useChinaShipmentRealPurchases(companyId: string, accountId: string, enabled: boolean) {
  const query = useQuery({
    ...sharedReadPolicy,
    queryKey: [...chinaShipmentPurchaseSourcesPrefix, companyId, accountId],
    queryFn: async ({ signal }) => toShipmentPurchases(await listChinaShipmentPurchaseSources(companyId, accountId, signal)),
    enabled,
    retry: false,
  })
  const missing = isMissingRpc((query.error as { cause?: { code?: string } } | null)?.cause)
  return { ...query, missing }
}

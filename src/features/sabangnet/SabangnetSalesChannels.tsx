import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useOptionalCompanyBrandScope } from '@/components/layout/company-brand-scope'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { validMallUrl } from '@/lib/codes/sabangnet-url-import'
import { sharedReadPolicy } from '@/lib/query/shared-read-policy'
import { useAuth } from '@/lib/supabase/auth'
import { listSabangnetProductMallUrls } from '@/lib/supabase/sabangnet-mall-urls'
import { isLiveProductCode, type LiveOrderChannels, type LiveProduct } from './live-product-contract'
import { SabangnetSendHistoryImport } from './SabangnetSendHistoryImport'
import { readSabangnetSendHistory, type SabangnetSendHistory, type SabangnetSendHistoryRow } from './send-history'

type SavedChannel = Awaited<ReturnType<typeof listSabangnetProductMallUrls>>[number]
type ChannelRow = { shopName: string; code: string; urls: Set<string>; saved: boolean; sent: boolean }

function nameKey(name: string) {
  return name.trim().normalize('NFC').toLowerCase()
}

function storeUrl(value: string) {
  const url = value.trim()
  return /^https?:\/\//i.test(url) && !/[\\\s]/.test(url) && validMallUrl(url) ? new URL(url).href : null
}

function mergeSavedChannels(savedRows: readonly SavedChannel[], sentRows: readonly SabangnetSendHistoryRow[]) {
  const channels = new Map<string, ChannelRow>()
  for (const source of [
    ...savedRows.map(row => ({ ...row, kind: 'saved' as const })),
    ...sentRows.map(row => ({ ...row, kind: 'sent' as const })),
  ]) {
    const shopName = source.shopName.trim()
    const code = source.mallProductCode.trim()
    const key = source.kind === 'saved' && (!shopName || !code) ? JSON.stringify(['saved', source.id]) : JSON.stringify([nameKey(shopName), code])
    const row = channels.get(key) ?? { shopName, code, urls: new Set<string>(), saved: false, sent: false }
    row[source.kind] = true
    if (source.kind === 'saved') {
      const url = storeUrl(source.url)
      if (url) row.urls.add(url)
    }
    channels.set(key, row)
  }
  return [...channels.entries()]
}

function orderDate(value: string) {
  return /^\d{8}$/.test(value) ? `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}` : null
}

function groupOrderChannels(rows: LiveOrderChannels['rows']) {
  const channels = new Map<string, { shopName: string; codes: Set<string> }>()
  for (const { shopName, mallProductCode } of rows) {
    const name = shopName.trim()
    const code = mallProductCode.trim()
    if (!name || !code) continue
    const key = nameKey(name)
    const channel = channels.get(key) ?? { shopName: name, codes: new Set<string>() }
    channel.codes.add(code)
    channels.set(key, channel)
  }
  return [...channels.entries()]
}

function OrderChannelCodes({ orders }: { orders?: LiveOrderChannels }) {
  const start = orders && orderDate(orders.startDate)
  const end = orders && orderDate(orders.endDate)
  const channels = groupOrderChannels(orders && orders.status !== 'unavailable' ? orders.rows : [])

  return <section className="space-y-2" aria-label="사방넷 주문 API 상품코드">
    {start && end && <p className="text-muted-foreground">주문 조회 기간 {start} ~ {end}</p>}
    {!orders && <p className="text-muted-foreground">주문 조회 결과 미반환</p>}
    {orders?.status === 'unavailable' && <p role="status" className="text-warning">주문 API 조회에 실패했습니다.</p>}
    {orders?.status === 'partial' && <p role="status" className="text-warning">
      {channels.length ? '부분 조회 · 확인된 업체 상품코드를 표시합니다.' : '부분 조회 · 확인된 업체 상품코드가 없습니다.'}
    </p>}
    {orders?.status === 'complete' && channels.length === 0 && (
      <p className="text-muted-foreground">해당 기간에 확인된 쇼핑몰 상품코드 0건</p>
    )}
    {channels.length > 0 && <div className="overflow-x-auto rounded-md border border-border">
      <table aria-label="주문 API에서 확인한 업체별 상품코드" className="w-full text-left text-sm">
        <thead className="bg-primary text-primary-foreground">
          <tr>
            <th scope="col" className="whitespace-nowrap px-3 py-2">쇼핑몰</th>
            <th scope="col" className="whitespace-nowrap px-3 py-2">쇼핑몰 상품코드</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {channels.map(([key, { shopName, codes }]) => <tr key={key}>
            <th scope="row" className="px-3 py-2 font-medium">{shopName}</th>
            <td className="px-3 py-2">
              <ul className="flex flex-wrap gap-x-4 gap-y-1">
                {[...codes].map(code => <li key={code} className="break-all tabular-nums">{code}</li>)}
              </ul>
            </td>
          </tr>)}
        </tbody>
      </table>
    </div>}
  </section>
}

export function SabangnetSalesChannels({ product, orders }: { product: LiveProduct; orders?: LiveOrderChannels }) {
  const { profile, session } = useAuth()
  const actor = session?.user.id
  const authenticated = Boolean(actor && profile?.id === actor && profile.status === 'active')
  const code = typeof product.productCode === 'string' ? product.productCode
    : typeof product.productCode === 'number' && Number.isSafeInteger(product.productCode) ? String(product.productCode) : ''
  return <SalesChannelResults key={JSON.stringify([actor, authenticated, code])}
    product={product} orders={orders} code={code} actor={authenticated ? actor : undefined} />
}

function SalesChannelResults({ product, orders, code, actor }: { product: LiveProduct; orders?: LiveOrderChannels; code: string; actor?: string }) {
  const brands = useOptionalCompanyBrandScope()
  const sendHistoryActor = import.meta.env.DEV && typeof window !== 'undefined'
    && ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname) && isLiveProductCode(code) ? actor : undefined
  const [historyState, setHistoryState] = useState<{ snapshot: SabangnetSendHistory | null; error: boolean }>(() => {
    try {
      return { snapshot: sendHistoryActor ? readSabangnetSendHistory(window.localStorage, sendHistoryActor, code) : null, error: false }
    } catch {
      return { snapshot: null, error: true }
    }
  })
  const history = historyState.snapshot
  const importedDate = history ? new Date(history.importedAt) : null
  const importedLabel = importedDate && Number.isFinite(importedDate.valueOf())
    ? new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'medium' }).format(importedDate) : null
  const brandName = typeof product.brandName === 'string' ? nameKey(product.brandName) : ''
  const matchingBrands = brandName ? brands?.brands.filter(brand => [brand.name, brand.nameKo].some(name => nameKey(name) === brandName)) ?? [] : []
  const brandId = matchingBrands.length === 1 ? matchingBrands[0].id : undefined
  const canRead = Boolean(actor && brandId && isLiveProductCode(code) && !brands?.loading && !brands?.error)
  const saved = useQuery({
    ...sharedReadPolicy,
    queryKey: ['sabangnet-product-mall-urls', actor, brandId, code],
    enabled: canRead,
    queryFn: ({ signal }) => listSabangnetProductMallUrls(brandId!, code, signal),
  })
  const savedReady = canRead && saved.isSuccess
  const rows = mergeSavedChannels(savedReady ? saved.data : [], history?.rows ?? [])

  return <Card>
    <CardHeader><CardTitle>주문 API 쇼핑몰 상품코드</CardTitle></CardHeader>
    <CardContent className="space-y-3 text-sm">
      <OrderChannelCodes orders={orders} />
      <details className="border-t border-border pt-3">
        <summary className="cursor-pointer font-semibold">Atelier 저장 링크와 수동 송신내역</summary>
        <section aria-label="Atelier 저장 링크와 수동 송신내역" className="mt-3 space-y-3">
          {sendHistoryActor && <SabangnetSendHistoryImport code={code} actor={sendHistoryActor} history={history}
            onSave={snapshot => setHistoryState({ snapshot, error: false })} />}
          {historyState.error && <p role="alert" className="text-danger">이 브라우저에 저장된 송신내역을 읽지 못했습니다.</p>}
          {brands?.loading ? <p role="status" className="text-muted-foreground">Atelier 브랜드를 확인하는 중입니다.</p>
            : brands?.error ? <p role="alert" className="text-danger">Atelier 브랜드를 불러오지 못해 저장 URL을 확인할 수 없습니다.</p>
            : !canRead ? <p className="text-muted-foreground">{matchingBrands.length > 1
              ? '같은 이름의 Atelier 브랜드가 여러 개라 저장 URL을 조회하지 않았습니다.'
              : !brandId ? '일치하는 읽기 가능한 Atelier 브랜드를 확인할 수 없어 저장 URL을 조회하지 않았습니다.'
                : '브랜드 권한 또는 상품번호를 확인할 수 없어 저장 URL을 조회하지 않았습니다.'}</p>
            : saved.isPending ? <p role="status" className="text-muted-foreground">Atelier에 저장된 판매채널을 불러오는 중입니다.</p>
            : saved.isError ? <div role="alert" className="flex flex-wrap items-center gap-2 text-danger">
              Atelier 저장 URL을 불러오지 못했습니다.
              <Button type="button" variant="outline" size="sm" onClick={() => void saved.refetch()}>다시 조회</Button>
            </div>
            : saved.data.length === 0 && <p className="text-muted-foreground">이 품번으로 Atelier에 저장된 판매채널이 없습니다.</p>}
          {rows.length > 0 && <div className="overflow-x-auto rounded-md border border-border">
            <table aria-label="저장 링크와 수동 송신내역 상품코드" className="w-full text-left text-sm">
              <thead className="bg-primary text-primary-foreground">
                <tr>{['판매채널', '상품코드', '상품 URL', '출처'].map(label => <th key={label} scope="col" className="whitespace-nowrap px-3 py-2">{label}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map(([key, row]) => <tr key={key}>
                  <td className="px-3 py-2">{row.shopName || '업체명 미등록'}</td>
                  <td className="break-all px-3 py-2">{row.code || '미등록'}</td>
                  <td className="space-y-1 px-3 py-2">{row.urls.size ? [...row.urls].map(url => (
                    <a key={url} href={url} target="_blank" rel="noopener noreferrer" className="block break-all text-primary underline underline-offset-2">{url}</a>
                  )) : <span className="text-muted-foreground">{row.saved ? '유효한 URL 없음' : savedReady ? '저장 URL 없음' : '미확인'}</span>}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">
                    {[row.saved && 'Atelier 저장', row.sent && '수동 송신내역'].filter(Boolean).join(' · ')}
                    {row.sent && importedLabel && <time className="block text-xs" dateTime={history?.importedAt}>{importedLabel} 가져옴</time>}
                  </td>
                </tr>)}
              </tbody>
            </table>
          </div>}
        </section>
      </details>
    </CardContent>
  </Card>
}

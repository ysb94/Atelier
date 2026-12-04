import { useLayoutEffect, useMemo, useRef } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ImageOff, Save } from 'lucide-react'
import { useWorkspaceTabActivity } from '@/components/layout/workspace-tab-activity'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { usePagePreview } from '@/lib/company/page-preview-context'
import { useRenderWatch } from '@/lib/diagnostics'
import { sharedReadPolicy } from '@/lib/query/shared-read-policy'
import { useAuth } from '@/lib/supabase/auth'
import { chinaShipmentPriceKey, listChinaShipmentUnitPrices, type ChinaShipmentPriceItem } from '@/lib/supabase/china-shipment-unit-prices'
import { ChinaPurchaseBrandMark } from './ChinaPurchaseBrandMark'
import { formatShipmentDeliveryPrice, type ShipmentDeliverySummary } from './china-shipment-delivery-summary'
import { validLabelImageUrl } from './china-shipment-documents'
import { useChinaPurchaseBrandLogos } from './use-china-purchase-brand-logos'
import { purchaseShortDate, type ChinaPurchaseBrand } from './china-purchase-model'
import './china-purchase-orders.css'
import './china-shipment-delivery-note.css'

const orderSlots = [1, 2, 3] as const
const productHeadings = ['No.', 'BRAND', 'Photo', '상품명', '단가', '총수량', 'BOX', '/BOX', 'Last box', 'Total price', '납품수량 확인']
const productWidths = [30, 52, 77, 145, 56, 65, 40, 48, 58, 78, 89]
const orderWidths = [76, 78, 86]
const quantityText = new Intl.NumberFormat('ko-KR')
const columnCount = productHeadings.length + orderSlots.length * orderWidths.length
const phases = [['issued', '발행 완료'], ['ready', '포장 완료 · 발행 전']] as const

export function ChinaShipmentDeliveryNote({ shipmentRegion, shippedOn, summary, brands, onBack }: {
  shipmentRegion: string
  shippedOn: string
  summary: ShipmentDeliverySummary
  brands: readonly ChinaPurchaseBrand[]
  onBack: () => void
}) {
  useRenderWatch('ChinaShipmentDeliveryNote')
  const active = useWorkspaceTabActivity()
  const brandLogos = useChinaPurchaseBrandLogos()
  const preview = usePagePreview()
  const { profile, session } = useAuth()
  const companyId = profile?.companyId ?? ''
  const accountId = profile?.status === 'active' && session?.user.id === profile.id ? profile.id : undefined
  const priceItems = useMemo(() => {
    const requests = new Map<string, ChinaShipmentPriceItem>()
    for (const group of Object.values(summary)) {
      for (const { brandId, sku } of group.rows) {
        if (brandId && sku) requests.set(chinaShipmentPriceKey(brandId, sku), { brandId, sku })
      }
    }
    return [...requests].sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0).map(([, item]) => item)
  }, [summary])
  const canLoadPrices = active && !preview?.active && Boolean(companyId && accountId && priceItems.length)
  const unitPrices = useQuery({
    ...sharedReadPolicy,
    queryKey: ['china-shipment-unit-prices', companyId, accountId, priceItems],
    queryFn: ({ signal }) => listChinaShipmentUnitPrices(companyId, priceItems, signal),
    enabled: canLoadPrices,
  })
  const pricePending = canLoadPrices && (unitPrices.isPending || unitPrices.isFetching)
  const priceError = canLoadPrices && !pricePending && unitPrices.isError
  const priceResult = canLoadPrices && !pricePending && unitPrices.isSuccess ? unitPrices.data : undefined
  const brandById = useMemo(() => new Map(brands.map(brand => [brand.id, brand])), [brands])
  const headingRef = useRef<HTMLHeadingElement>(null)
  const headingFocused = useRef(false)
  useLayoutEffect(() => {
    if (!active || headingFocused.current || !headingRef.current) return
    headingFocused.current = true
    headingRef.current?.focus()
  }, [active])
  const noteName = <>납품서 No_ <time dateTime={shippedOn}>{purchaseShortDate(shippedOn)}</time> [{shipmentRegion}]</>
  const totalBoxes = summary.issued.boxCount + summary.ready.boxCount
  const totalQuantity = summary.issued.quantity + summary.ready.quantity

  return <section className="china-po china-delivery-note" aria-label="납품서 미리보기">
    <header className="china-delivery-note__header">
      <span className="china-delivery-note__sample">납품서 미리보기</span>
      <div className="china-delivery-note__heading">
        <h1 ref={headingRef} tabIndex={-1}>{noteName}</h1>
        <div className="china-delivery-note__buttons">
          <Button type="button" size="sm" variant="outline" onClick={onBack}>출고작업</Button>
          <Button type="button" size="sm" variant="outline" disabled>한국으로 납품서 전송</Button>
        </div>
      </div>
      <div className="china-delivery-note__save">
        <Button type="button" size="sm" disabled><Save aria-hidden="true" />저장</Button>
        <span>{quantityText.format(summary.issued.boxCount)} BOX 발행 완료</span>
      </div>
    </header>

    <Card className="china-delivery-note__sheet">
      <div className="china-delivery-note__summary">
        <p>{noteName}</p>
        <p>Total : <strong>{quantityText.format(totalBoxes)} BOX</strong> <strong>{quantityText.format(totalQuantity)}ea</strong></p>
      </div>
      {priceError && <div className="china-delivery-note__price-error">
        <p role="alert">상품 데이터에서 중국 단가를 불러오지 못했습니다.</p>
        <Button type="button" size="sm" variant="outline" onClick={() => { void unitPrices.refetch() }}>다시 조회</Button>
      </div>}
      <div className="china-delivery-note__scroll" role="region" aria-label="납품서 시트 가로 스크롤" tabIndex={0}>
        <table className="china-delivery-note__table">
          <caption className="sr-only">브랜드별 납품 상품과 차수별 발주 수량</caption>
          <colgroup>{productWidths.map((width, index) => <col key={index} style={{ width }} />)}</colgroup>
          {orderSlots.map(slot => <colgroup key={slot}>{orderWidths.map(width => <col key={width} style={{ width }} />)}</colgroup>)}
          <thead>
            <tr>
              {productHeadings.map((label, index) => <th key={label} scope="col"
                className={index === productHeadings.length - 1
                  ? 'china-delivery-note__product-heading china-delivery-note__section-start'
                  : 'china-delivery-note__product-heading'}>{label}</th>)}
              {orderSlots.flatMap(slot => ['발주일', '미납품', '납품수량'].map((label, index) =>
                <th key={slot + label} scope="col" aria-label={slot + '차 ' + label}
                  className={index === 0 ? 'bg-neutral-600 text-white china-delivery-note__section-start' : 'bg-neutral-600 text-white'}>{label}</th>))}
            </tr>
          </thead>
          {phases.map(([phase, title]) => {
            const group = summary[phase]
            if (!group.rows.length) return null
            return <tbody key={phase} aria-label={title}>
              <tr><th scope="rowgroup" colSpan={columnCount} className="china-delivery-note__phase">
                {title} · {quantityText.format(group.boxCount)} BOX · {quantityText.format(group.quantity)}ea
              </th></tr>
              {group.rows.map((product, index) => {
                const { brandId, sku, name } = product
                const brand = brandId ? brandById.get(brandId) : undefined
                const priceKey = brandId && sku ? chinaShipmentPriceKey(brandId, sku) : undefined
                const price = priceKey ? priceResult?.prices.get(priceKey) : undefined
                const unavailable = Boolean(brandId && priceResult?.unavailableBrands.has(brandId))
                const needsPriceCheck = !priceKey || unavailable
                const missingPrice = Boolean(priceKey && priceResult && !unavailable && price === undefined)
                const priceText = price !== undefined ? formatShipmentDeliveryPrice(price)
                  : needsPriceCheck ? '확인 필요' : missingPrice ? '미등록' : pricePending ? '조회 중' : '—'
                const quantity = quantityText.format(product.quantity)
                const packTitle = [...product.packSizes].map(([size, count]) =>
                  `${quantityText.format(size)}개 × ${quantityText.format(count)}박스`).join(' · ')
                return <tr key={product.key}>
                  <td>{index + 1 + (phase === 'ready' ? summary.issued.rows.length : 0)}</td>
                  <td className="china-delivery-note__brand">
                    <ChinaPurchaseBrandMark brand={brand} logoUrl={brandId ? brandLogos.get(brandId) : undefined} />
                  </td>
                  <td><span className="china-delivery-note__photo">
                    <span className="china-delivery-note__thumb">
                      {validLabelImageUrl(product.imageUrl)
                        ? <img src={product.imageUrl} alt="" loading="lazy" />
                        : <ImageOff size={15} aria-hidden="true" />}
                    </span>
                    {sku ?? '—'}
                  </span></td>
                  <th scope="row" title={name} className="china-delivery-note__product-name">{name}</th>
                  <td className={missingPrice || needsPriceCheck ? 'china-delivery-note__number china-delivery-note__price-missing' : 'china-delivery-note__number'}>
                    {priceText}
                  </td>
                  <td className="china-delivery-note__number font-semibold text-blue-700 dark:text-blue-300">{quantity}</td>
                  <td className="china-delivery-note__number">{quantityText.format(product.boxCount)}</td>
                  <td className="china-delivery-note__number" title={packTitle}>
                    {product.perBox !== undefined ? quantityText.format(product.perBox) : '혼합'}
                  </td>
                  <td className="china-delivery-note__number">{product.lastBox !== undefined ? quantityText.format(product.lastBox) : '—'}</td>
                  <td className="china-delivery-note__number">{price === undefined ? '—' : formatShipmentDeliveryPrice(price, product.quantity)}</td>
                  <td className="china-delivery-note__quantity china-delivery-note__section-start">
                    <Input disabled size={1} className="text-blue-700 dark:text-blue-300" value={quantity}
                      aria-label={`${sku ?? name} 납품수량 확인`} />
                  </td>
                  {orderSlots.flatMap(slot => [
                    <td key={slot + '-date'} className="china-delivery-note__section-start china-delivery-note__date">—</td>,
                    <td key={slot + '-outstanding'} className="china-delivery-note__number china-delivery-note__outstanding">—</td>,
                    <td key={slot + '-delivered'} className="china-delivery-note__quantity">—</td>,
                  ])}
                </tr>
              })}
            </tbody>
          })}
          {!totalBoxes && <tbody><tr><td colSpan={columnCount} className="china-delivery-note__empty">포장 완료되거나 발행된 상품이 없습니다.</td></tr></tbody>}
        </table>
      </div>
    </Card>
  </section>
}

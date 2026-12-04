import { Fragment, useLayoutEffect, useMemo, useRef, useState } from 'react'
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
import {
  formatShipmentDeliveryPrice, orderShipmentDeliveryRows, shipmentDeliveryOrderRoundNumbers,
  shipmentDeliveryQuantityKey, shipmentDeliveryUnallocatedQuantities, shipmentKoreaDate, type ShipmentDeliverySummary,
} from './china-shipment-delivery-summary'
import { parseShipmentManualUnitPrice, validLabelImageUrl, type ShipmentDeliveryQuantities, type ShipmentManualUnitPrices } from './china-shipment-documents'
import { useChinaPurchaseBrands } from './use-china-purchase-brand-logos'
import { PURCHASE_OVERDUE_DAYS, purchaseElapsedDays, purchaseShortDate, validPurchaseShippingDate, type ChinaPurchaseBrand } from './china-purchase-model'
import './china-purchase-orders.css'
import './china-shipment-delivery-note.css'

const productHeadings = ['No.', 'BRAND', 'Photo', '상품명', '단가', '총수량', '/ BOX', 'BOX', 'Total price']
const productWidths = [28, 49, 92, 175, 48, 55, 48, 43, 82]
const quantityCheckWidth = 80
const orderWidths = [53, 56, 110]
const panelGapWidth = 8
const quantityText = new Intl.NumberFormat('ko-KR')
const quantityDifferenceText = new Intl.NumberFormat('ko-KR', { signDisplay: 'exceptZero' })
const editableUnitPriceText = new Intl.NumberFormat('en-US', { useGrouping: false, maximumSignificantDigits: 21 })
const fixedPanelsWidth = productWidths.reduce((total, width) => total + width, quantityCheckWidth + panelGapWidth)
const orderPanelWidth = orderWidths.reduce((total, width) => total + width, panelGapWidth)
const phases = [['issued', '발행 완료'], ['ready', '포장 완료 · 발행 전']] as const
type Panel = 'product' | 'confirmation' | 'order'

function panelEdges(index: number, columnCount: number, panel: Panel) {
  return {
    'data-panel': panel,
    'data-panel-start': index === 0 ? panel : undefined,
    'data-panel-end': index + 1 === columnCount ? panel : undefined,
  }
}

function PanelGap({ heading = false }: { heading?: boolean }) {
  const Cell = heading ? 'th' : 'td'
  return <Cell className="china-delivery-note__panel-gap" aria-hidden="true" />
}

function PanelPlaceholders({ orderSlots, className }: { orderSlots: readonly number[]; className?: string }) {
  return <>
    <PanelGap />
    <td className={className} {...panelEdges(0, 1, 'confirmation')} aria-hidden="true" />
    {orderSlots.map(slot => <Fragment key={slot}>
      <PanelGap />
      <td colSpan={orderWidths.length} className={className} {...panelEdges(0, 1, 'order')} aria-hidden="true" />
    </Fragment>)}
  </>
}

function DeliveryNoteColumns({ orderSlots }: { orderSlots: readonly number[] }) {
  return <>
    <colgroup>{productWidths.map((width, index) => <col key={index} style={{ width }} />)}</colgroup>
    <colgroup><col style={{ width: panelGapWidth }} /><col style={{ width: quantityCheckWidth }} /></colgroup>
    {orderSlots.map(slot => <colgroup key={slot}>
      <col style={{ width: panelGapWidth }} />
      {orderWidths.map(width => <col key={width} style={{ width }} />)}
    </colgroup>)}
  </>
}

export function ChinaShipmentDeliveryNote({
  shipmentRegion, shippedOn, summary, brands, initialDeliveryQuantities, initialManualUnitPrices,
  canEditManualPrices, saving, saveFeedback, onSaveManualPrices, onBack,
}: {
  shipmentRegion: string
  shippedOn: string
  summary: ShipmentDeliverySummary
  brands: readonly ChinaPurchaseBrand[]
  initialDeliveryQuantities: ShipmentDeliveryQuantities
  initialManualUnitPrices: ShipmentManualUnitPrices
  canEditManualPrices: boolean
  saving: boolean
  saveFeedback?: { message: string; error?: boolean }
  onSaveManualPrices: (prices: ShipmentManualUnitPrices, quantities: ShipmentDeliveryQuantities) => void
  onBack: (quantities: ShipmentDeliveryQuantities, manualPrices: ShipmentManualUnitPrices) => void
}) {
  useRenderWatch('ChinaShipmentDeliveryNote')
  const [deliveryQuantities, setDeliveryQuantities] = useState(initialDeliveryQuantities)
  const [manualPriceText, setManualPriceText] = useState(() => Object.fromEntries(
    Object.entries(initialManualUnitPrices).map(([key, price]) => [key, editableUnitPriceText.format(price)]),
  ))
  const [saveAttempted, setSaveAttempted] = useState(false)
  const manualPrices = useMemo(() => Object.fromEntries(Object.entries(manualPriceText).flatMap(([key, value]) => {
    const price = parseShipmentManualUnitPrice(value)
    return price === undefined ? [] : [[key, price] as const]
  })), [manualPriceText])
  const hasManualPrices = Object.values(summary).some(group => group.rows.some(row => row.manualPriceKey !== undefined))
  const hasOrderRounds = Object.values(summary).some(group => group.rows.some(row => row.orderRounds.size > 0))
  const active = useWorkspaceTabActivity()
  const companyBrands = useChinaPurchaseBrands()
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
  const orderSlots = useMemo(() => shipmentDeliveryOrderRoundNumbers(summary), [summary])
  const today = shipmentKoreaDate()
  const orderedRows = useMemo(() => ({
    issued: orderShipmentDeliveryRows(summary.issued.rows, companyBrands),
    ready: orderShipmentDeliveryRows(summary.ready.rows, companyBrands),
  }), [summary, companyBrands])
  const unallocated = useMemo(() => shipmentDeliveryUnallocatedQuantities(summary, deliveryQuantities), [summary, deliveryQuantities])
  const tableWidth = fixedPanelsWidth + orderSlots.length * orderPanelWidth

  return <section className="china-po china-delivery-note" aria-label="납품서 미리보기">
    <header className="china-delivery-note__header">
      <div className="china-delivery-note__heading">
        <h1 ref={headingRef} tabIndex={-1}>{noteName}</h1>
        <div className="china-delivery-note__buttons">
          <Button type="button" size="sm" variant="outline" disabled={saving}
            onClick={() => onBack(deliveryQuantities, manualPrices)}>출고작업</Button>
          <Button type="button" size="sm" variant="outline" className="text-primary" disabled>한국으로 납품서 전송</Button>
        </div>
      </div>
      <div className="china-delivery-note__save">
        <Button type="button" size="sm" disabled={!canEditManualPrices || (!hasManualPrices && !hasOrderRounds) || saving}
          onClick={() => {
            setSaveAttempted(true)
            onSaveManualPrices(manualPrices, deliveryQuantities)
          }}><Save aria-hidden="true" />{saving ? '저장 중' : '저장'}</Button>
        <span>{quantityText.format(summary.issued.boxCount)} BOX 발행 완료</span>
      </div>
    </header>

    <Card className="china-delivery-note__sheet">
      <div className="china-delivery-note__summary">
        <p>{noteName}</p>
        <p><span>Total :</span> <span><strong>{quantityText.format(totalBoxes)}</strong> BOX</span> <span><strong>{quantityText.format(totalQuantity)}</strong>ea</span></p>
      </div>
      {saveAttempted && saveFeedback && <p className="china-delivery-note__save-feedback"
        role={saveFeedback.error ? 'alert' : 'status'}>{saveFeedback.message}</p>}
      {priceError && <div className="china-delivery-note__price-error">
        <p role="alert">상품 데이터에서 중국 단가를 불러오지 못했습니다.</p>
        <Button type="button" size="sm" variant="outline" onClick={() => { void unitPrices.refetch() }}>다시 조회</Button>
      </div>}
      <div className="china-delivery-note__scroll" role="region" aria-label="납품서 시트 가로 스크롤" tabIndex={0}>
        <div className="china-delivery-note__canvas" style={{ width: tableWidth }}>
        <table className="china-delivery-note__table">
          <caption className="sr-only">브랜드별 납품 상품과 차수별 발주 수량</caption>
          <DeliveryNoteColumns orderSlots={orderSlots} />
          <thead>
            <tr>
              {productHeadings.map((label, index) => <th key={label} scope="col"
                {...panelEdges(index, productHeadings.length, 'product')} className="china-delivery-note__product-heading">{label}</th>)}
              <PanelGap heading />
              <th scope="col" {...panelEdges(0, 1, 'confirmation')} className="china-delivery-note__product-heading">납품수량 확인</th>
              {orderSlots.map(slot => <Fragment key={slot}>
                <PanelGap heading />
                {['발주일', '미납품', '납품수량'].map((label, index) => <th key={label} scope="col"
                  {...panelEdges(index, orderWidths.length, 'order')} className="china-delivery-note__order-heading"
                  aria-label={slot + '차 ' + label} title={index === 2 ? '이번 납품수량 직접 입력' : undefined}>
                  {index === 0 && <span className="china-delivery-note__order-number">{slot}차</span>}
                  {label}
                </th>)}
              </Fragment>)}
            </tr>
          </thead>
          {phases.map(([phase, title]) => {
            const group = summary[phase]
            if (!group.rows.length) return null
            return <tbody key={phase} aria-label={title}>
              {phase === 'ready' && <tr>
                <th scope="rowgroup" colSpan={productHeadings.length} {...panelEdges(0, 1, 'product')} className="china-delivery-note__phase">
                  {title} · {quantityText.format(group.boxCount)} BOX · {quantityText.format(group.quantity)}ea
                </th>
                <PanelPlaceholders orderSlots={orderSlots} className="china-delivery-note__phase" />
              </tr>}
              {orderedRows[phase].map(({ product, packs, separatesBrand }, index) => {
                const { brandId, sku, name, manualPriceKey } = product
                const brand = brandId ? brandById.get(brandId) : undefined
                const priceKey = brandId && sku ? chinaShipmentPriceKey(brandId, sku) : undefined
                const price = manualPriceKey ? manualPrices[manualPriceKey] : priceKey ? priceResult?.prices.get(priceKey) : undefined
                const priceLookupFailed = Boolean(priceKey && (priceError || (brandId && priceResult?.unavailableBrands.has(brandId))))
                const needsPriceCheck = !manualPriceKey && !priceKey
                const missingPrice = price === undefined && Boolean(manualPriceKey || (priceKey && priceResult && !priceLookupFailed))
                const priceIssue = needsPriceCheck || missingPrice || priceLookupFailed
                const priceText = price !== undefined ? formatShipmentDeliveryPrice(price)
                  : priceLookupFailed ? '조회 실패' : needsPriceCheck ? '확인 필요'
                    : missingPrice ? '미등록' : priceKey && pricePending ? '조회 중' : '—'
                const quantity = quantityText.format(product.quantity)
                const quantityLeft = unallocated[phase].get(product.key) ?? product.quantity
                const quantityIssue = product.orderRounds.size > 0 && quantityLeft !== 0n
                return <tr key={product.key} data-brand-start={separatesBrand || undefined}
                  data-needs-review={priceIssue || quantityIssue || undefined}>
                  <td data-panel-start="product">{index + 1 + (phase === 'ready' ? summary.issued.rows.length : 0)}</td>
                  <td className="china-delivery-note__brand">
                    <ChinaPurchaseBrandMark brand={brand} companyBrand={brandId ? companyBrands.get(brandId) : undefined} />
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
                  <td className={priceIssue ? 'china-delivery-note__number china-delivery-note__price-missing' : 'china-delivery-note__number'}>
                    {manualPriceKey && canEditManualPrices
                      ? <Input className="china-delivery-note__manual-price-input" inputMode="decimal" maxLength={32}
                        aria-label={`${name} 단가`} disabled={saving} value={manualPriceText[manualPriceKey] ?? ''}
                        onChange={event => {
                          const value = event.currentTarget.value
                          if (!value || parseShipmentManualUnitPrice(value) !== undefined) {
                            setManualPriceText(current => ({ ...current, [manualPriceKey]: value }))
                          }
                        }} />
                      : priceText}
                  </td>
                  <td className="china-delivery-note__number china-delivery-note__quantity-value">{quantity}</td>
                  <td className="china-delivery-note__number">
                    <div className="china-delivery-note__pack-values">
                      {packs.map(([size]) => <span key={String(size)}>{quantityText.format(size)}</span>)}
                    </div>
                  </td>
                  <td className="china-delivery-note__number">
                    <div className="china-delivery-note__pack-values">
                      {packs.map(([size, count]) => <span key={String(size)}>{quantityText.format(count)}</span>)}
                    </div>
                  </td>
                  <td data-panel-end="product" className="china-delivery-note__number">{price === undefined ? '—' : formatShipmentDeliveryPrice(price, product.quantity)}</td>
                  <PanelGap />
                  <td {...panelEdges(0, 1, 'confirmation')} className="china-delivery-note__quantity">
                    <Input disabled size={1} aria-invalid={quantityLeft < 0n || undefined}
                      className="china-delivery-note__quantity-value" value={quantityText.format(quantityLeft)}
                      aria-label={`${sku ?? name} 납품수량 확인`} />
                  </td>
                  {orderSlots.map(slot => {
                    const order = product.orderRounds.get(slot)
                    const quantityKey = shipmentDeliveryQuantityKey(product.key, slot)
                    const entered = deliveryQuantities[quantityKey] ?? ''
                    const difference = order && entered ? Number(entered) - order.remaining : undefined
                    const elapsed = order && validPurchaseShippingDate(order.orderedOn)
                      ? purchaseElapsedDays(order.orderedOn, today) : 0
                    return <Fragment key={slot}>
                      <PanelGap />
                      <td {...panelEdges(0, orderWidths.length, 'order')} className="china-delivery-note__date">
                        {order && <div className="china-delivery-note__order-date">
                          {elapsed > PURCHASE_OVERDUE_DAYS && <span className="china-delivery-note__order-elapsed"
                            title={`발주 후 ${quantityText.format(elapsed)}일 경과`}>+{quantityText.format(elapsed)}</span>}
                          <time dateTime={order.orderedOn}>{purchaseShortDate(order.orderedOn)}</time>
                        </div>}
                      </td>
                      <td {...panelEdges(1, orderWidths.length, 'order')} className="china-delivery-note__number china-delivery-note__outstanding">
                        {order && quantityText.format(order.remaining)}
                      </td>
                      <td {...panelEdges(2, orderWidths.length, 'order')} className="china-delivery-note__quantity">
                        {order && <div className="china-delivery-note__order-entry">
                          <Input className="china-delivery-note__order-input"
                            type="text" inputMode="numeric" pattern="[0-9]*" autoComplete="off"
                            disabled={!canEditManualPrices || saving}
                            aria-label={`${sku ?? name} ${slot}차 납품수량`}
                            title={`기존 누적 납품수량 ${quantityText.format(order.received)}개`}
                            value={entered}
                            onChange={event => {
                              const value = event.currentTarget.value
                              if (/^\d*$/.test(value) && Number.isSafeInteger(Number(value))) {
                                setDeliveryQuantities(current => ({ ...current, [quantityKey]: value }))
                              }
                            }} />
                          {difference !== undefined && difference !== 0 && <span className="china-delivery-note__order-difference"
                            data-surplus={difference > 0 || undefined} title="이번 납품수량과 미납품 수량의 차이">
                            {quantityDifferenceText.format(difference)}
                          </span>}
                        </div>}
                      </td>
                    </Fragment>
                  })}
                </tr>
              })}
            </tbody>
          })}
          {!totalBoxes && <tbody><tr>
            <td colSpan={productHeadings.length} {...panelEdges(0, 1, 'product')} className="china-delivery-note__empty">포장 완료되거나 발행된 상품이 없습니다.</td>
            <PanelPlaceholders orderSlots={orderSlots} />
          </tr></tbody>}
        </table>
        <table aria-hidden="true" className="china-delivery-note__table china-delivery-note__panel-tail">
          <DeliveryNoteColumns orderSlots={orderSlots} />
          <tbody><tr>
            {productHeadings.map((column, index) => <td key={column} {...panelEdges(index, productHeadings.length, 'product')} />)}
            <PanelGap />
            <td {...panelEdges(0, 1, 'confirmation')} />
            {orderSlots.map(slot => <Fragment key={slot}>
              <PanelGap />
              {orderWidths.map((width, index) => <td key={width} {...panelEdges(index, orderWidths.length, 'order')} />)}
            </Fragment>)}
          </tr></tbody>
        </table>
        </div>
      </div>
    </Card>
  </section>
}

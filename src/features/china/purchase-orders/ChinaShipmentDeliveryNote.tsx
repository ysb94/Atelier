import { useLayoutEffect, useRef } from 'react'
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
import { listChinaShipmentUnitPrices } from '@/lib/supabase/china-shipment-unit-prices'
import { ChinaPurchaseBrandMark } from './ChinaPurchaseBrandMark'
import { useChinaPurchaseBrandLogos } from './use-china-purchase-brand-logos'
import { purchaseShortDate, type ChinaPurchaseBrand } from './china-purchase-model'
import './china-purchase-orders.css'
import './china-shipment-delivery-note.css'

type DeliveryOrder = { orderedOn: string; outstanding: number; delivered: number }
type DeliveryProduct = {
  sku: string
  name: string
  quantity: number
  boxCount: number
  perBox: number
  lastBox: number
  orders: readonly DeliveryOrder[]
}

const products: readonly DeliveryProduct[] = [
  {
    sku: 'M0211', name: '데일리 포켓 백팩 / 블랙',
    quantity: 6400, boxCount: 48, perBox: 135, lastBox: 55,
    orders: [
      { orderedOn: '2026-07-31', outstanding: 0, delivered: 3000 },
      { orderedOn: '2026-08-31', outstanding: 200, delivered: 2200 },
      { orderedOn: '2026-09-30', outstanding: 350, delivered: 1200 },
    ],
  },
  {
    sku: 'M0248', name: '라운드 미니 크로스백 / 아이보리',
    quantity: 6000, boxCount: 42, perBox: 145, lastBox: 55,
    orders: [
      { orderedOn: '2026-08-31', outstanding: 150, delivered: 3600 },
      { orderedOn: '2026-09-30', outstanding: 0, delivered: 2400 },
    ],
  },
  {
    sku: 'M0264', name: '나일론 지퍼 파우치 / 네이비',
    quantity: 4000, boxCount: 30, perBox: 134, lastBox: 114,
    orders: [{ orderedOn: '2026-09-30', outstanding: 300, delivered: 4000 }],
  },
]
const productSkus = products.map(product => product.sku)
const productBrand: ChinaPurchaseBrand = { id: 'mas', code: 'MAS', name: 'Masmarulez', tone: 'mas' }
const waitingBrands: readonly ChinaPurchaseBrand[] = [
  { id: 'voy', code: 'VOY', name: 'Voyatton', tone: 'voy' },
  { id: 'nee', code: 'NEE', name: 'Neeoru', tone: 'nee' },
]
const orderSlots = [1, 2, 3] as const
const productHeadings = ['No.', 'BRAND', 'Photo', '상품명', '단가', '총수량', 'BOX', '/BOX', 'Last box', 'Total price', '납품수량 확인']
const productWidths = [30, 52, 77, 145, 56, 65, 40, 48, 58, 78, 89]
const orderWidths = [76, 78, 86]
const quantityText = new Intl.NumberFormat('ko-KR')
const moneyText = new Intl.NumberFormat('ko-KR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export function ChinaShipmentDeliveryNote({ shipmentRegion, shippedOn, onBack }: {
  shipmentRegion: string
  shippedOn: string
  onBack: () => void
}) {
  useRenderWatch('ChinaShipmentDeliveryNote')
  const active = useWorkspaceTabActivity()
  const brandLogos = useChinaPurchaseBrandLogos()
  const preview = usePagePreview()
  const { profile, session } = useAuth()
  const companyId = profile?.companyId ?? ''
  const accountId = profile?.status === 'active' && session?.user.id === profile.id ? profile.id : undefined
  const canLoadPrices = active && !preview?.active && Boolean(companyId && accountId)
  const unitPrices = useQuery({
    ...sharedReadPolicy,
    queryKey: ['china-shipment-unit-prices', companyId, accountId, productSkus],
    queryFn: ({ signal }) => listChinaShipmentUnitPrices(companyId, productSkus, signal),
    enabled: canLoadPrices,
  })
  const pricePending = canLoadPrices && (unitPrices.isPending || unitPrices.isFetching)
  const priceError = canLoadPrices && !pricePending && unitPrices.isError
  const prices = canLoadPrices && !pricePending && unitPrices.isSuccess ? unitPrices.data : undefined
  const pricedProducts = products.map(product => {
    const price = prices?.get(product.sku)
    const missingPrice = Boolean(prices && price === undefined)
    const totalPrice = price === undefined ? undefined : price * product.quantity
    return { product, price, missingPrice, totalPrice }
  })
  const headingRef = useRef<HTMLHeadingElement>(null)
  const headingFocused = useRef(false)
  useLayoutEffect(() => {
    if (!active || headingFocused.current || !headingRef.current) return
    headingFocused.current = true
    headingRef.current?.focus()
  }, [active])
  const noteName = <>납품서 No_ <time dateTime={shippedOn}>{purchaseShortDate(shippedOn)}</time> [{shipmentRegion}]</>
  const totalBoxes = products.reduce((total, product) => total + product.boxCount, 0)
  const totalQuantity = products.reduce((total, product) => total + product.quantity, 0)

  return <section className="china-po china-delivery-note" aria-label="납품서 미리보기">
    <header className="china-delivery-note__header">
      <span className="china-delivery-note__sample">시안 · 예시 데이터</span>
      <div className="china-delivery-note__heading">
        <h1 ref={headingRef} tabIndex={-1}>{noteName}</h1>
        <div className="china-delivery-note__buttons">
          <Button type="button" size="sm" variant="outline" onClick={onBack}>출고작업</Button>
          <Button type="button" size="sm" variant="outline" disabled>한국으로 납품서 전송</Button>
        </div>
      </div>
      <div className="china-delivery-note__save">
        <Button type="button" size="sm" disabled><Save aria-hidden="true" />저장</Button>
        <span>4 style 250 box 출력완료</span>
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
          <tbody>
            {pricedProducts.map(({ product, price, missingPrice, totalPrice }, index) => <tr key={product.sku}>
              <td>{index + 1}</td>
              <td className="china-delivery-note__brand">
                <ChinaPurchaseBrandMark brand={productBrand} logoUrl={brandLogos.get(productBrand.id)} />
              </td>
              <td><span className="china-delivery-note__photo">
                <span className="china-delivery-note__thumb"><ImageOff size={15} aria-hidden="true" /></span>
                {product.sku}
              </span></td>
              <th scope="row" title={product.name} className="china-delivery-note__product-name">{product.name}</th>
              <td className={missingPrice ? 'china-delivery-note__number china-delivery-note__price-missing' : 'china-delivery-note__number'}>
                {price !== undefined ? moneyText.format(price) : missingPrice ? '미등록' : pricePending ? '조회 중' : '—'}
              </td>
              <td className="china-delivery-note__number font-semibold text-blue-700 dark:text-blue-300">{quantityText.format(product.quantity)}</td>
              <td className="china-delivery-note__number">{product.boxCount}</td>
              <td className="china-delivery-note__number">{product.perBox}</td>
              <td className="china-delivery-note__number">{product.lastBox}</td>
              <td className="china-delivery-note__number">{totalPrice !== undefined && Number.isFinite(totalPrice) ? moneyText.format(totalPrice) : '—'}</td>
              <td className="china-delivery-note__quantity china-delivery-note__section-start">
                <Input disabled size={1} className="text-blue-700 dark:text-blue-300"
                  value={quantityText.format(product.quantity)} aria-label={product.sku + ' 납품수량 확인'} />
              </td>
              {orderSlots.flatMap(slot => {
                const order = product.orders[slot - 1]
                return [
                  <td key={slot + '-date'} className="china-delivery-note__section-start china-delivery-note__date">
                    {order ? <time dateTime={order.orderedOn}>{purchaseShortDate(order.orderedOn)}</time> : '—'}
                  </td>,
                  <td key={slot + '-outstanding'} className="china-delivery-note__number china-delivery-note__outstanding">
                    {order ? quantityText.format(order.outstanding) : '—'}
                  </td>,
                  <td key={slot + '-delivered'} className="china-delivery-note__quantity">
                    {order ? <Input disabled size={1} className="text-blue-700 dark:text-blue-300"
                      value={quantityText.format(order.delivered)} aria-label={product.sku + ' ' + slot + '차 납품수량'} /> : '—'}
                  </td>,
                ]
              })}
            </tr>)}
          </tbody>
          {waitingBrands.map(brand => <tbody key={brand.id}><tr>
            <td>—</td>
            <th scope="row" className="china-delivery-note__brand">
              <ChinaPurchaseBrandMark brand={brand} logoUrl={brandLogos.get(brand.id)} />
            </th>
            <td colSpan={8} className="china-delivery-note__empty">—</td>
            <td className="china-delivery-note__empty china-delivery-note__section-start">—</td>
            {orderSlots.map(slot => <td key={slot} colSpan={3} className="china-delivery-note__empty china-delivery-note__section-start">—</td>)}
          </tr></tbody>)}
        </table>
      </div>
    </Card>
  </section>
}

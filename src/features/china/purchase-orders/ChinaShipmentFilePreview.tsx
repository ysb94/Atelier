import { useMemo, useState } from 'react'
import { ArrowDownUp, FileDown, ImageOff, Save, Search, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input, Select } from '@/components/ui/input'
import { readOutboundFactories } from './china-outbound-local-factories'
import { formatPurchaseQuantity, purchaseIsOverdue, purchaseOpenQuantity, purchaseShortDate, type ChinaPurchaseBrand, type ChinaPurchaseData } from './china-purchase-model'
import { purchasePreviewDate } from './china-purchase-preview-state'
import './china-purchase-orders.css'
import './china-shipment-file-preview.css'

const allBrands: ChinaPurchaseBrand = { id: 'all', code: 'ALL', name: '전체 브랜드', tone: 'neutral' }
const factories = readOutboundFactories()
const emptyLine = { quantity: '', perBox: '', boxCount: '' }
type Line = { productId: string } & typeof emptyLine

function positiveSafeInteger(value: string) {
  const number = Number(value)
  return /^\d+$/.test(value) && Number.isSafeInteger(number) && number > 0 ? number : null
}

function lineTotals({ quantity, perBox, boxCount }: Line) {
  const unitsPerBox = positiveSafeInteger(perBox)
  const boxes = positiveSafeInteger(boxCount)
  const units = unitsPerBox && boxes ? unitsPerBox * boxes : null
  const totalQuantity = units !== null && Number.isSafeInteger(units) ? units : null
  const complete = totalQuantity !== null && positiveSafeInteger(quantity) === totalQuantity
  return { totalQuantity, complete, preparedBoxes: complete ? boxes ?? 0 : 0 }
}

function BrandMark({ brand }: { brand?: ChinaPurchaseBrand }) {
  return <span className="china-po-mark" data-tone={brand?.tone ?? 'neutral'} title={brand?.name}>{brand?.code ?? '—'}</span>
}

function ProductPhoto({ sku, imageUrl }: { sku: string; imageUrl?: string }) {
  return <span className="shipment-file-product">
    <span className="shipment-file-thumbnail">
      {imageUrl ? <img src={imageUrl} alt="" width={20} height={20} /> : <ImageOff size={12} aria-hidden="true" />}
    </span>
    <span>{sku}</span>
  </span>
}

export function ChinaShipmentFilePreview({ shipmentRegion, shippedOn, createdOn, data }: {
  shipmentRegion: string
  shippedOn: string
  createdOn: string
  data: ChinaPurchaseData
}) {
  const [brand, setBrand] = useState('all')
  const [factory, setFactory] = useState('')
  const [search, setSearch] = useState('')
  const [lines, setLines] = useState<Line[]>([])
  const brands = useMemo(() => new Map(data.brands.map(brand => [brand.id, brand])), [data.brands])
  const products = useMemo(() => new Map(data.products.map(product => [product.id, product])), [data.products])
  const orders = useMemo(() => data.products.flatMap(product => {
    let remaining = 0
    let overdue = 0
    for (const round of product.rounds) {
      const quantity = purchaseOpenQuantity(round)
      remaining += quantity
      if (purchaseIsOverdue(round, purchasePreviewDate)) overdue += quantity
    }
    if (!remaining) return []
    return [{ product, remaining, overdue, isNew: product.rounds.some(round => round.number === 1 && round.source === 'planning') }]
  }), [data.products])
  const query = search.trim().toLocaleLowerCase()
  const visible = orders.filter(({ product }) => (brand === 'all' || product.brandId === brand)
    && (!factory || product.factoryIds?.includes(factory))
    && (!query || [product.sku, product.name].some(value => value.toLocaleLowerCase().includes(query))))
  const totals = lines.map(line => ({ line, ...lineTotals(line) }))
  const preparedBoxes = totals.reduce((sum, row) => sum + BigInt(row.preparedBoxes), 0n)

  function toggle(productId: string) {
    setLines(current => current.some(line => line.productId === productId)
      ? current.filter(line => line.productId !== productId) : [...current, { productId, ...emptyLine }])
  }

  function edit(productId: string, field: keyof typeof emptyLine, value: string) {
    setLines(current => current.map(line => line.productId === productId ? { ...line, [field]: value } : line))
  }

  return <section className="china-po shipment-file-preview" aria-label="출고 파일 미리보기">
    <header className="shipment-file-header">
      <div className="china-po-brands" role="group" aria-label="브랜드">
        {[allBrands, ...data.brands].map(item => <Button key={item.id} type="button" variant="ghost" className="china-po-brand"
          data-tone={item.tone} aria-label={item.name} aria-pressed={brand === item.id} onClick={() => setBrand(item.id)}>{item.code}</Button>)}
      </div>
      <div className="shipment-file-heading">
        <h2 title={createdOn ? `작성일 ${purchaseShortDate(createdOn)}` : undefined}>
          납품서 No_ <time dateTime={shippedOn}>{purchaseShortDate(shippedOn)}</time> [{shipmentRegion}]
        </h2>
        <Button type="button" size="sm" variant="outline" disabled>납품서 바로가기</Button>
      </div>
      <Button type="button" size="sm" className="shipment-file-save" disabled><Save aria-hidden="true" />저장</Button>
    </header>

    <div className="shipment-file-workspace">
      <section className="shipment-file-catalog" aria-label="출고 상품 선택">
        <div className="shipment-file-tools">
          <label className="shipment-file-factory">생산공장 선택
            <Select value={factory} onChange={event => setFactory(event.currentTarget.value)}>
              <option value="">전체</option>
              {factories.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </Select>
          </label>
          <div className="shipment-file-search">
            <Search size={13} aria-hidden="true" />
            <Input type="search" aria-label="출고 상품 검색" placeholder="품번 · 상품명" value={search}
              onChange={event => setSearch(event.currentTarget.value)} />
          </div>
        </div>
        <div className="shipment-file-scroll" role="region" aria-label="상품 표 가로 스크롤" tabIndex={0}>
          <table className="shipment-file-table shipment-file-catalog-table">
            <caption className="sr-only">출고 대상 상품</caption>
            <thead><tr>
              <th scope="col">BR</th><th scope="col"><span className="sr-only">신규발주</span></th><th scope="col">Photo</th>
              <th scope="col">Product</th><th scope="col"><span className="sr-only">담기</span></th>
              <th scope="col">남은수량</th><th scope="col">+60</th>
            </tr></thead>
            <tbody>{visible.map(({ product, remaining, overdue, isNew }) => <tr key={product.id}>
              <td><BrandMark brand={brands.get(product.brandId)} /></td>
              <td>{isNew && <span className="china-po-new" role="img" aria-label="신규발주">N</span>}</td>
              <th scope="row"><ProductPhoto sku={product.sku} imageUrl={product.imageUrl} /></th><td className="shipment-file-name">{product.name}</td>
              <td><input type="checkbox" checked={lines.some(line => line.productId === product.id)}
                aria-label={`${product.sku} 담기`} onChange={() => toggle(product.id)} /></td>
              <td>{formatPurchaseQuantity(remaining)}</td>
              <td className="shipment-file-overdue">{overdue ? formatPurchaseQuantity(overdue) : ''}</td>
            </tr>)}
            {visible.length === 0 && <tr><td colSpan={7}>조건에 맞는 상품이 없습니다.</td></tr>}</tbody>
          </table>
        </div>
      </section>

      <section className="shipment-file-selected" aria-label="담은 상품과 박스 수량">
        <div className="shipment-file-tools shipment-file-output-tools">
          <Button type="button" size="sm" variant="outline" onClick={() => setLines(current =>
            [...current].sort((left, right) => (products.get(left.productId)?.sku ?? '')
              .localeCompare(products.get(right.productId)?.sku ?? '', 'ko', { numeric: true })))}>
            <ArrowDownUp aria-hidden="true" />정렬
          </Button>
          <Button type="button" size="sm" variant="outline" disabled><FileDown aria-hidden="true" />출력파일 생성</Button>
          <p className="shipment-file-preparing"><strong>{lines.length}</strong> style <strong>{preparedBoxes.toString()}</strong> box <em>준비중</em></p>
          <p className="shipment-file-complete"><strong>0</strong> style <strong>0</strong> box 출력완료</p>
        </div>
        <div className="shipment-file-scroll" role="region" aria-label="담은 상품 표 가로 스크롤" tabIndex={0}>
          <div className="shipment-file-lines-sheet">
          <table className="shipment-file-table shipment-file-lines">
            <caption className="sr-only">담은 상품과 박스 수량</caption>
            <thead><tr>
              <th scope="col"><span className="sr-only">삭제</span></th><th scope="col">BR</th>
              <th scope="col">Photo</th><th scope="col">Product</th><th scope="col" className="shipment-file-divider">납품수량</th>
              <th scope="col">박스당 수량</th><th scope="col">박스수</th>
              <th scope="col">총수량</th><th scope="col">상태</th>
            </tr></thead>
            <tbody>{totals.map(({ line, totalQuantity, complete }) => {
              const product = products.get(line.productId)
              if (!product) return null
              return <tr key={product.id}>
                <td><button type="button" aria-label={`${product.sku} 빼기`} onClick={() => toggle(product.id)}><Trash2 size={12} aria-hidden="true" /></button></td>
                <td><BrandMark brand={brands.get(product.brandId)} /></td><th scope="row"><ProductPhoto sku={product.sku} imageUrl={product.imageUrl} /></th>
                <td className="shipment-file-name">{product.name}</td>
                {([['quantity', '납품수량'], ['perBox', '박스당 수량'], ['boxCount', '박스수']] as const).map(([field, label]) =>
                  <td key={field} className={field === 'quantity' ? 'shipment-file-divider' : undefined}>
                    <Input type="number" min={1} step={1} inputMode="numeric" aria-label={`${product.sku} ${label}`}
                      value={line[field]} onChange={event => edit(product.id, field, event.currentTarget.value)} />
                  </td>)}
                <td className="shipment-file-quantity-total">{totalQuantity !== null && <strong>{formatPurchaseQuantity(totalQuantity)}개</strong>}</td>
                <td><span className="shipment-file-dot" data-complete={complete} role="img"
                  aria-label={complete ? '입력 완료' : '수량 확인 필요'} /></td>
              </tr>
            })}
            {lines.length === 0 && <tr><td colSpan={4}>왼쪽 목록에서 상품을 담아 주세요.</td>
              <td className="shipment-file-divider" colSpan={5} /></tr>}</tbody>
            <tfoot><tr><td colSpan={4}><Button type="button" size="sm" variant="outline" disabled>제품 직접등록</Button></td>
              <td className="shipment-file-divider" colSpan={5} /></tr></tfoot>
          </table>
          </div>
        </div>
        <p className="shipment-file-note">화면 미리보기 · 저장 및 출력 준비 중</p>
      </section>
    </div>
  </section>
}

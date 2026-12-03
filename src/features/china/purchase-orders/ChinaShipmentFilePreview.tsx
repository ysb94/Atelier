import { useEffect, useState } from 'react'
import { ArrowDownUp, FileDown, ImageOff, Save, Search, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input, Select } from '@/components/ui/input'
import { formatPurchaseQuantity, purchaseShortDate } from './china-purchase-model'
import './china-purchase-orders.css'
import './china-shipment-file-preview.css'

const brands = [
  { id: 'all', code: 'ALL', name: '전체 브랜드', tone: 'neutral' },
  { id: 'mas', code: 'MAS', name: 'Masmarulez', tone: 'mas' },
  { id: 'nee', code: 'NEE', name: 'Neeoru', tone: 'nee' },
  { id: 'voy', code: 'VOY', name: 'Voyatton', tone: 'voy' },
  { id: 'kb', code: 'KB', name: 'KinkBlack', tone: 'kb' },
]
const factories = ['광저우 가방', '광저우 지갑', '이우', '선배', '로우']
const products = [
  { sku: 'M0522', brand: 'mas', name: '셔링에코백 [아이보리]', factory: '광저우 가방', remaining: 3500, overdue: 1200, isNew: true },
  { sku: 'N0834', brand: 'nee', name: '래빗에코백 [와이드 스카이블루]', factory: '이우', remaining: 2400 },
  { sku: 'V1046', brand: 'voy', name: '래빗에코백 [스카이블루]', factory: '이우', remaining: 2150, isNew: true },
  { sku: 'M0524', brand: 'mas', name: '래빗에코백 [블랙]', factory: '광저우 지갑', remaining: 2380 },
  { sku: 'KB0160', brand: 'kb', name: '데일리 숄더백 [브라운]', factory: '선배', remaining: 580 },
]
const initialLines = [
  { sku: 'M0522', quantity: '', perBox: '', lastBox: '' },
  { sku: 'N0834', quantity: '2000', perBox: '25', lastBox: '' },
  { sku: 'V1046', quantity: '2015', perBox: '25', lastBox: '' },
  { sku: 'M0524', quantity: '2015', perBox: '25', lastBox: '15' },
]
type Line = (typeof initialLines)[number]
const emptyLine = { quantity: '', perBox: '', lastBox: '' }

function boxCount({ quantity, perBox, lastBox }: Line) {
  const units = Number(quantity)
  const capacity = Number(perBox)
  const remainder = Number(lastBox)
  if (!Number.isSafeInteger(units) || units <= 0 || !Number.isSafeInteger(capacity) || capacity <= 0
    || units % capacity !== remainder) return null
  return Math.ceil(units / capacity)
}

function BrandMark({ brandId }: { brandId: string }) {
  const brand = brands.find(item => item.id === brandId)
  return <span className="china-po-mark" data-tone={brand?.tone ?? 'neutral'} title={brand?.name}>{brand?.code}</span>
}

function ProductPhoto({ sku, imageUrl }: { sku: string; imageUrl?: string }) {
  return <span className="shipment-file-product">
    <span className="shipment-file-thumbnail">
      {imageUrl && sku !== 'KB0160' ? <img src={imageUrl} alt="" width={20} height={20} /> : <ImageOff size={12} aria-hidden="true" />}
    </span>
    <span>{sku}</span>
  </span>
}

export function ChinaShipmentFilePreview({ shipmentRegion, shippedOn, createdOn }: {
  shipmentRegion: string
  shippedOn: string
  createdOn: string
}) {
  const [brand, setBrand] = useState('all')
  const [factory, setFactory] = useState('')
  const [search, setSearch] = useState('')
  const [lines, setLines] = useState(initialLines)
  const [imageUrl, setImageUrl] = useState<string>()
  useEffect(() => {
    let active = true
    void import('./china-purchase-preview').then(({ purchasePreviewData }) => {
      if (active) setImageUrl(purchasePreviewData.products[0]?.imageUrl)
    }, () => { /* 사진을 불러올 수 없으면 자리표시자를 유지한다. */ })
    return () => { active = false }
  }, [])
  const query = search.trim().toLocaleLowerCase()
  const visible = products.filter(product => (brand === 'all' || product.brand === brand)
    && (!factory || product.factory === factory)
    && (!query || [product.sku, product.name].some(value => value.toLocaleLowerCase().includes(query))))
  const preparedBoxes = lines.reduce((total, line) => total + (boxCount(line) ?? 0), 0)

  function toggle(sku: string) {
    setLines(current => current.some(line => line.sku === sku)
      ? current.filter(line => line.sku !== sku) : [...current, { sku, ...emptyLine }])
  }

  function edit(sku: string, field: keyof typeof emptyLine, value: string) {
    setLines(current => current.map(line => line.sku === sku ? { ...line, [field]: value } : line))
  }

  return <section className="china-po shipment-file-preview" aria-label="출고 파일 미리보기">
    <header className="shipment-file-header">
      <div className="china-po-brands" role="group" aria-label="브랜드">
        {brands.map(item => <Button key={item.id} type="button" variant="ghost" className="china-po-brand"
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
              {factories.map(name => <option key={name}>{name}</option>)}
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
            <tbody>{visible.map(product => <tr key={product.sku}>
              <td><BrandMark brandId={product.brand} /></td>
              <td>{product.isNew && <span className="china-po-new" role="img" aria-label="신규발주">N</span>}</td>
              <th scope="row"><ProductPhoto sku={product.sku} imageUrl={imageUrl} /></th><td className="shipment-file-name">{product.name}</td>
              <td><input type="checkbox" checked={lines.some(line => line.sku === product.sku)}
                aria-label={`${product.sku} 담기`} onChange={() => toggle(product.sku)} /></td>
              <td>{formatPurchaseQuantity(product.remaining)}</td>
              <td className="shipment-file-overdue">{product.overdue ? formatPurchaseQuantity(product.overdue) : ''}</td>
            </tr>)}
            {visible.length === 0 && <tr><td colSpan={7}>조건에 맞는 상품이 없습니다.</td></tr>}</tbody>
          </table>
        </div>
      </section>

      <section className="shipment-file-selected" aria-label="담은 상품과 박스 수량">
        <div className="shipment-file-tools shipment-file-output-tools">
          <Button type="button" size="sm" variant="outline" onClick={() => setLines(current =>
            [...current].sort((left, right) => left.sku.localeCompare(right.sku, 'ko', { numeric: true })))}>
            <ArrowDownUp aria-hidden="true" />정렬
          </Button>
          <Button type="button" size="sm" variant="outline" disabled><FileDown aria-hidden="true" />출력파일 생성</Button>
          <p className="shipment-file-preparing"><strong>{lines.length}</strong> style <strong>{preparedBoxes}</strong> box <em>준비중</em></p>
          <p className="shipment-file-complete"><strong>0</strong> style <strong>0</strong> box 출력완료</p>
        </div>
        <div className="shipment-file-scroll" role="region" aria-label="담은 상품 표 가로 스크롤" tabIndex={0}>
          <div className="shipment-file-lines-sheet">
          <table className="shipment-file-table shipment-file-lines">
            <caption className="sr-only">담은 상품과 박스 수량</caption>
            <thead><tr>
              <th scope="col"><span className="sr-only">삭제</span></th><th scope="col">BR</th>
              <th scope="col">Photo</th><th scope="col">Product</th><th scope="col" className="shipment-file-divider">납품수량</th>
              <th scope="col">/ BOX</th><th scope="col"><span className="shipment-file-last-box">LAST BOX</span></th>
              <th scope="col">상태</th><th scope="col"><span className="sr-only">박스 수 합계</span></th>
            </tr></thead>
            <tbody>{lines.map(line => {
              const product = products.find(item => item.sku === line.sku)!
              const boxes = boxCount(line)
              return <tr key={line.sku}>
                <td><button type="button" aria-label={`${line.sku} 빼기`} onClick={() => toggle(line.sku)}><Trash2 size={12} aria-hidden="true" /></button></td>
                <td><BrandMark brandId={product.brand} /></td><th scope="row"><ProductPhoto sku={product.sku} imageUrl={imageUrl} /></th>
                <td className="shipment-file-name">{product.name}</td>
                {([['quantity', '납품수량'], ['perBox', '박스당 수량'], ['lastBox', '마지막 박스 수량']] as const).map(([field, label]) =>
                  <td key={field} className={field === 'quantity' ? 'shipment-file-divider' : undefined}>
                    <Input type="number" min={1} step={1} inputMode="numeric" aria-label={`${line.sku} ${label}`}
                      value={line[field]} placeholder={field === 'quantity' && line.sku === 'M0522' ? '5,000' : undefined}
                      onChange={event => edit(line.sku, field, event.currentTarget.value)} />
                  </td>)}
                <td><span className="shipment-file-dot" data-complete={boxes !== null} role="img"
                  aria-label={boxes === null ? '수량 확인 필요' : '입력 완료'} /></td>
                <td className="shipment-file-box-total">{boxes !== null && <><strong>{boxes}</strong> BOX</>}</td>
              </tr>
            })}
            {lines.length === 0 && <tr><td colSpan={9}>왼쪽 목록에서 상품을 담아 주세요.</td></tr>}</tbody>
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

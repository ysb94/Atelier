import { useId, useMemo, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input, Select } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import {
  formatPurchaseQuantity,
  purchaseRemaining,
  validPurchaseShippingDate,
  type ChinaPurchaseData,
  type ChinaPurchaseDeliveryDraft,
} from './china-purchase-model'
import './china-purchase-delivery.css'

type DeliveryItem = ChinaPurchaseDeliveryDraft['items'][number]

function positiveQuantity(value: string) {
  const quantity = /^\d+$/.test(value) ? Number(value) : 0
  return Number.isSafeInteger(quantity) && quantity > 0 ? quantity : 0
}

export function ChinaPurchaseDeliveryForm({ data, draft, referenceNumber, onChange, onRegister, message }: {
  data: ChinaPurchaseData
  draft: ChinaPurchaseDeliveryDraft
  referenceNumber?: string
  onChange: (draft: ChinaPurchaseDeliveryDraft) => void
  onRegister?: (draft: ChinaPurchaseDeliveryDraft) => void
  message?: string
}) {
  const titleId = useId()
  const [validation, setValidation] = useState('')
  const options = useMemo(() => {
    const brands = new Map(data.brands.map(brand => [brand.id, brand.code || brand.name]))
    return data.products.flatMap(product => product.rounds.filter(round => !round.closed).map(round => ({
      id: round.id,
      label: [brands.get(product.brandId), product.sku, `${round.number}차 발주`].filter(Boolean).join(' · '),
      remaining: purchaseRemaining(round),
    })))
  }, [data.brands, data.products])
  const optionsById = new Map(options.map(option => [option.id, option]))
  const quantitiesByRound = new Map<string, number>()

  function change(next: Partial<ChinaPurchaseDeliveryDraft>) {
    setValidation('')
    onChange({ ...draft, ...next })
  }

  function changeItem(key: string, next: Partial<Omit<DeliveryItem, 'key'>>) {
    change({ items: draft.items.map(item => item.key === key ? { ...item, ...next } : item) })
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!onRegister || !options.length) return
    if (!validPurchaseShippingDate(draft.shippedOn) || !draft.shipmentRegion) {
      setValidation('출고장 추가에서 선적일과 출고 지역을 선택해 주세요.')
      return
    }
    if (!draft.items.length || draft.items.some(item => !optionsById.has(item.roundId))) {
      setValidation('납품 품목과 연결할 발주 차수를 선택해 주세요.')
      return
    }
    if (draft.items.some(item => !positiveQuantity(item.quantity))) {
      setValidation('납품 수량은 1 이상의 정수로 입력해 주세요.')
      return
    }
    setValidation('')
    onRegister(draft)
  }

  return (
    <form className="china-purchase-delivery" aria-labelledby={titleId} noValidate onSubmit={submit}>
      <header className="china-purchase-delivery-header">
        <h2 id={titleId}>납품서 입력</h2>
        {referenceNumber && <span>{referenceNumber}</span>}
      </header>
      <div className="china-purchase-delivery-fields">
        <dl className="flex flex-wrap items-start gap-x-6 gap-y-2 text-sm">
          <div><dt className="text-muted-foreground">선적일</dt><dd className="mt-1 font-medium">{draft.shippedOn}</dd></div>
          <div><dt className="text-muted-foreground">출고 지역</dt><dd className="mt-1 font-medium">
            {draft.shipmentRegion ? <span className="break-all">{draft.shipmentRegion.name}</span> : '미선택'}
          </dd></div>
        </dl>
        <label>
          송장번호
          <Input type="text" placeholder="선택 입력" value={draft.trackingNumber} onChange={event => change({ trackingNumber: event.target.value })} />
        </label>
      </div>
      <div className="china-purchase-delivery-lines">
        {draft.items.map((item, index) => {
          const option = optionsById.get(item.roundId)
          const before = option?.remaining
          const cumulative = (quantitiesByRound.get(item.roundId) ?? 0) + positiveQuantity(item.quantity)
          const after = before === undefined ? undefined : before - cumulative
          if (option) quantitiesByRound.set(option.id, cumulative)
          return (
            <div key={item.key} className="china-purchase-delivery-line" role="group" aria-label={`납품 품목 ${index + 1}`}>
              <label>
                연결할 발주 차수
                <Select required value={option?.id ?? ''} onChange={event => changeItem(item.key, { roundId: event.target.value })}>
                  <option value="">발주 차수 선택</option>
                  {options.map(round => <option key={round.id} value={round.id}>{round.label}</option>)}
                </Select>
              </label>
              <label>
                납품 수량
                <Input type="number" inputMode="numeric" min={1} step={1} required value={item.quantity}
                  onChange={event => changeItem(item.key, { quantity: event.target.value })} />
              </label>
              <div className="china-purchase-delivery-line-footer">
                <p aria-live="polite">
                  {before === undefined || after === undefined ? '발주 차수를 선택하면 미입고 수량을 확인할 수 있습니다.'
                    : <>미입고 {formatPurchaseQuantity(before)}개 → <strong className={cn(after < 0
                          ? 'china-purchase-delivery-excess' : 'china-purchase-delivery-remaining')}>
                        {after < 0 ? '초과 ' : ''}{formatPurchaseQuantity(Math.abs(after))}개
                      </strong></>}
                </p>
                {draft.items.length > 1 && <Button type="button" variant="ghost" size="sm"
                  onClick={() => change({ items: draft.items.filter(row => row.key !== item.key) })}>
                  품목 빼기
                </Button>}
              </div>
            </div>
          )
        })}
      </div>
      <div className="china-purchase-delivery-actions">
        <Button type="button" variant="outline" disabled={!options.length}
          onClick={() => change({ items: [...draft.items, { key: crypto.randomUUID(), roundId: '', quantity: '' }] })}>품목 추가</Button>
        <Button type="submit" disabled={!onRegister || !options.length || !draft.shipmentRegion}>납품서 등록</Button>
      </div>
      {validation && <p className="china-purchase-delivery-message china-purchase-delivery-excess" role="alert">{validation}</p>}
      <p className="china-purchase-delivery-message" role="status">
        {message || (!options.length ? '선택할 발주 차수가 없습니다.' : !onRegister ? '납품서 등록 연결 준비 중'
          : !draft.shipmentRegion ? '출고장 추가에서 출고 지역을 다시 선택해 주세요.' : '')}
      </p>
    </form>
  )
}

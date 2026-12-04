import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { ImageOff, Truck, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useProductRepresentativeUrl } from '@/lib/supabase/product-representative-images'
import { cn } from '@/lib/utils'
import {
  formatPurchaseQuantity,
  PURCHASE_OVERDUE_DAYS,
  purchaseElapsedDays,
  purchaseReceived,
  purchaseRemaining,
  purchaseShortDate,
  type ChinaPurchaseProduct,
  type ChinaPurchaseRound,
} from './china-purchase-model'
import './china-purchase-delivery.css'

function PurchaseDialog({ titleId, children, onClose }: {
  titleId: string
  children: ReactNode
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])

  function close() {
    dialog.current?.close()
    onClose()
  }

  return (
    <dialog ref={dialog} className="china-purchase-dialog" aria-labelledby={titleId}
      onCancel={event => { event.preventDefault(); close() }}>
      <div className="china-purchase-dialog-band">
        <Button type="button" variant="ghost" size="icon" aria-label="닫기" onClick={close}>
          <X size={15} aria-hidden="true" />
        </Button>
      </div>
      <div className="china-purchase-dialog-body">{children}</div>
    </dialog>
  )
}

function PurchasePhoto({ src, description }: { src?: string; description?: string }) {
  const [failed, setFailed] = useState(false)
  const photoUrl = useProductRepresentativeUrl(src)
  return photoUrl && !failed
    ? <img src={photoUrl} alt={description ?? ''} onError={() => setFailed(true)} />
    : <span className="china-purchase-dialog-no-photo">
        <ImageOff size={20} aria-hidden="true" />
        {description && <span>등록된 상품 사진이 없습니다.</span>}
      </span>
}

function deliveryRate(ordered: number, received: number) {
  return ordered > 0 ? received / ordered * 100 : 0
}

function PurchaseRoundValues({ round, today, single }: {
  round: ChinaPurchaseRound
  today: string
  single?: boolean
}) {
  const received = purchaseReceived(round)
  const remaining = purchaseRemaining(round)
  const orderedOn = purchaseShortDate(round.orderedOn)
  const elapsed = orderedOn === '—' || purchaseShortDate(today) === '—'
    ? null
    : purchaseElapsedDays(round.orderedOn, today)

  return (
    <dl className={cn('china-purchase-dialog-round-values', single && 'china-purchase-dialog-single-round')}>
      <div><dt>발주수량</dt>{' '}<dd>{formatPurchaseQuantity(round.orderedQuantity)} ea</dd></div>
      <div><dt>납품수량</dt>{' '}<dd>{formatPurchaseQuantity(received)} ea</dd></div>
      <div><dt>발주일</dt>{' '}<dd>{orderedOn}</dd></div>
      <div><dt>납품률</dt>{' '}<dd>{deliveryRate(round.orderedQuantity, received).toFixed(1)}%</dd></div>
      <div><dt>경과</dt>{' '}<dd className={cn(elapsed !== null && elapsed > PURCHASE_OVERDUE_DAYS && 'china-purchase-dialog-elapsed-overdue')}>
        {elapsed === null ? '—' : `${elapsed}일`}
      </dd></div>
      <div><dt>남은</dt>{' '}<dd>{formatPurchaseQuantity(remaining)} ea</dd></div>
    </dl>
  )
}

export function ChinaPurchaseHistoryDialog({ product, roundId, today, onClose }: {
  product: ChinaPurchaseProduct
  roundId?: string
  today: string
  onClose: () => void
}) {
  const titleId = useId()
  const showAll = roundId === undefined
  const selected = product.rounds.find(round => round.id === roundId)
  const rounds = showAll
    ? [...product.rounds].sort((left, right) => left.number - right.number)
    : selected ? [selected] : []
  const rate = deliveryRate(
    rounds.reduce((sum, round) => sum + round.orderedQuantity, 0),
    rounds.reduce((sum, round) => sum + purchaseReceived(round), 0),
  )

  return (
    <PurchaseDialog titleId={titleId} onClose={onClose}>
      <header className="china-purchase-dialog-product">
        <div className="china-purchase-dialog-thumbnail"><PurchasePhoto key={product.imageUrl} src={product.imageUrl} /></div>
        <h2 id={titleId}>{product.sku}<span className="sr-only"> 발주 이력</span></h2>
        <span className="china-purchase-dialog-product-name">
          {product.name}
          {selected && <span className="mt-0.5 block text-xs font-semibold">{selected.number}차 발주</span>}
        </span>
      </header>
      {showAll ? <>
        <div className="china-purchase-dialog-rate">
          <div>전체 납품률<strong>{rate.toFixed(1)}%</strong></div>
          <progress value={Math.min(100, rate)} max={100} aria-label="납품률" />
        </div>
        <div className="china-purchase-dialog-rounds">
          {rounds.map(round => (
            <section key={round.id} className="china-purchase-dialog-round">
              <h3>{round.number}차 발주</h3>
              <PurchaseRoundValues round={round} today={today} />
            </section>
          ))}
        </div>
      </> : selected && <PurchaseRoundValues round={selected} today={today} single />}
      <div className="china-purchase-dialog-receipt-title">
        <h3><Truck size={16} aria-hidden="true" /> 납품 현황</h3>
        <small>발주일 기준 60일 초과 시 중요 관리 대상</small>
      </div>
      <table className="china-purchase-dialog-receipts" aria-label="납품 현황">
        <thead>
          <tr><th scope="col">납품차수</th><th scope="col">납품수량</th><th scope="col">납품일</th><th scope="col">발주 후 경과일</th><th scope="col">비고</th></tr>
        </thead>
        <tbody>
          {rounds.map(round => round.receipts.length
            ? [...round.receipts].sort((left, right) => left.shippedOn.localeCompare(right.shippedOn)).map((receipt, index) => {
              const days = purchaseElapsedDays(round.orderedOn, receipt.shippedOn)
              const shippedOn = purchaseShortDate(receipt.shippedOn)
              const knownDays = shippedOn !== '—' && purchaseShortDate(round.orderedOn) !== '—'
              const delayed = knownDays && days > PURCHASE_OVERDUE_DAYS
              return (
                <tr key={receipt.id}>
                  <td>{rounds.length > 1 && <span className="china-purchase-dialog-receipt-round">{round.number}차 발주</span>}<b>{index + 1}차 납품</b></td>
                  <td>{formatPurchaseQuantity(receipt.quantity)} ea</td>
                  <td>{shippedOn}</td>
                  <td className={cn(delayed && 'china-purchase-dialog-delayed')}>{knownDays ? `${days}일` : '—'}</td>
                  <td>
                    <span className={cn(delayed && 'china-purchase-dialog-delayed')}>
                      {delayed ? '지연 (60일 초과)' : knownDays ? '정상 납품' : '경과일 미등록'}
                    </span>
                    {receipt.documentNo && <small className="block break-all text-muted-foreground">{receipt.documentNo}</small>}
                    {receipt.trackingNumber && <small className="block break-all text-muted-foreground">송장 {receipt.trackingNumber}</small>}
                  </td>
                </tr>
              )
            })
            : <tr key={round.id}>
                <td><b className="china-purchase-dialog-pending">{round.number}차 발주</b></td>
                <td>—</td><td>—</td><td>—</td><td>납품 예정</td>
              </tr>)}
          {!rounds.length && <tr><td colSpan={5}>표시할 발주 이력이 없습니다.</td></tr>}
        </tbody>
      </table>
    </PurchaseDialog>
  )
}

export function ChinaPurchasePhotoDialog({ product, onClose }: {
  product: ChinaPurchaseProduct
  onClose: () => void
}) {
  const titleId = useId()
  return (
    <PurchaseDialog titleId={titleId} onClose={onClose}>
      <h2 id={titleId} className="china-purchase-dialog-photo-title">{product.sku}<span className="sr-only"> 상품 사진</span></h2>
      <div className="china-purchase-dialog-photo">
        <PurchasePhoto key={product.imageUrl} src={product.imageUrl} description={`${product.name || product.sku} 상품 사진`} />
      </div>
    </PurchaseDialog>
  )
}

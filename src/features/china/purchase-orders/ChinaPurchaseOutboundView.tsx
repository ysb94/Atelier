import { useId, useState, type ReactNode } from 'react'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { formatPurchaseQuantity, purchaseReceived, purchaseRemaining, type ChinaPurchaseProduct } from './china-purchase-model'

export function ChinaPurchaseOutboundView({ products, loading, notice, children }: {
  products: readonly ChinaPurchaseProduct[]
  loading: boolean
  notice?: ReactNode
  children: ReactNode
}) {
  const [adding, setAdding] = useState(false)
  const panelId = useId()

  return <>
    <div role="group" aria-label="출고작업 보기" className="mb-3 flex flex-wrap items-center gap-2">
      <div className="flex items-center gap-2">
        <Button type="button" variant="outline" size="sm" aria-controls={panelId} aria-pressed={!adding}
          className="aria-pressed:border-primary" onClick={() => setAdding(false)}>ALL PRODUCT</Button>
        <span aria-hidden="true" className="h-4 w-px bg-primary" />
      </div>
      <div className="flex items-center gap-2">
        <Button type="button" size="sm" aria-controls={panelId} aria-pressed={adding} onClick={() => setAdding(true)}>
          <Plus aria-hidden="true" />출고장 추가
        </Button>
        <span aria-hidden="true" className="h-4 w-px bg-primary" />
      </div>
    </div>
    {notice}
    <div id={panelId}>
      {adding ? children : <Card className="overflow-hidden p-0">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[440px] text-sm">
            <caption className="sr-only">전체 출고 품목</caption>
            <thead className="bg-primary text-primary-foreground"><tr>
              <th scope="col" className="px-3 py-2 text-left">품번</th>
              <th scope="col" className="px-3 py-2 text-left">상품명</th>
              <th scope="col" className="px-3 py-2 text-right">발주</th>
              <th scope="col" className="px-3 py-2 text-right">납품</th>
              <th scope="col" className="px-3 py-2 text-right">미입고</th>
            </tr></thead>
            <tbody>
              {products.map(product => {
                const totals = product.rounds.reduce((total, round) => ({
                  ordered: total.ordered + round.orderedQuantity,
                  received: total.received + purchaseReceived(round),
                  remaining: total.remaining + purchaseRemaining(round),
                }), { ordered: 0, received: 0, remaining: 0 })
                return <tr key={product.id} className="border-t border-border">
                  <th scope="row" className="px-3 py-2 text-left font-medium">{product.sku}</th>
                  <td className="px-3 py-2">{product.name}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatPurchaseQuantity(totals.ordered)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatPurchaseQuantity(totals.received)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatPurchaseQuantity(totals.remaining)}</td>
                </tr>
              })}
              {products.length === 0 && <tr><td colSpan={5} className="px-3 py-6 text-center text-muted-foreground">
                {loading ? '품목을 불러오는 중입니다.' : '표시할 품목이 없습니다.'}
              </td></tr>}
            </tbody>
          </table>
        </div>
      </Card>}
    </div>
  </>
}

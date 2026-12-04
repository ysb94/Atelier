import { useEffect, useId, useRef, useState } from 'react'
import { Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { validPurchaseShippingDate, type ChinaShipmentRegion, type ChinaShipmentStart } from './china-purchase-model'

export function ChinaShipmentStartDialog({ initialDate, initialRegion, regions, onManageRegions, onConfirm, onClose }: {
  initialDate: string
  initialRegion?: ChinaShipmentRegion
  regions: readonly ChinaShipmentRegion[]
  onManageRegions?: () => void
  onConfirm: (selection: ChinaShipmentStart) => void
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const dateInput = useRef<HTMLInputElement>(null)
  const titleId = useId()
  const regionLabelId = useId()
  const [shippedOn, setShippedOn] = useState(initialDate)
  const [regionId, setRegionId] = useState(initialRegion?.id)
  const shipmentRegion = regions.find(region => region.id === regionId)
  const valid = validPurchaseShippingDate(shippedOn)

  useEffect(() => {
    const element = dialog.current
    if (element && !element.open) {
      element.showModal()
      dateInput.current?.focus()
    }
    return () => element?.close()
  }, [])

  function close() {
    dialog.current?.close()
    onClose()
  }

  return <dialog ref={dialog} aria-labelledby={titleId} onCancel={event => { event.preventDefault(); close() }}
    className="fixed inset-0 m-auto h-fit max-h-[calc(100dvh_-_2rem)] w-[min(26rem,calc(100%_-_2rem))] overflow-y-auto rounded-xl border border-border bg-card p-0 text-card-foreground shadow-lg backdrop:bg-black/35">
    <div className="flex items-center justify-between bg-primary px-4 py-2 text-primary-foreground">
      <h2 id={titleId} className="text-sm font-semibold">출고장 추가</h2>
      <Button type="button" size="icon" variant="ghost"
        className="size-7 text-primary-foreground hover:bg-primary-foreground/15 hover:text-primary-foreground focus-visible:text-primary-foreground focus-visible:ring-current"
        aria-label="닫기" onClick={close}>
        <X className="size-4" aria-hidden="true" />
      </Button>
    </div>
    <form className="grid gap-4 p-4 text-sm" onSubmit={event => {
      event.preventDefault()
      if (!valid || !shipmentRegion) return
      close()
      onConfirm({ shippedOn, shipmentRegion })
    }}>
      <label className="grid gap-1.5 font-medium">
        선적일
        <Input ref={dateInput} type="date" value={shippedOn} required onChange={event => setShippedOn(event.currentTarget.value)} />
      </label>
      <fieldset aria-labelledby={regionLabelId} className="space-y-1.5">
        <legend className="font-medium">
          <span className="inline-flex items-center gap-1">
            <span id={regionLabelId}>출고 지역</span>
            {onManageRegions && <Button type="button" size="icon" variant="outline" className="size-5"
              aria-label="출고 지역 관리" title="출고 지역 관리" aria-haspopup="dialog" onClick={event => {
                event.currentTarget.focus({ preventScroll: true })
                onManageRegions()
              }}>
              <Plus className="size-3" aria-hidden="true" />
            </Button>}
          </span>
        </legend>
        {regions.length ? <div className="grid grid-cols-2 gap-2">
          {regions.map(region => <Button key={region.id} type="button" variant={regionId === region.id ? 'default' : 'outline'}
            className="h-auto min-h-9 min-w-0 whitespace-normal break-all py-2"
            aria-pressed={regionId === region.id} onClick={() => setRegionId(region.id)}>{region.name}</Button>)}
        </div> : <p className="text-muted-foreground">등록된 출고 지역이 없습니다. 출고 지역 관리에서 지역을 추가해 주세요.</p>}
      </fieldset>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={close}>취소</Button>
        <Button type="submit" disabled={!valid || !shipmentRegion}>확인</Button>
      </div>
    </form>
  </dialog>
}

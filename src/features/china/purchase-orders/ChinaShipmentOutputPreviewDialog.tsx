import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { formatPurchaseQuantity } from './china-purchase-model'
import { indexOutputItems, outputPage, pageForOutputBox, SHIPMENT_OUTPUT_PAGE_SIZE, type ChinaShipmentOutputItem } from './china-shipment-output-boxes'

export type { ChinaShipmentOutputItem } from './china-shipment-output-boxes'

const countFormat = new Intl.NumberFormat('ko-KR')

export function ChinaShipmentOutputPreviewDialog({ items, onClose }: {
  items: readonly ChinaShipmentOutputItem[]
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const captionId = useId()
  const [page, setPage] = useState(0n)
  const [selected, setSelected] = useState<ReadonlySet<bigint>>(() => new Set())
  const [merges, setMerges] = useState<readonly (readonly bigint[])[]>([])
  const { segments, boxCount, rowCount } = useMemo(() => indexOutputItems(items, merges), [items, merges])
  const pageCount = (rowCount + SHIPMENT_OUTPUT_PAGE_SIZE - 1n) / SHIPMENT_OUTPUT_PAGE_SIZE
  const lastPage = pageCount > 0n ? pageCount - 1n : 0n
  const visiblePage = page > lastPage ? lastPage : page
  const rows = useMemo(() => outputPage(segments, visiblePage), [segments, visiblePage])

  useEffect(() => {
    const element = dialog.current
    if (element && !element.open) element.showModal()
    return () => element?.close()
  }, [])

  function close() {
    dialog.current?.close()
    onClose()
  }

  function goToPage(next: bigint) {
    setPage(next)
    if (scroll.current) scroll.current.scrollTop = 0
  }

  function selectBox(id: bigint, checked: boolean) {
    setSelected(current => {
      const next = new Set(current)
      if (checked) next.add(id)
      else next.delete(id)
      return next
    })
  }

  function mergeBoxes() {
    if (selected.size < 2) return
    const ids = [...selected].sort((left, right) => left < right ? -1 : 1)
    setMerges(current => [...current, ids])
    setSelected(new Set())
    goToPage(pageForOutputBox(segments, ids[0]))
    scroll.current?.focus({ preventScroll: true })
  }

  function splitBox(id: bigint) {
    setMerges(current => current.filter(ids => ids[0] !== id))
    scroll.current?.focus({ preventScroll: true })
  }

  return <dialog ref={dialog} className="shipment-file-output-dialog" aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); close() }}>
    <div className="shipment-file-output-content">
      <header className="flex items-center justify-between gap-2 bg-primary px-4 py-2 text-primary-foreground">
        <h2 id={titleId} className="font-semibold">출력파일 미리보기</h2>
        <Button type="button" size="icon" variant="ghost" aria-label="닫기" autoFocus onClick={close}
          className="size-7 text-primary-foreground hover:bg-primary-foreground/15 hover:text-primary-foreground focus-visible:text-primary-foreground focus-visible:ring-current">
          <X className="size-4" aria-hidden="true" />
        </Button>
      </header>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-sm">
        <p className="font-medium">총 {countFormat.format(boxCount)}박스</p>
        <Button type="button" size="sm" variant="outline" disabled={selected.size < 2} onClick={mergeBoxes}>한 박스로 묶기</Button>
        {selected.size > 0 && <span className="text-muted-foreground">{countFormat.format(selected.size)}박스 선택</span>}
      </div>
      <div ref={scroll} className="shipment-file-output-scroll" role="region" aria-labelledby={captionId} tabIndex={0}>
        <table className="shipment-file-output-table">
          <caption id={captionId} className="sr-only">박스별 출력 목록</caption>
          <thead><tr><th scope="col">번호</th><th scope="col">품번</th><th scope="col">상품명</th><th scope="col">박스당 수량</th></tr></thead>
          <tbody>{rows.map(row => {
            const label = row.number === null ? '' : `SD-${row.number}`
            const id = row.id
            const item = row.items[0]
            return <tr key={row.key}>
              <td><div className="shipment-file-output-box">
                {id !== null && !row.merged && <input type="checkbox" aria-label={`${label} 선택`} checked={selected.has(id)}
                  onChange={event => selectBox(id, event.currentTarget.checked)} />}
                {label && <span>{label}</span>}
                {id !== null && row.merged && <Button type="button" size="sm" variant="outline"
                  aria-label={`${label} 묶기 해제`} onClick={() => splitBox(id)}>묶기 해제</Button>}
              </div></td>
              {row.merged ? <td colSpan={3} className="shipment-file-output-merged">
                <ul>{row.items.map((content, index) => <li key={index}>
                  <span>{content.sku}</span><span>{content.name}</span>
                  <span>{content.perBox === null ? '' : formatPurchaseQuantity(content.perBox)}</span>
                </li>)}</ul>
              </td> : <>
                <td>{item.sku}</td><td>{item.name}</td><td>{item.perBox === null ? '' : formatPurchaseQuantity(item.perBox)}</td>
              </>}
            </tr>
          })}</tbody>
        </table>
      </div>
      {pageCount > 1n && <nav className="flex flex-wrap items-center justify-center gap-2 px-4 py-2 text-sm" aria-label="출력 목록 페이지">
        <Button type="button" size="sm" variant="outline" disabled={visiblePage === 0n} onClick={() => goToPage(visiblePage - 1n)}>이전</Button>
        <span aria-live="polite">{countFormat.format(visiblePage + 1n)} / {countFormat.format(pageCount)} 페이지</span>
        <Button type="button" size="sm" variant="outline" disabled={visiblePage === lastPage} onClick={() => goToPage(visiblePage + 1n)}>다음</Button>
      </nav>}
    </div>
  </dialog>
}

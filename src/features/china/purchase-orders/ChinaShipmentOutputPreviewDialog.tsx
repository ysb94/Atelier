import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { formatPurchaseQuantity } from './china-purchase-model'

export type ChinaShipmentOutputItem = {
  sku?: string
  name: string
  packs: readonly { boxes: number | null; perBox: number | null }[]
}

const PAGE_SIZE = 100n
const countFormat = new Intl.NumberFormat('ko-KR')

function indexOutputItems(items: readonly ChinaShipmentOutputItem[]) {
  let boxCount = 0n
  let rowCount = 0n
  const groups = items.flatMap(({ sku, name, packs }) => {
    const numbered = packs.filter(pack => pack.boxes !== null)
    const displayPacks = numbered.length ? numbered : [{ boxes: null, perBox: packs.find(pack => pack.perBox !== null)?.perBox ?? null }]
    return displayPacks.map(({ boxes, perBox }) => {
      const count = boxes === null ? 0n : BigInt(boxes)
      const group = { sku, name, perBox, start: rowCount, firstBox: count > 0n ? boxCount + 1n : null }
      boxCount += count
      rowCount += count > 0n ? count : 1n
      return { ...group, end: rowCount }
    })
  })
  return { groups, boxCount, rowCount }
}

function outputPage(groups: ReturnType<typeof indexOutputItems>['groups'], page: bigint) {
  const start = page * PAGE_SIZE
  const end = start + PAGE_SIZE
  const rows = []
  for (const group of groups) {
    if (group.end <= start) continue
    if (group.start >= end) break
    for (let row = group.start > start ? group.start : start; row < group.end && row < end; row++) {
      const box = group.firstBox === null ? null : group.firstBox + row - group.start
      rows.push({ key: row.toString(), box, sku: group.sku, name: group.name, perBox: group.perBox })
    }
  }
  return rows
}

export function ChinaShipmentOutputPreviewDialog({ items, onClose }: {
  items: readonly ChinaShipmentOutputItem[]
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const captionId = useId()
  const [page, setPage] = useState(0n)
  const { groups, boxCount, rowCount } = useMemo(() => indexOutputItems(items), [items])
  const pageCount = (rowCount + PAGE_SIZE - 1n) / PAGE_SIZE
  const lastPage = pageCount > 0n ? pageCount - 1n : 0n
  const visiblePage = page > lastPage ? lastPage : page
  const rows = outputPage(groups, visiblePage)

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
      <p className="px-4 py-2 text-sm font-medium">총 {countFormat.format(boxCount)}박스</p>
      <div ref={scroll} className="shipment-file-output-scroll" role="region" aria-labelledby={captionId} tabIndex={0}>
        <table className="shipment-file-output-table">
          <caption id={captionId} className="sr-only">박스별 출력 목록</caption>
          <thead><tr><th scope="col">번호</th><th scope="col">품번</th><th scope="col">상품명</th><th scope="col">박스당 수량</th></tr></thead>
          <tbody>{rows.map(row => <tr key={row.key}>
            <td>{row.box !== null ? `SD-${row.box}` : ''}</td><td>{row.sku}</td><td>{row.name}</td>
            <td>{row.perBox !== null ? formatPurchaseQuantity(row.perBox) : ''}</td>
          </tr>)}</tbody>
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

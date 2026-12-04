import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { formatPurchaseQuantity } from './china-purchase-model'
import { outputPage, SHIPMENT_OUTPUT_PAGE_SIZE, type ShipmentOutputModel } from './china-shipment-output-boxes'

const countFormat = new Intl.NumberFormat('ko-KR')
export type ShipmentOutputMode = 'new' | 'issued'

export function ChinaShipmentOutputPreviewDialog({
  model, controls, footer, management, mode, canPreviewDraft, hasIssuedSummary, busy, error, onModeChange, onClose,
}: {
  model: ShipmentOutputModel
  controls?: ReactNode
  footer?: ReactNode
  management: ReactNode
  mode: ShipmentOutputMode
  canPreviewDraft: boolean
  hasIssuedSummary: boolean
  busy?: boolean
  error?: string
  onModeChange: (mode: ShipmentOutputMode) => void
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const captionId = useId()
  const tabsId = useId()
  const previousMode = useRef(mode)
  const [page, setPage] = useState(0n)
  const { segments, boxCount, rowCount } = model
  const pageCount = (rowCount + SHIPMENT_OUTPUT_PAGE_SIZE - 1n) / SHIPMENT_OUTPUT_PAGE_SIZE
  const lastPage = pageCount > 0n ? pageCount - 1n : 0n
  const visiblePage = page > lastPage ? lastPage : page
  const rows = useMemo(() => outputPage(segments, visiblePage), [segments, visiblePage])

  useEffect(() => {
    const element = dialog.current
    if (element && !element.open) element.showModal()
    return () => element?.close()
  }, [])

  useEffect(() => {
    if (previousMode.current === mode) return
    previousMode.current = mode
    window.document.getElementById(`${tabsId}-${mode}`)?.focus({ preventScroll: true })
  }, [mode, tabsId])

  function close() {
    if (busy) return
    dialog.current?.close()
    onClose()
  }

  function goToPage(next: bigint) {
    setPage(next)
    if (scroll.current) scroll.current.scrollTop = 0
  }

  function changeTabWithKeyboard(event: KeyboardEvent<HTMLButtonElement>) {
    if (busy || !canPreviewDraft || !hasIssuedSummary) return
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const next = event.key === 'Home' ? 'new' : event.key === 'End' ? 'issued' : mode === 'new' ? 'issued' : 'new'
    onModeChange(next)
  }

  return <dialog ref={dialog} className="shipment-file-output-dialog" aria-labelledby={titleId}
    onCancel={event => { if (event.target === event.currentTarget) { event.preventDefault(); close() } }}>
    <div className="shipment-file-output-content">
      <header className="flex items-center justify-between gap-2 bg-primary px-4 py-2 text-primary-foreground">
        <h2 id={titleId} className="font-semibold">출력파일 생성</h2>
        <Button type="button" size="icon" variant="ghost" aria-label="닫기" autoFocus disabled={busy} onClick={close}
          className="size-7 text-primary-foreground hover:bg-primary-foreground/15 hover:text-primary-foreground focus-visible:text-primary-foreground focus-visible:ring-current">
          <X className="size-4" aria-hidden="true" />
        </Button>
      </header>
      <div role="tablist" aria-label="출력 작업" className="shipment-file-output-tabs">
        {([{ id: 'new', label: '신규 발행', enabled: canPreviewDraft },
          { id: 'issued', label: '발행 관리', enabled: hasIssuedSummary }] as const).map(({ id, label, enabled }) =>
          <Button key={id} type="button" role="tab" id={`${tabsId}-${id}`} aria-selected={mode === id}
            aria-controls={`${tabsId}-${id}-panel`} aria-disabled={busy || !enabled || undefined}
            tabIndex={mode === id ? 0 : -1} size="sm" variant={mode === id ? 'default' : 'outline'}
            onKeyDown={changeTabWithKeyboard} onClick={() => { if (!busy && enabled) onModeChange(id) }}>{label}</Button>)}
      </div>
      {error && <p className="shipment-file-feedback px-4" role="alert">{error}</p>}
      <div role="tabpanel" id={`${tabsId}-new-panel`} aria-labelledby={`${tabsId}-new`}
        className="shipment-file-output-panel" hidden={mode !== 'new'}>
      {mode === 'new' && <>
      <p className="px-4 py-2 text-sm font-medium">총 {countFormat.format(boxCount)}박스</p>
      {controls}
      <div ref={scroll} className="shipment-file-output-scroll" role="region" aria-labelledby={captionId} tabIndex={0}>
        <table className="shipment-file-output-table">
          <caption id={captionId} className="sr-only">박스별 출력 목록</caption>
          <thead><tr><th scope="col">번호</th><th scope="col">품번</th><th scope="col">상품명</th><th scope="col">박스당 수량</th></tr></thead>
          <tbody>{rows.map(row => {
            const label = row.number === null ? '' : `SD-${row.number}`
            const item = row.items[0]
            return <tr key={row.key}>
              <td>{label}</td>
              {row.members ? <td colSpan={3} className="shipment-file-output-merged">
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
      {footer}
      </>}
      </div>
      <div role="tabpanel" id={`${tabsId}-issued-panel`} aria-labelledby={`${tabsId}-issued`}
        className="shipment-file-output-panel shipment-file-output-management" hidden={mode !== 'issued'}>
        {mode === 'issued' && management}
      </div>
    </div>
  </dialog>
}

import { Activity, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { Search, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { FilterTabs, type FilterTab } from '@/components/ui/filter-tabs'
import { Input } from '@/components/ui/input'
import { DraftMdOptionsProvider } from './DraftMdTeamCell'
import { DraftSheetColumnSettings } from './DraftSheetColumnSettings'
import { DraftSheetTable } from './DraftSheetTable'
import { moveDraftSheetColumn, saveDraftSheetLayout, type DraftSheetColumnId, type DraftSheetLayout } from './draft-sheet-layout'

export type DraftBoardMode = 'table' | 'card'

const viewTabs: FilterTab<DraftBoardMode>[] = [
  { value: 'table', label: '표 보기' },
  { value: 'card', label: '카드 보기' },
]

export function DraftBoardView({ layout, accountId, label, emptyMessage, search = '', searchEmpty, onSearchChange, folderControls, tableNotice, showRowOrder, onMoveRow, renderRows }: {
  layout: DraftSheetLayout
  accountId?: string
  label: string
  emptyMessage?: string
  search?: string
  searchEmpty?: boolean
  onSearchChange?: (value: string) => void
  folderControls?: ReactNode
  tableNotice?: ReactNode
  showRowOrder?: boolean
  onMoveRow?: (draftId: string, targetId: string, after: boolean) => void
  renderRows: (mode: DraftBoardMode) => ReactNode
}) {
  const [mode, setMode] = useState<DraftBoardMode>('table')
  const [layoutError, setLayoutError] = useState(false)
  const visibleColumns = layout.filter(column => column.visible).length + Number(Boolean(showRowOrder))
  const draggedRow = useRef<HTMLElement | null>(null)
  const dropRow = useRef<HTMLElement | null>(null)
  const searchInput = useRef<HTMLInputElement>(null)

  function clearDrop() {
    dropRow.current?.removeAttribute('data-row-drop')
    dropRow.current = null
  }

  function endRowDrag() {
    draggedRow.current?.removeAttribute('data-row-dragging')
    draggedRow.current = null
    clearDrop()
  }

  function startRowDrag(event: DragEvent<HTMLDivElement>) {
    if (!onMoveRow || !(event.target instanceof Element)) return
    const handle = event.target.closest('[data-draft-order-handle]')
    const row = handle?.closest<HTMLElement>('[data-draft-order-row]')
    if (!row?.dataset.draftOrderRow) return
    endRowDrag()
    draggedRow.current = row
    row.setAttribute('data-row-dragging', '')
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('application/x-atelier-draft-row', row.dataset.draftOrderRow)
  }

  function findDrop(event: DragEvent<HTMLDivElement>) {
    if (!onMoveRow || !draggedRow.current || !(event.target instanceof Element)) return null
    const row = event.target.closest<HTMLElement>('[data-draft-order-row]')
    const id = row?.dataset.draftOrderRow
    if (!row || !id || row === draggedRow.current || !event.currentTarget.contains(row)) return null
    const bounds = row.getBoundingClientRect()
    const grid = row.parentElement
    const horizontal = mode === 'card' && grid && getComputedStyle(grid).gridTemplateColumns.includes(' ')
    const after = horizontal ? event.clientX >= bounds.left + bounds.width / 2 : event.clientY >= bounds.top + bounds.height / 2
    return { row, id, after }
  }

  function showDrop(event: DragEvent<HTMLDivElement>) {
    const target = findDrop(event)
    if (!target) { clearDrop(); return }
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    if (dropRow.current !== target.row) clearDrop()
    dropRow.current = target.row
    const edge = target.after ? 'after' : 'before'
    if (target.row.dataset.rowDrop !== edge) target.row.dataset.rowDrop = edge
  }

  function commitDrop(event: DragEvent<HTMLDivElement>) {
    const target = findDrop(event)
    const id = draggedRow.current?.dataset.draftOrderRow
    endRowDrag()
    if (!target || !id) return
    event.preventDefault()
    onMoveRow?.(id, target.id, target.after)
  }

  function moveColumn(from: DraftSheetColumnId, target: DraftSheetColumnId, after: boolean) {
    if (!accountId) return
    const next = moveDraftSheetColumn(layout, from, target, after)
    if (next !== layout) setLayoutError(!saveDraftSheetLayout(accountId, next))
  }

  return <>
    <div role="group" aria-label="기획안 목록 도구" className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs">
      {onSearchChange && <div role="search" className="relative w-full min-w-0 sm:w-56 sm:flex-none">
        <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input ref={searchInput} type="search" aria-label="기획안 제품 검색" placeholder="상품명 · 기획안 번호 · 품번"
          value={search} onChange={event => onSearchChange(event.target.value)}
          className="h-8 pl-8 pr-8 text-xs [&::-webkit-search-cancel-button]:appearance-none" />
        {search && <Button type="button" size="icon" variant="ghost" aria-label="검색어 지우기"
          className="absolute inset-y-0 right-0 size-8 text-muted-foreground" onClick={() => {
            onSearchChange('')
            searchInput.current?.focus()
          }}><X aria-hidden="true" className="size-4" /></Button>}
      </div>}
      {folderControls && <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">{folderControls}</div>}
      <div className="ml-auto flex max-w-full flex-wrap items-center gap-1.5">
        <FilterTabs size="compact" tabs={viewTabs} value={mode} onChange={setMode} ariaLabel="기획안 보기 방식" />
        {mode === 'table' && <DraftSheetColumnSettings key={accountId} accountId={accountId} layout={layout} />}
      </div>
    </div>
    {mode === 'table' && tableNotice}
    {mode === 'table' && layoutError && <p role="alert" className="mb-2 text-right text-xs text-danger">브라우저에 열 순서를 저장하지 못했습니다.</p>}
    <div className="contents" onDragStart={startRowDrag} onDragOver={showDrop} onDrop={commitDrop} onDragEnd={endRowDrag}
      onDragLeave={event => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) clearDrop()
      }}>
      <Activity mode={mode === 'table' ? 'visible' : 'hidden'}>
        <div className="draft-board-scroll" role="region" aria-label={label} tabIndex={0}>
          <DraftSheetTable layout={layout} showRowOrder={showRowOrder} onMoveColumn={accountId ? moveColumn : undefined}
            caption="기획안별 샘플, 상품 정보 및 팀별 진행 현황">
            <DraftMdOptionsProvider><tbody>
              {emptyMessage ? <tr>
                <td colSpan={visibleColumns} className="bg-card px-4 py-10 text-center text-sm text-muted-foreground">
                  {emptyMessage}
                </td>
              </tr> : null}
              {(!emptyMessage || searchEmpty) && renderRows('table')}
            </tbody></DraftMdOptionsProvider>
          </DraftSheetTable>
        </div>
      </Activity>
      {mode === 'card' && <div className="draft-cards-region" role="region" aria-label={label}>
        {emptyMessage
          ? <p className="rounded-xl border border-border bg-card px-4 py-10 text-center text-sm text-muted-foreground">{emptyMessage}</p>
          : <div className="draft-cards-grid">{renderRows('card')}</div>}
      </div>}
    </div>
  </>
}

import { useEffect, useMemo, useRef } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { ProductThumb } from '@/components/products/ProductThumb'
import { OWNER_LABEL } from '@/lib/import/fields'
import { pickImageSources } from '@/lib/products/product-image'
import { productRepresentativeImagePath } from '@/lib/supabase/product-representative-images'
import { fieldValueKey } from '@/lib/products/style-fields'
import { cn } from '@/lib/utils'
import type { SheetColumn } from './sheet-linked-codes'
import type { SheetSort } from './sheet-sort'

export type SheetRow = {
  id: string
  styleNo: string
  /** fieldValueKey -> 화면에 보일 문자열 */
  values: Record<string, string>
  productImagePath?: string
  /** 관리 출처별 같은 코드의 값은 모든 열에서 같은 줄에 표시한다. */
  linked?: Record<string, string[]>
}

/** 첫 열 너비. 두 번째 열의 고정 위치와 반드시 같아야 한다. */
const COL0_WIDTH = 140
const STICKY_COL_COUNT = 2

/** 긴 값이 열을 끝없이 넓히지 않도록 막는다. */
const MAX_CELL_WIDTH = 260

type OwnerGroup = {
  id: string
  label: string
  span: number
  startCol: number
}

/**
 * 소유자 그룹. 가로 고정 열과 스크롤 열을 한 칸으로 묶지 않는다.
 * 묶으면 고정 열 헤더는 남고 그룹 라벨만 밀려 헤더가 어긋난다.
 */
function buildOwnerGroups(columns: SheetColumn[]): OwnerGroup[] {
  const groups: OwnerGroup[] = []
  for (let i = 0; i < columns.length; i++) {
    const column = columns[i]
    const group = column.group ?? (i < STICKY_COL_COUNT
      ? { id: 'pin', label: '상품 기본 정보' }
      : { id: column.owner, label: OWNER_LABEL[column.owner] })
    const last = groups[groups.length - 1]
    const crossesFreeze =
      last !== undefined &&
      last.startCol < STICKY_COL_COUNT &&
      i >= STICKY_COL_COUNT
    if (last && last.id === group.id && !crossesFreeze) last.span += 1
    else groups.push({ ...group, span: 1, startCol: i })
  }
  return groups
}

function stickyLeft(colIndex: number, grouped: boolean): number | string | undefined {
  if (colIndex === 0) return 0
  if (colIndex === 1) return grouped ? 'var(--sheet-first-column-width, 140px)' : COL0_WIDTH
  return undefined
}

function groupStickyLeft(group: OwnerGroup): number | string | undefined {
  if (group.startCol + group.span > STICKY_COL_COUNT) return undefined
  return stickyLeft(group.startCol, true)
}

function isNumericColumn(column: SheetColumn) {
  return column.type === 'number' || column.systemKey === 'onHand'
}

/**
 * 상품 데이터 표.
 * 행 또는 수정 버튼으로 단건 편집 서랍을 열 수 있다.
 * 칸마다 선택·편집 상태를 들지 않아서 열이 많아도 스크롤이 가볍다.
 * 범위를 끌어 복사하면 표 그대로 엑셀에 붙는다.
 */
export function SheetTable({
  columns,
  rows,
  showOwnerGroups = false,
  onRowOpen,
  sort = null,
  onSort,
}: {
  columns: SheetColumn[]
  rows: SheetRow[]
  showOwnerGroups?: boolean
  /** 행을 누르면 단건 수정 화면으로 연다. */
  onRowOpen?: (row: SheetRow) => void
  /** 지금 정렬 중인 열. 없으면 서버가 주는 M번호 순이다. */
  sort?: SheetSort | null
  /** 헤더를 누르면 그 열을 오름차순, 한 번 더 누르면 내림차순으로 바꾼다. */
  onSort?: (key: string) => void
}) {
  const ownerGroups = useMemo(
    () => (showOwnerGroups ? buildOwnerGroups(columns) : []),
    [showOwnerGroups, columns],
  )
  const grouped = ownerGroups.length > 0
  const scrollerRef = useRef<HTMLDivElement>(null)
  const firstHeadingRef = useRef<HTMLTableCellElement>(null)
  useEffect(() => {
    const scroller = scrollerRef.current
    const heading = firstHeadingRef.current
    if (!grouped || !scroller || !heading) return
    const update = () => scroller.style.setProperty('--sheet-first-column-width', heading.getBoundingClientRect().width + 'px')
    update()
    const observer = new ResizeObserver(update)
    observer.observe(heading)
    return () => observer.disconnect()
  }, [grouped])

  return (
    <div ref={scrollerRef} className={cn(
      'overflow-auto rounded-xl border border-border bg-card',
      grouped && 'max-h-[min(68vh,48rem)] [--sheet-pin-number:100px] [--sheet-pin-name:136px] sm:[--sheet-pin-number:140px] sm:[--sheet-pin-name:220px]',
    )}>
      <table className="min-w-full border-separate border-spacing-0 text-left text-[13px] tabular-nums">
        <thead className={grouped ? 'sticky top-0 z-20' : undefined}>
          {grouped ? (
            <tr>
              {ownerGroups.map((group, index) => {
                const left = groupStickyLeft(group)
                return (
                  <th
                    key={group.id + '-' + index}
                    scope="colgroup"
                    colSpan={group.span}
                    className={cn(
                      'whitespace-nowrap border-b border-r border-primary-foreground/20 bg-primary px-2.5 py-1 text-left text-[11px] font-medium text-primary-foreground',
                      left !== undefined && 'sticky z-30',
                    )}
                    style={left !== undefined ? { left } : undefined}
                  >
                    {group.label}
                  </th>
                )
              })}
              {onRowOpen ? (
                <th
                  className="border-b border-primary-foreground/20 bg-primary px-2.5 py-1 text-center text-[11px] font-medium text-primary-foreground"
                  colSpan={1}
                >
                  수정
                </th>
              ) : null}
            </tr>
          ) : null}
          <tr>
            {columns.map((column, colIndex) => {
              const left = stickyLeft(colIndex, grouped)
              const pinWidth = grouped && left !== undefined
                ? (colIndex === 0 ? 'var(--sheet-pin-number)' : 'var(--sheet-pin-name)')
                : undefined
              const key = fieldValueKey(column)
              const active = sort?.key === key
              const numeric = isNumericColumn(column)
              const nextDirection =
                active && sort.direction === 'asc' ? '내림차순' : '오름차순'
              return (
                <th
                  key={key}
                  ref={colIndex === 0 ? firstHeadingRef : undefined}
                  scope="col"
                  aria-sort={
                    active
                      ? sort.direction === 'asc'
                        ? 'ascending'
                        : 'descending'
                      : 'none'
                  }
                  className={cn(
                    'border-b border-primary-foreground/20 bg-primary p-0 font-semibold text-primary-foreground',
                    numeric && 'text-right',
                    colIndex === STICKY_COL_COUNT - 1 && 'border-r border-primary-foreground/25',
                    !grouped && 'sticky top-0 z-20',
                    left !== undefined && 'sticky z-30',
                  )}
                  style={{
                    left,
                    minWidth: pinWidth ?? (colIndex === 0 ? COL0_WIDTH : 96),
                  }}
                >
                  <button
                    type="button"
                    className={cn(
                      'flex w-full items-center gap-1.5 px-2.5 py-1.5 hover:bg-primary-foreground/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-foreground',
                      numeric ? 'flex-row-reverse text-right' : 'text-left',
                      active && 'bg-primary-foreground/15',
                    )}
                    style={pinWidth ? { maxWidth: pinWidth } : undefined}
                    title={`${column.label} ${nextDirection}`}
                    onClick={() => onSort?.(key)}
                  >
                    <span className={pinWidth ? 'truncate' : 'whitespace-nowrap'}>{column.label}</span>
                    {active ? (
                      sort.direction === 'asc' ? (
                        <ChevronUp className="size-3.5 shrink-0" aria-hidden />
                      ) : (
                        <ChevronDown className="size-3.5 shrink-0" aria-hidden />
                      )
                    ) : null}
                  </button>
                </th>
              )
            })}
            {onRowOpen ? (
              <th className={cn('w-16 border-b border-border bg-primary px-2 py-1.5 text-center font-medium text-primary-foreground', !grouped && 'sticky top-0 z-20')}>
                수정
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td
                colSpan={Math.max(columns.length + (onRowOpen ? 1 : 0), 1)}
                className="px-4 py-10 text-center text-muted-foreground"
              >
                조건에 맞는 상품이 없습니다.
              </td>
            </tr>
          ) : (
            rows.map((row) => (
              <tr
                key={row.id}
                className={cn(
                  'group/row hover:bg-muted/20 focus-within:bg-muted/20',
                  onRowOpen && 'cursor-pointer',
                )}
                onClick={onRowOpen ? () => onRowOpen(row) : undefined}
              >
                {columns.map((column, colIndex) => {
                  const key = fieldValueKey(column)
                  const left = stickyLeft(colIndex, grouped)
                  const maxWidth = grouped && left !== undefined
                    ? (colIndex === 0 ? 'var(--sheet-pin-number)' : 'var(--sheet-pin-name)')
                    : MAX_CELL_WIDTH
                  const display = row.values[key] ?? ''
                  const codeLines = row.linked?.[key]
                  const numeric = isNumericColumn(column)
                  const imageSources = column.type === 'image'
                    ? pickImageSources(display, row.styleNo, key, row.productImagePath) : []

                  return (
                    <td
                      key={key}
                      className={cn(
                        'border-b border-border px-0 py-0',
                        numeric && 'text-right tabular-nums',
                        grouped && column.group && 'align-top',
                        colIndex === STICKY_COL_COUNT - 1 && 'border-r border-border',
                        left !== undefined &&
                          'sticky z-10 bg-card group-hover/row:bg-[color-mix(in_srgb,var(--color-muted)_20%,var(--color-card))] group-focus-within/row:bg-[color-mix(in_srgb,var(--color-muted)_20%,var(--color-card))]',
                      )}
                      style={{ left }}
                    >
                      {column.type === 'image' ? (
                        <div className="flex h-8 items-center gap-2 px-2">
                          <ProductThumb
                            sources={imageSources}
                            alt={row.styleNo}
                          />
                          {!productRepresentativeImagePath(imageSources[0]) && <span className="truncate text-muted-foreground">
                            {display}
                          </span>}
                        </div>
                      ) : codeLines ? codeLines.map((line, index) => (
                        <div key={index} className={cn('h-8 truncate px-2.5 leading-8', index > 0 && 'border-t border-border/50')}
                          style={{ maxWidth: MAX_CELL_WIDTH }} title={line || undefined}>
                          {line || <span className="text-muted-foreground/50">—</span>}
                        </div>
                      )) : (
                        <div
                          className={cn('flex h-8 items-center px-2.5', numeric && 'justify-end',
                            key === 'styleNo' && 'font-mono text-xs font-medium text-muted-foreground',
                            key === 'name' && 'font-semibold text-foreground')}
                          style={{ maxWidth }}
                          title={display || undefined}
                        >
                          {display ? <span className="min-w-0 truncate">{display}</span> : (
                            <span className="text-muted-foreground/50">—</span>
                          )}
                        </div>
                      )}
                    </td>
                  )
                })}
                {onRowOpen ? (
                  <td className="border-b border-border px-2 py-0 text-center">
                    <button
                      type="button"
                      className="rounded px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      onClick={(event) => {
                        event.stopPropagation()
                        onRowOpen(row)
                      }}
                    >
                      수정
                    </button>
                  </td>
                ) : null}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  )
}

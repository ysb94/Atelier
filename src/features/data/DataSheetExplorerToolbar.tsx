import type { ReactNode } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { FilterBar } from '@/components/ui/filter-bar'

export type DataSheetCondition = {
  key: string
  label: string
  value: string
  remove: () => void
}

export function DataSheetExplorerToolbar({
  filters, conditions, onReset, range, tableSettings, summary,
}: {
  filters: ReactNode
  conditions: readonly DataSheetCondition[]
  onReset: () => void
  range: ReactNode
  tableSettings: ReactNode
  summary: ReactNode
}) {
  return (
    <FilterBar className="mb-3 min-w-0 gap-0 overflow-hidden p-0 shadow-none sm:flex-col sm:items-stretch">
      <div role="region" aria-label="상품 검색 및 필터" className="min-w-0 px-3 py-2.5 sm:px-4">
        <div className="grid grid-cols-2 gap-x-2 gap-y-1.5 sm:gap-x-3 md:grid-cols-4 xl:grid-cols-[minmax(12rem,1.5fr)_repeat(4,minmax(0,1fr))]">
          {filters}
        </div>
        {conditions.length > 0 && (
          <div role="group" aria-label="적용한 조건" className="mt-2 flex flex-wrap items-center gap-1.5">
            {conditions.map(({ key, label, value, remove }) => (
              <Button key={key} type="button" variant="outline" size="sm" className="h-7 max-w-full gap-1.5 px-2 text-xs shadow-none"
                aria-label={`${label} 해제`} aria-description={value} title={value} onClick={remove}>
                <span className="shrink-0 text-muted-foreground">{label}</span>
                <span className="min-w-0 truncate">{value}</span>
                <X className="size-3 shrink-0" aria-hidden />
              </Button>
            ))}
            <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={onReset}>조건 초기화</Button>
          </div>
        )}
      </div>
      <div role="region" aria-label="표 표시 설정"
        className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 border-t border-border px-3 py-2 sm:px-4">
        <div className="flex min-w-0 flex-wrap items-center gap-2 max-sm:basis-full">{range}</div>
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">{tableSettings}</div>
        <p role="status" className="ml-auto text-xs tabular-nums text-muted-foreground">{summary}</p>
      </div>
    </FilterBar>
  )
}

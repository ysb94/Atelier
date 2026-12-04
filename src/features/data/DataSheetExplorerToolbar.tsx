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
    <div className="mb-3 space-y-2">
      <FilterBar role="region" aria-label="상품 검색 및 필터" className="mb-0 shadow-none sm:flex-col sm:items-stretch">
        <div className="flex flex-wrap items-end gap-2">{filters}</div>
        {conditions.length > 0 && (
          <div role="group" aria-label="적용한 조건" className="flex flex-wrap items-center gap-1.5 border-t border-border pt-2">
            {conditions.map(({ key, label, value, remove }) => (
              <Button key={key} type="button" variant="outline" size="sm" className="h-7 max-w-full gap-1.5 px-2 text-xs"
                aria-label={`${label} 해제`} title={value} onClick={remove}>
                <span className="shrink-0 text-muted-foreground">{label}</span>
                <span className="min-w-0 truncate">{value}</span>
                <X className="size-3 shrink-0" aria-hidden />
              </Button>
            ))}
            <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={onReset}>조건 초기화</Button>
          </div>
        )}
      </FilterBar>
      <FilterBar role="region" aria-label="표 표시 설정" className="mb-0 gap-3 shadow-none">
        <div className="flex flex-wrap items-center gap-2">{range}</div>
        <div className="flex flex-wrap items-center gap-2">{tableSettings}</div>
        <p role="status" className="text-xs tabular-nums text-muted-foreground sm:ml-auto">{summary}</p>
      </FilterBar>
    </div>
  )
}

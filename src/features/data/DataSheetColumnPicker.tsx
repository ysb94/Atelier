import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Columns3 } from 'lucide-react'
import { useWorkspaceTabActivity } from '@/components/layout/workspace-tab-activity'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { OWNER_LABEL } from '@/lib/import/fields'
import { fieldValueKey } from '@/lib/products/style-fields'
import type { SheetColumn } from './sheet-linked-codes'

type Props = {
  columns: readonly SheetColumn[]
  hiddenKeys: readonly string[]
  lockedKeys: readonly string[]
  onChange: (hiddenKeys: string[]) => void
}

function searchable(value: string) {
  return value.normalize('NFKC').toLocaleLowerCase('ko')
}

function columnChoices(columns: readonly SheetColumn[], locked: Set<string>) {
  const entries = new Map<string, { key: string; name: string; group: string }>()
  const counts = new Map<string, number>()
  const lockedLabels = new Set<string>()
  for (const column of columns) {
    const key = fieldValueKey(column)
    if (locked.has(key)) {
      lockedLabels.add(column.label)
      continue
    }
    if (entries.has(key)) continue
    const group = column.group?.label ?? OWNER_LABEL[column.owner]
    entries.set(key, { key, name: column.label, group })
    const labelKey = JSON.stringify([group, column.label])
    counts.set(labelKey, (counts.get(labelKey) ?? 0) + 1)
  }
  const positions = new Map<string, number>()
  const choices = [...entries.values()].map(choice => {
    const labelKey = JSON.stringify([choice.group, choice.name])
    const position = (positions.get(labelKey) ?? 0) + 1
    positions.set(labelKey, position)
    const context = (counts.get(labelKey) ?? 0) > 1 ? choice.group + ' · ' + position : choice.group
    return { key: choice.key, name: choice.name, context, text: searchable(choice.name + ' ' + context) }
  })
  return { choices, lockedLabels }
}

export function DataSheetColumnPicker({ columns, hiddenKeys, lockedKeys, onChange }: Props) {
  const active = useWorkspaceTabActivity()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const dialogId = useId()
  const titleId = useId()
  const helpId = useId()

  useEffect(() => {
    const element = dialog.current
    if (!open || !element) return
    if (!active) {
      if (element.open) element.close()
      return
    }
    element.showModal()
    search.current?.focus()
    return () => { if (element.open) element.close() }
  }, [open, active])

  const locked = useMemo(() => new Set(lockedKeys), [lockedKeys])
  const hidden = new Set(hiddenKeys.filter(key => !locked.has(key)))
  const { choices, lockedLabels } = useMemo(() => columnChoices(columns, locked), [columns, locked])
  const searchTerms = searchable(query.trim()).split(/\s+/).filter(Boolean)
  const matches = searchTerms.length ? choices.filter(choice => searchTerms.every(term => choice.text.includes(term))) : choices

  function resetDialog() {
    setOpen(false)
    setQuery('')
  }

  function closePicker() {
    dialog.current?.close()
    resetDialog()
  }

  return <>
    <Button type="button" size="sm" variant="outline" aria-haspopup="dialog" aria-expanded={open}
      aria-controls={open ? dialogId : undefined} onClick={() => setOpen(true)}>
      <Columns3 className="size-4" aria-hidden="true" />
      열 표시 설정
    </Button>
    {open && <dialog ref={dialog} id={dialogId} aria-labelledby={titleId} aria-describedby={helpId}
      onClose={resetDialog}
      onKeyDown={event => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        closePicker()
      }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-auto rounded-xl border border-border bg-card p-0 text-foreground shadow-xl backdrop:bg-black/40">
      <header className="space-y-3 px-4 pb-3 pt-4">
        <h2 id={titleId} className="text-base font-semibold">열 표시 설정</h2>
        <p id={helpId} className="text-sm text-muted-foreground">
          {lockedLabels.size > 0 && <span className="block">{[...lockedLabels].join(' · ')} 열은 항상 표시됩니다.</span>}
          체크를 끄면 해당 열을 숨깁니다.
        </p>
        <Input ref={search} type="search" aria-label="열 이름 검색" placeholder="열 이름 검색"
          value={query} onChange={event => setQuery(event.currentTarget.value)} />
      </header>
      <div className="mx-4 max-h-[min(48dvh,24rem)] overflow-y-auto overscroll-contain rounded-md border border-border">
        {matches.length ? <ul className="divide-y divide-border" aria-label="표시할 열">
          {matches.map(({ key, name, context }) => <li key={key}>
            <label className="flex min-w-0 cursor-pointer items-start gap-3 px-3 py-2 hover:bg-muted">
              <input type="checkbox" checked={!hidden.has(key)}
                className="mt-0.5 size-4 shrink-0 accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                onChange={event => {
                  if (event.currentTarget.checked) hidden.delete(key)
                  else hidden.add(key)
                  onChange([...hidden])
                }} />
              <span className="min-w-0 break-words">
                <span className="block text-sm">{name}</span>
                <span className="block text-xs text-muted-foreground">{context}</span>
              </span>
            </label>
          </li>)}
        </ul> : <p role="status" className="px-3 py-4 text-sm text-muted-foreground">
          {choices.length > 0 ? '검색에 맞는 열이 없습니다.' : '표시 여부를 바꿀 수 있는 열이 없습니다.'}
        </p>}
      </div>
      <footer className="flex flex-wrap justify-between gap-2 px-4 py-3">
        <Button type="button" size="sm" variant="outline" disabled={hidden.size === 0} onClick={() => onChange([])}>
          전체 열 다시 표시
        </Button>
        <Button type="button" size="sm" onClick={closePicker}>닫기</Button>
      </footer>
    </dialog>}
  </>
}

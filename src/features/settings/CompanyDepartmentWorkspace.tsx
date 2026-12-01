import { useId, useState, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ChevronRight, Plus } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { departmentGroups } from '@/lib/company/department-organization'
import { useRenderWatch } from '@/lib/diagnostics'
import { createDepartment, saveDepartmentWorkPart, updateDepartment, type Department } from '@/lib/supabase/profiles'
import { cn, formatNumber } from '@/lib/utils'

type DepartmentGroup = ReturnType<typeof departmentGroups<Department>>[number]
type WorkPart = DepartmentGroup['parts'][number]
type Editor = { groupKey: string; part?: WorkPart; root?: boolean }

function NameForm({ label, initialName = '', existingNames, pending, onSubmit, onCancel }: {
  label: string
  initialName?: string
  existingNames: string[]
  pending: boolean
  onSubmit: (name: string) => void
  onCancel: () => void
}) {
  const inputId = useId()
  const [name, setName] = useState(initialName)
  const [error, setError] = useState('')
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    const trimmed = name.trim()
    if (!trimmed) { setError('이름을 입력해 주세요.'); return }
    if (existingNames.some(existing => existing.trim().toLocaleLowerCase('ko') === trimmed.toLocaleLowerCase('ko'))) {
      setError('같은 이름이 이미 있습니다.')
      return
    }
    onSubmit(trimmed)
  }
  return (
    <form className="space-y-2 py-3" onSubmit={submit}>
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-[1_1_10rem] space-y-1.5">
          <label htmlFor={inputId} className="block text-xs text-muted-foreground">{label}</label>
          <Input id={inputId} autoFocus value={name} maxLength={40} disabled={pending}
            aria-invalid={Boolean(error)} aria-describedby={error ? `${inputId}-error` : undefined}
            onChange={event => { setName(event.target.value); setError('') }} />
        </div>
        <div className="flex gap-2">
          <Button type="submit" disabled={pending}>{pending ? '저장 중…' : '저장'}</Button>
          <Button type="button" variant="outline" disabled={pending} onClick={onCancel}>취소</Button>
        </div>
      </div>
      {error && <p id={`${inputId}-error`} role="alert" className="text-xs text-danger">{error}</p>}
    </form>
  )
}

export function CompanyDepartmentWorkspace({ departments: source, canManageDepartments }: { departments: Department[]; canManageDepartments: boolean }) {
  useRenderWatch('CompanyDepartmentWorkspace')
  const queryClient = useQueryClient()
  const regionId = useId()
  const departments = departmentGroups(source)
  const roots = departments.flatMap(group => group.root ? [group.root] : [])
  const [opened, setOpened] = useState<ReadonlyMap<string, boolean>>(new Map())
  const [addingDepartment, setAddingDepartment] = useState(false)
  const [editor, setEditor] = useState<Editor | null>(null)
  const [notice, setNotice] = useState('')
  const save = useMutation({
    mutationFn: async ({ write }: { write: () => Promise<unknown>; notice: string }) => write(),
    onSuccess: async (_, input) => {
      await Promise.all(['departments', 'manageable-profiles', 'orgChartMembers'].map(key => queryClient.invalidateQueries({ queryKey: [key] })))
      setAddingDepartment(false)
      setEditor(null)
      setNotice(input.notice)
    },
    onError: () => { void queryClient.invalidateQueries({ queryKey: ['departments'] }) },
  })
  const pending = save.isPending

  function setExpanded(key: string, expanded: boolean) {
    setOpened(previous => new Map(previous).set(key, expanded))
  }
  function openEditor(next: Editor | null) {
    save.reset()
    setEditor(next)
  }
  function applyPart(group: DepartmentGroup, name: string, part?: WorkPart, isActive = part?.record.isActive ?? true) {
    const reference = part?.record ?? group.root ?? group.parts[0].record
    save.mutate({
      write: () => saveDepartmentWorkPart({ referenceId: reference.id, name, isActive, previous: part && { name: part.name, isActive: part.record.isActive } }),
      notice: `${group.name} · ${name} 업무 파트를 저장했습니다.`,
    })
  }
  function moveDepartment(department: Department, offset: number) {
    const neighbor = roots[roots.indexOf(department) + offset]
    if (!neighbor) return
    save.mutate({ write: async () => {
      await updateDepartment(department.id, { sortOrder: neighbor.sortOrder })
      await updateDepartment(neighbor.id, { sortOrder: department.sortOrder })
    }, notice: '부서 순서를 변경했습니다.' })
  }

  return (
    <section className="space-y-4" aria-label="회사 부서와 업무 파트">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold tracking-tight">회사 부서</h2>
        {canManageDepartments && <Button type="button" disabled={pending || addingDepartment} onClick={() => { openEditor(null); setAddingDepartment(true) }}>
          <Plus className="size-4" aria-hidden="true" />부서 추가
        </Button>}
      </div>
      {addingDepartment && <NameForm label="부서 이름" existingNames={departments.filter(group => group.root).flatMap(group => [group.name, group.key])}
        pending={pending} onSubmit={name => save.mutate({ write: () => createDepartment(name), notice: `${name} 부서를 추가했습니다.` })}
        onCancel={() => { setAddingDepartment(false); save.reset() }} />}
      {save.isError && <p role="alert" className="text-sm text-danger">{save.error.message || '저장하지 못했습니다. 다시 시도해 주세요.'}</p>}
      <div className="space-y-3">
        {departments.map((group, index) => {
          const { root, parts } = group
          const expanded = opened.get(group.key) ?? parts.length > 0
          const active = root?.isActive || parts.some(part => part.record.isActive)
          const editing = editor?.groupKey === group.key
          const panelId = `${regionId}-${index}`
          return (
            <Card key={group.key} data-department-id={root?.id} data-department-group={group.key}>
              <Button type="button" variant="ghost" className="h-auto w-full min-w-0 justify-start gap-2 rounded-xl px-3 py-4 text-left sm:px-4"
                aria-label={`${group.name} 업무 파트 ${expanded ? '접기' : '펼치기'}`}
                aria-expanded={expanded} aria-controls={panelId} onClick={() => setExpanded(group.key, !expanded)}>
                <ChevronRight className={cn('size-4 shrink-0 text-muted-foreground transition-transform', expanded && 'rotate-90')} aria-hidden="true" />
                <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1.5">
                  <span className="break-words font-medium">{group.name}</span>
                  <Badge variant={active ? 'outline' : 'muted'}>{active ? '사용 중' : '중지'}</Badge>
                  <span className="basis-full text-xs font-normal text-muted-foreground sm:ml-auto sm:basis-auto">
                    업무 파트 {parts.length ? formatNumber(parts.length) : '없음'}
                  </span>
                </span>
              </Button>
              <div id={panelId} hidden={!expanded} className="mb-4 ml-5 mr-3 border-l border-border pl-3 sm:ml-6 sm:mr-4 sm:pl-4">
                {root && editing && editor.root && <NameForm label="부서 이름" initialName={group.name}
                  existingNames={departments.filter(item => item.key !== group.key).flatMap(item => [item.name, item.key])} pending={pending}
                  onSubmit={name => save.mutate({ write: () => updateDepartment(root.id, { name }), notice: `${name} 부서 이름을 저장했습니다.` })}
                  onCancel={() => openEditor(null)} />}
                {!parts.length && <p className="py-2 text-xs text-muted-foreground">등록된 업무 파트 없음</p>}
                <div className="divide-y divide-border">
                  {parts.map(part => editing && editor.part?.record.id === part.record.id ? (
                    <NameForm key={part.record.id} label="업무 파트 이름" initialName={editor.part.name}
                      existingNames={parts.filter(item => item !== part).map(item => item.name)} pending={pending}
                      onSubmit={name => applyPart(group, name, editor.part)} onCancel={() => openEditor(null)} />
                  ) : (
                    <div key={part.record.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-3">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <span className="break-words text-sm">{part.name}</span>
                        {!part.record.isActive && <Badge variant="muted">중지</Badge>}
                      </div>
                      <div className="ml-auto flex shrink-0 gap-1">
                        <Button type="button" size="sm" variant="ghost" disabled={pending} className="text-muted-foreground"
                          aria-label={`${part.name} 이름 변경`} onClick={() => { setAddingDepartment(false); openEditor({ groupKey: group.key, part }) }}>이름 변경</Button>
                        {canManageDepartments && <Button type="button" size="sm" variant="ghost" disabled={pending} className="text-muted-foreground"
                          aria-label={`${part.name} ${part.record.isActive ? '중지' : '사용'}`} onClick={() => applyPart(group, part.name, part, !part.record.isActive)}>{part.record.isActive ? '중지' : '사용'}</Button>}
                      </div>
                    </div>
                  ))}
                </div>
                {editing && !editor.part && !editor.root ? (
                  <NameForm key={`${group.key}-new`} label="업무 파트 이름" existingNames={parts.map(part => part.name)} pending={pending}
                    onSubmit={name => applyPart(group, name)} onCancel={() => openEditor(null)} />
                ) : (
                  <div className="flex flex-wrap gap-1 pt-2">
                    <Button type="button" size="sm" variant="outline" disabled={pending} className="text-primary"
                      onClick={() => { setAddingDepartment(false); openEditor({ groupKey: group.key }) }}><Plus className="size-3.5" aria-hidden="true" />업무 파트 추가</Button>
                    {root && canManageDepartments && <>
                      <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => { setAddingDepartment(false); openEditor({ groupKey: group.key, root: true }) }}>부서 이름 변경</Button>
                      <Button type="button" size="sm" variant="ghost" disabled={pending || roots[0] === root} onClick={() => moveDepartment(root, -1)}>위로</Button>
                      <Button type="button" size="sm" variant="ghost" disabled={pending || roots.at(-1) === root} onClick={() => moveDepartment(root, 1)}>아래로</Button>
                      <Button type="button" size="sm" variant="ghost" disabled={pending}
                        onClick={() => save.mutate({ write: () => updateDepartment(root.id, { isActive: !root.isActive }), notice: `${group.name} 부서 상태를 저장했습니다.` })}>{root.isActive ? '부서 중지' : '부서 사용'}</Button>
                    </>}
                  </div>
                )}
              </div>
            </Card>
          )
        })}
      </div>
      {departments.length === 0 && <p className="text-sm text-muted-foreground">등록된 부서가 없습니다.</p>}
      <p role="status" aria-live="polite" className="min-h-4 text-xs text-muted-foreground">{notice}</p>
    </section>
  )
}

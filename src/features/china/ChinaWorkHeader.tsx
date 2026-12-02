import { useEffect, useId, useRef, useState } from 'react'
import { Bell, PackageCheck, Settings, X } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { WorkspaceTabOverlay } from '@/components/layout/workspace-tab-overlay'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { EmployeeDirectoryColumns } from '@/components/ui/employee-directory-columns'
import { Input } from '@/components/ui/input'
import { useChatDirectory } from '@/features/chat/use-chat'
import { useDepartmentDisplayNameResolver } from '@/lib/company/use-department-display-name'
import { useAuth } from '@/lib/supabase/auth'

export function ChinaWorkHeader() {
  return <PageHeader title="중국 업무" description="같은 상품의 샘플 회차를 한 묶음으로 표시합니다. 발송하면 기획안 회차에 발송일이 남습니다." />
}

export type ChinaPurchaseSettings = {
  recipientIds: readonly string[]
  completionHandlerIds: readonly string[]
}

type SettingsProps = {
  actorId: string
  settings: ChinaPurchaseSettings
  onSave: (settings: ChinaPurchaseSettings) => void
}

export function ChinaWorkSettingsButton(props: SettingsProps) {
  const [settingsOpen, setSettingsOpen] = useState(false)

  return (
    <>
      <Button type="button" variant="ghost" size="icon" className="shrink-0"
        aria-label="중국 업무 설정" aria-haspopup="dialog" onClick={() => setSettingsOpen(true)}>
        <Settings className="size-4" aria-hidden="true" />
      </Button>
      {settingsOpen && <WorkspaceTabOverlay>
        <ChinaWorkSettingsDialog {...props} onClose={() => setSettingsOpen(false)} />
      </WorkspaceTabOverlay>}
    </>
  )
}

function ChinaWorkSettingsDialog({ actorId, settings, onSave, onClose }: SettingsProps & { onClose: () => void }) {
  const { profile, session } = useAuth()
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [scope, setScope] = useState<keyof ChinaPurchaseSettings>('recipientIds')
  const [selection, setSelection] = useState(settings)
  const [search, setSearch] = useState('')
  const directory = useChatDirectory(true, { actorId, retry: false })
  const resolveDepartmentName = useDepartmentDisplayNameResolver(false)
  const self = profile?.status === 'active' && profile.id === actorId && session?.user.id === actorId ? profile : null
  const directoryPeople = directory.data ?? []
  const people = self && !directoryPeople.some(person => person.profileId === self.id)
    ? [{
      profileId: self.id,
      displayName: self.displayName?.trim() || '이름 없음',
      departmentName: resolveDepartmentName(self.departmentName || self.departmentId),
      position: self.position,
    }, ...directoryPeople]
    : directoryPeople
  const selected = people.filter(person => selection[scope].includes(person.profileId))
  const searchTerm = search.trim().toLocaleLowerCase()
  const personName = (person: (typeof people)[number]) => person.profileId === self?.id ? `${person.displayName} (본인)` : person.displayName
  const filtered = people.filter(person => [personName(person), person.departmentName, person.position]
    .some(value => value?.toLocaleLowerCase().includes(searchTerm)))

  function togglePerson(id: string) {
    setSelection(current => ({
      ...current,
      [scope]: current[scope].includes(id) ? current[scope].filter(personId => personId !== id) : [...current[scope], id],
    }))
  }

  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])

  function close() {
    dialog.current?.close()
    onClose()
  }

  return (
    <dialog ref={dialog} aria-labelledby={titleId} onCancel={event => { event.preventDefault(); close() }}
      className="fixed inset-0 m-auto h-fit max-h-[90dvh] w-[calc(100%_-_2rem)] max-w-2xl overflow-y-auto rounded-xl border border-border bg-card p-0 text-card-foreground shadow-xl backdrop:bg-black/40">
      <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
        <h2 id={titleId} className="text-base font-semibold">발주서 설정</h2>
        <Button type="button" variant="ghost" size="icon" aria-label="닫기" onClick={close}>
          <X className="size-4" aria-hidden="true" />
        </Button>
      </header>
      <form className="space-y-4 p-4" onSubmit={event => {
        event.preventDefault()
        if (!directory.isSuccess) return
        const eligibleIds = new Set(people.map(person => person.profileId))
        onSave({
          recipientIds: selection.recipientIds.filter(id => eligibleIds.has(id)),
          completionHandlerIds: selection.completionHandlerIds.filter(id => eligibleIds.has(id)),
        })
        close()
      }}>
        <div className="grid gap-2 sm:grid-cols-2" role="group" aria-label="설정 항목">
          <Button type="button" variant={scope === 'recipientIds' ? 'default' : 'outline'} aria-pressed={scope === 'recipientIds'}
            onClick={() => { setScope('recipientIds'); setSearch('') }}>
            <Bell className="size-4" aria-hidden="true" /> 확인요청 알림 수신자
          </Button>
          <Button type="button" variant={scope === 'completionHandlerIds' ? 'default' : 'outline'} aria-pressed={scope === 'completionHandlerIds'}
            onClick={() => { setScope('completionHandlerIds'); setSearch('') }}>
            <PackageCheck className="size-4" aria-hidden="true" /> 입고완료 처리 담당자
          </Button>
        </div>
        {directory.isPending ? <p role="status" className="text-sm text-muted-foreground">직원 목록을 불러오는 중입니다.</p>
          : directory.isError ? <div role="alert" className="space-y-2 text-sm text-danger">
            <p>직원 목록을 불러오지 못했습니다.</p>
            <Button type="button" variant="outline" size="sm" onClick={() => void directory.refetch()}>다시 불러오기</Button>
          </div> : <>
            <p className="text-sm text-muted-foreground">{scope === 'recipientIds'
              ? '확인요청에 댓글이 등록됐을 때 알림을 받을 직원입니다.'
              : '발주서에서 입고완료를 처리할 수 있는 직원입니다.'}</p>
            <div className="min-h-7" role="group" aria-label="선택한 직원">
              {selected.length ? <ul className="flex flex-wrap gap-2">
                {selected.map(person => <li key={person.profileId}>
                  <Badge className="gap-1 pr-1">
                    {personName(person)}
                    <Button type="button" variant="ghost" size="icon" className="size-5 rounded-full text-current"
                      aria-label={`${personName(person)} 선택 해제`} onClick={() => togglePerson(person.profileId)}><X className="size-3" aria-hidden="true" /></Button>
                  </Badge>
                </li>)}
              </ul> : <p className="text-sm text-muted-foreground">선택한 직원이 없습니다.</p>}
            </div>
            <Input type="search" aria-label="직원 검색" placeholder="직원 이름 또는 부서 검색" value={search} onChange={event => setSearch(event.target.value)} />
            <div className="rounded-md border border-border p-2">
              {filtered.length ? <EmployeeDirectoryColumns
                people={filtered.map(person => ({ id: person.profileId, name: personName(person), department: person.departmentName, position: person.position }))}
                isSelected={id => selection[scope].includes(id)} onSelect={togglePerson} className="max-h-[35dvh] overflow-y-auto" />
                : <p className="py-3 text-center text-sm text-muted-foreground">일치하는 직원이 없습니다.</p>}
            </div>
          </>}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
          <span className="text-xs text-muted-foreground">미리보기 설정</span>
          <div className="ml-auto flex gap-2">
            <Button type="button" variant="outline" size="sm" onClick={close}>취소</Button>
            <Button type="submit" size="sm" disabled={!directory.isSuccess}>저장</Button>
          </div>
        </div>
      </form>
    </dialog>
  )
}

import { useId, useMemo, useState } from 'react'
import { ArrowRight, GripVertical } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Select } from '@/components/ui/input'
import { departmentGroups, departmentLabels } from '@/lib/company/department-organization'
import type { Department, MemberDepartmentChange, Profile } from '@/lib/supabase/profiles'
import { cn } from '@/lib/utils'

type AssignmentMember = Pick<Profile, 'id' | 'displayName' | 'email' | 'departmentId' | 'departmentName'>
const memberName = (member: AssignmentMember) => member.displayName || member.email

export function MemberAssignmentBoard({ members, departments, onClose, onSave }: {
  members: AssignmentMember[]
  departments: Department[]
  onClose: () => void
  onSave: (changes: MemberDepartmentChange[]) => Promise<void>
}) {
  const titleId = useId()
  const [drafts, setDrafts] = useState<Map<string, MemberDepartmentChange>>(new Map())
  const [dragging, setDragging] = useState<string | null>(null)
  const [hovered, setHovered] = useState<string | null | undefined>(undefined)
  const [moving, setMoving] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const labels = useMemo(() => departmentLabels(departments), [departments])
  const groups = useMemo(() => departmentGroups(departments), [departments])
  const byId = useMemo(() => new Map(members.map(member => [member.id, member])), [members])
  const activeIds = useMemo(() => new Set(departments.filter(dept => dept.isActive).map(dept => dept.id)), [departments])
  const assigned = new Map<string | null, AssignmentMember[]>()
  for (const member of members) {
    const draft = drafts.get(member.id)
    const effective = draft ? draft.departmentId : member.departmentId
    const key = effective && labels.has(effective) ? effective : null
    const roster = assigned.get(key) ?? []
    roster.push(member)
    assigned.set(key, roster)
  }

  function restore(id: string) {
    setDrafts(previous => {
      const next = new Map(previous)
      next.delete(id)
      return next
    })
    setError('')
  }

  function move(id: string, destination: string | null) {
    const member = byId.get(id)
    if (saving || !member || (destination && !activeIds.has(destination))) return
    setDrafts(previous => {
      const existing = previous.get(id)
      const original = existing ? existing.previousDepartmentId : member.departmentId
      const next = new Map(previous)
      if (original === destination) next.delete(id)
      else next.set(id, { profileId: id, previousDepartmentId: original, departmentId: destination })
      return next
    })
    setMoving(null)
    setNotice('')
    setError('')
  }

  async function save() {
    if (saving || drafts.size === 0) return
    setSaving(true)
    setError('')
    try {
      await onSave([...drafts.values()])
      setNotice(`${drafts.size}명의 소속을 저장했습니다.`)
      setDrafts(new Map())
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '직원 배치를 저장하지 못했습니다.')
    } finally {
      setSaving(false)
    }
  }

  function renderColumn(departmentId: string | null, name: string, groupName?: string) {
    const roster = assigned.get(departmentId) ?? []
    const canDrop = departmentId === null || activeIds.has(departmentId)
    return <section key={departmentId ?? 'unassigned'} aria-label={`${groupName ? `${groupName} · ` : ''}${name} 배치 열`}
      className={cn('min-h-28 min-w-0 space-y-2 rounded-lg border border-border bg-muted/20 p-3', hovered === departmentId && 'border-primary bg-primary/5')}
      onDragOver={event => {
        if (!dragging || !canDrop || saving) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        setHovered(departmentId)
      }}
      onDragLeave={event => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setHovered(undefined)
      }}
      onDrop={event => {
        if (!dragging || !canDrop || saving) return
        event.preventDefault()
        move(dragging, departmentId)
        setDragging(null)
        setHovered(undefined)
      }}>
      <header className="flex min-w-0 flex-wrap items-center gap-2">
        <h4 className="font-medium [overflow-wrap:anywhere]">{name}</h4>
        <Badge variant="muted">{roster.length}명</Badge>
        {!canDrop && <span className="text-xs text-muted-foreground">중지</span>}
      </header>
      {roster.length === 0 && <p className="text-sm text-muted-foreground">배치된 직원 없음</p>}
      {roster.length > 0 && <ul className="space-y-2">
        {roster.map(member => <li key={member.id} draggable={!saving && moving !== member.id}
          className={cn('rounded-md border border-border bg-card p-2 text-sm', !saving && 'cursor-grab', dragging === member.id && 'opacity-50')}
          onDragStart={event => {
            if (saving) return
            event.dataTransfer.setData('text/plain', member.id)
            event.dataTransfer.effectAllowed = 'move'
            setDragging(member.id)
          }}
          onDragEnd={() => { setDragging(null); setHovered(undefined) }}>
          <div className="flex items-start gap-2">
            <GripVertical aria-hidden="true" className="mt-1 size-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <p className="break-words font-medium">{memberName(member)}</p>
              <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{member.email}</p>
            </div>
            <Button type="button" variant="ghost" size="sm" disabled={saving} aria-expanded={moving === member.id}
              aria-label={`${memberName(member)} (${member.email}) 이동`} onClick={() => setMoving(moving === member.id ? null : member.id)}>이동</Button>
          </div>
          {moving === member.id && <Select className="mt-2" autoFocus value="" aria-label={`${member.email} 이동할 소속 선택`}
            onChange={event => move(member.id, event.target.value === '__unassigned__' ? null : event.target.value)}>
            <option value="" disabled>이동할 소속 선택</option>
            {departmentId !== null && <option value="__unassigned__">소속 미지정</option>}
            {departments.filter(dept => dept.isActive && dept.id !== departmentId).map(dept => (
              <option key={dept.id} value={dept.id}>{labels.get(dept.id) ?? dept.name}</option>
            ))}
          </Select>}
        </li>)}
      </ul>}
    </section>
  }

  return <section className="space-y-4" aria-labelledby={titleId}>
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 id={titleId} className="text-base font-semibold">배치 편집</h2>
        <p className="text-sm text-muted-foreground">직원 카드를 원하는 부서나 업무 파트로 옮긴 뒤 배치 저장을 눌러 주세요.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" disabled={saving} onClick={onClose}>{drafts.size ? '변경 취소하고 닫기' : '배치 편집 닫기'}</Button>
        <Button type="button" disabled={saving || drafts.size === 0} onClick={() => void save()}>{saving ? '저장 중…' : '배치 저장'}</Button>
      </div>
    </header>
    {notice && <p role="status" className="text-sm text-success">{notice}</p>}
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    {drafts.size > 0 && <Card className="space-y-2 p-3">
      <h3 className="font-semibold">저장할 이동 {drafts.size}건</h3>
      <ul className="divide-y divide-border text-sm" aria-label="저장할 이동 내역">
        {[...drafts.values()].map(change => {
          const member = byId.get(change.profileId)
          const from = change.previousDepartmentId ? labels.get(change.previousDepartmentId) ?? member?.departmentName ?? '기존 소속' : '소속 미지정'
          const to = change.departmentId ? labels.get(change.departmentId) ?? '부서 확인 필요' : '소속 미지정'
          return <li key={change.profileId} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
            <span className="min-w-0 break-words font-medium">{member ? memberName(member) : '직원 확인 필요'}{member && <span className="ml-2 text-xs font-normal text-muted-foreground">{member.email}</span>}</span>
            <span className="flex min-w-0 flex-wrap items-center gap-1 text-muted-foreground">{from}<ArrowRight aria-label="에서" className="size-4 shrink-0" />{to}</span>
            <Button type="button" variant="ghost" size="sm" disabled={saving} className="ml-auto" aria-label={`${member?.email ?? '직원'} 이동 되돌리기`} onClick={() => restore(change.profileId)}>되돌리기</Button>
          </li>
        })}
      </ul>
    </Card>}
    <div className="grid items-start gap-3 md:grid-cols-2 xl:grid-cols-3">
      {groups.map(group => {
        const parts = group.parts.filter(part => part.record.isActive || assigned.has(part.record.id))
        const root = group.root && (group.root.isActive || assigned.has(group.root.id)) ? group.root : null
        if (!root && parts.length === 0) return null
        if (parts.length === 0) return root && renderColumn(root.id, group.name)
        return <Card key={group.key} className="space-y-2 p-3 md:col-span-2">
          <h3 className="font-semibold">{group.name}</h3>
          <div className="grid gap-2 sm:grid-cols-2">
            {parts.map(part => renderColumn(part.record.id, part.name, group.name))}
            {root && renderColumn(root.id, '공통', group.name)}
          </div>
        </Card>
      })}
      {renderColumn(null, '소속 미지정')}
    </div>
  </section>
}

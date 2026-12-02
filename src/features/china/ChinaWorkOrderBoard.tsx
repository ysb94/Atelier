import { WorkspaceFeedback } from '@/components/layout/WorkspaceFeedback'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ChinaAssignmentWarning } from './ChinaAssignmentWarning'
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { Download, FileText, Send } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Select } from '@/components/ui/input'
import { StatusPill, type StatusTone } from '@/components/ui/status-pill'
import { DraftListPhoto } from '@/features/drafts/DraftSheetRow'
import { SampleWorkOrderPackDetails } from '@/features/drafts/SampleWorkOrderPackDetails'
import { useRenderWatch } from '@/lib/diagnostics'
import { startWorkflow } from '@/lib/diagnostics/workflow-trace'
import { sampleElapsedDays, sampleTripSpanDays, sampleWorkOrderStartDate } from '@/lib/drafts/sample-work-order'
import { listChinaWorkAssignees } from '@/lib/supabase/china-work-assignees'
import { applyChinaWorkOrder, isChinaWorkRevisionConflict } from '@/lib/supabase/china-work-orders'
import { downloadLegacySampleWorkOrder, receiveSamplePack, samplePackId } from '@/lib/supabase/sample-work-order-packs'
import { useSamplePackDownload } from '@/features/drafts/useSamplePackDownload'
import { cn, emptyList, formatNumber } from '@/lib/utils'
import type { ChinaSampleRoundState, WorkOrderGroup, WorkOrderRow } from './work-order-types'
import { ChinaWorkOrderPreviewButton } from './ChinaWorkOrderPreview'
import { chinaSampleRoundClosed, chinaSampleRoundLabel, legacyChinaRoundHandedOff } from './china-sample-overview'
import { useChinaAssigneeDirectory } from './ChinaAssigneeManager'
import { chinaSampleNoticesKey } from './use-china-sample-notices'
import { chinaSampleRoundKey } from './work-order-types'

const overviewTones: Record<ChinaSampleRoundState, StatusTone> = {
  unassigned: 'warning', waiting: 'outline', working: 'default', inTransit: 'default', received: 'success', history: 'muted',
}

function assignTarget(rows: readonly WorkOrderRow[]) {
  return [...rows].reverse().find(row => !chinaSampleRoundClosed(row)) ?? rows[rows.length - 1]
}

function openRound(rows: readonly WorkOrderRow[]) {
  return [...rows].reverse().find(row => !chinaSampleRoundClosed(row))
}

function assigneeError(error: unknown) {
  const message = error instanceof Error ? error.message : ''
  if (/권한/.test(message)) return '중국팀 업무 권한이 있어야 담당자를 지정할 수 있습니다.'
  if (/다시 조회/.test(message)) return '다른 직원이 수정했습니다. 다시 조회해 주세요.'
  if (/재직/.test(message)) return '중국팀 재직 직원을 선택해 주세요.'
  if (/찾지 못했/.test(message)) return '지정할 회차를 찾지 못했습니다.'
  return '담당자를 저장하지 못했습니다.'
}

function refreshChinaWorkRevision(cache: QueryClient) {
  return Promise.all([
    cache.invalidateQueries({ queryKey: ['product-drafts'] }),
    cache.invalidateQueries({ queryKey: ['china-work-screen'] }),
  ])
}

function firstAssignee(rows: readonly WorkOrderRow[]) {
  const assignment = rows[0]?.draft.specs.chinaWorkAssignment
  if (assignment?.assigneeId) return { id: assignment.assigneeId, name: assignment.assigneeName.trim() }
  const row = rows.find(item => item.assigneeId)
  return row?.assigneeId ? { id: row.assigneeId, name: row.assigneeName.trim() } : null
}

export function useChinaSampleAssigneeOptions(sampleWorkflow: boolean) {
  const { query: membersQuery, names, activeIds } = useChinaAssigneeDirectory()
  const assigneesQuery = useQuery({ queryKey: ['china-work-assignees'], queryFn: listChinaWorkAssignees })
  const people = (assigneesQuery.data ?? emptyList<{ profileId: string; sortOrder: number }>())
    .filter(row => !sampleWorkflow || (membersQuery.isSuccess && activeIds.has(row.profileId)))
    .map(row => ({ id: row.profileId, name: names.get(row.profileId) || '담당자' }))
  return { people, names, loading: assigneesQuery.isPending || membersQuery.isPending }
}

export async function saveChinaSampleHandoff(cache: QueryClient, draft: WorkOrderRow['draft'], assigneeId: string) {
  const trace = startWorkflow('app', 'china_work_handoff')
  try {
    trace.step('validate_input')
    await trace.run('save', context => applyChinaWorkOrder(draft, '', 'sample', 'handoff', assigneeId, context))
    await trace.run('refresh', () => Promise.all([
      cache.invalidateQueries({ queryKey: ['product-drafts'] }),
      cache.invalidateQueries({ queryKey: ['china-work-screen'] }),
      cache.invalidateQueries({ queryKey: ['china-sample-notices'] }),
    ]), { writeOutcome: 'committed' })
    trace.done({ writeOutcome: 'committed' })
  } catch (cause) {
    trace.fail(cause)
    if (isChinaWorkRevisionConflict(cause)) await refreshChinaWorkRevision(cache)
    throw cause
  }
}

function AssigneePicker({ rows, draftId, sampleWorkflow, lockedTo, onChoice }: { rows: readonly WorkOrderRow[]; draftId: string; sampleWorkflow: boolean; lockedTo?: string; onChoice: (draftId: string, choice: { assigneeId: string; saving: boolean }) => void }) {
  const queryClient = useQueryClient()
  const directory = useChinaSampleAssigneeOptions(sampleWorkflow)
  const { names, loading } = directory
  const people = lockedTo ? directory.people.filter(person => person.id === lockedTo) : directory.people
  const [pending, setPending] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const target = assignTarget(rows)
  const fixed = firstAssignee(rows)
  const stillEmployed = Boolean(fixed && names.has(fixed.id) && people.some(person => person.id === fixed.id))
  const locked = !sampleWorkflow && Boolean(fixed && (loading || stillEmployed))
  const currentAssignee = sampleWorkflow ? lockedTo ?? fixed?.id ?? target?.assigneeId : target?.assigneeId
  const saved = locked && fixed ? fixed.id : (people.some(person => person.id === currentAssignee) ? currentAssignee ?? '' : '')
  const value = pending ?? saved
  useEffect(() => { if (pending !== null && pending === saved) setPending(null) }, [pending, saved])
  useEffect(() => { onChoice(draftId, { assigneeId: value, saving }) }, [draftId, onChoice, saving, value])

  async function choose(next: string) {
    if (locked || !target || next === saved) { setPending(null); return }
    setPending(next)
    if (sampleWorkflow) return
    setSaving(true)
    setError('')
    const trace = startWorkflow('app', 'china_work_assign')
    try {
      trace.step('validate_input')
      await trace.run('save', context => applyChinaWorkOrder(target.draft, target.rowId, target.kind, 'assign', next || null, context))
      trace.step('refresh')
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['product-drafts'] }),
        queryClient.invalidateQueries({ queryKey: ['china-work-screen'] }),
      ])
      trace.done({ writeOutcome: 'committed' })
    } catch (cause) {
      trace.fail(cause)
      console.warn('[china-work] 담당자 지정 실패', { code: 'assign' })
      setPending(null)
      setError(assigneeError(cause))
      if (isChinaWorkRevisionConflict(cause)) await refreshChinaWorkRevision(queryClient)
    } finally {
      setSaving(false)
    }
  }

  return <div className="space-y-2">
    <Select aria-label="담당자" className="w-full" value={value} title={locked ? '처음 정한 담당자는 그 직원이 그만두기 전에는 바꾸지 않습니다.' : fixed && !stillEmployed ? '그만둔 담당자 대신 새 담당자를 선택할 수 있습니다.' : undefined} disabled={locked || saving || !target || loading || people.length === 0} onChange={event => void choose(event.target.value)}>
      <option value="">{loading ? '불러오는 중' : people.length === 0 ? '담당자 없음' : '담당자'}</option>
      {saved && !people.some(person => person.id === saved) ? <option value={saved}>{fixed?.name || names.get(saved) || '기존 담당자'}</option> : null}
      {people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
    </Select>
    {error ? <p className="text-xs text-danger">{error}</p> : null}
  </div>
}

function fileTime(value: string | null) {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(date)
}

export function LegacySampleAssignee({ row, disabled = false }: { row: WorkOrderRow; disabled?: boolean }) {
  const cache = useQueryClient()
  const { people, loading } = useChinaSampleAssigneeOptions(true)
  const [selected, setSelected] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const inFlight = useRef(false)
  const alternatives = people.filter(person => person.id !== row.assigneeId)
  const valid = alternatives.some(person => person.id === selected)

  async function assign() {
    if (disabled || !valid || inFlight.current) return
    inFlight.current = true
    setSaving(true)
    setError('')
    const trace = startWorkflow('app', 'china_work_assign')
    try {
      await trace.run('save', context => applyChinaWorkOrder(row.draft, row.rowId, row.kind, 'assign', selected, context))
      await trace.run('refresh', () => Promise.all([
        cache.invalidateQueries({ queryKey: ['product-drafts'] }),
        cache.invalidateQueries({ queryKey: ['china-work-screen'] }),
        cache.invalidateQueries({ queryKey: ['china-sample-notices'] }),
      ]), { writeOutcome: 'committed' })
      setSelected('')
      trace.done({ writeOutcome: 'committed' })
    } catch (cause) {
      trace.fail(cause)
      setError('담당자 저장 결과를 확인하지 못했습니다. 최신 목록을 다시 조회해 주세요.')
      if (isChinaWorkRevisionConflict(cause)) await refreshChinaWorkRevision(cache)
      else void cache.invalidateQueries({ queryKey: ['product-drafts'] })
    } finally {
      inFlight.current = false
      setSaving(false)
    }
  }

  return <div className="space-y-1">
    <div className="flex flex-wrap gap-2">
      <Select aria-label={row.assigneeId ? '새 담당자' : '담당자'} value={valid ? selected : ''}
        disabled={disabled || loading || saving || !alternatives.length} onChange={event => setSelected(event.target.value)}>
        <option value="">{loading ? '불러오는 중' : '담당자 선택'}</option>
        {alternatives.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
      </Select>
      <Button type="button" variant="outline" size="sm" disabled={disabled || saving || !valid} onClick={() => void assign()}>
        {saving ? '저장 중…' : row.assigneeId ? '담당자 변경 저장' : '업무 배정'}
      </Button>
    </div>
    {error && <p role="alert" className="text-xs text-danger">{error}</p>}
  </div>
}

export function isOwnOpenChinaSampleRound(row: WorkOrderRow, selfAssigneeId: string | null, sampleWorkflow: boolean) {
  const assignment = row.draft.specs.chinaWorkAssignment
  return Boolean(selfAssigneeId && row.assigneeId === selfAssigneeId
    && row.china && !row.initialReceipt && !chinaSampleRoundClosed(row) && row.draft.status !== 'confirmed'
    && (!row.overviewState || row.overviewState === 'waiting' || row.overviewState === 'working')
    && (row.url ? assignment?.assigneeId === selfAssigneeId && (sampleWorkflow ? row.shippedAt : legacyChinaRoundHandedOff(row, assignment.assignedAt))
      : row.legacyTransfer?.state === 'working'))
}

export function ChinaWorkOrderBoard({ groups, brandById, emptyMessage, listLoading, listError, listAttempt, retryList, sampleWorkflow, assignedTab, selfAssigneeId, onOpenDetail }: {
  groups: readonly WorkOrderGroup[]
  brandById: ReadonlyMap<string, { name: string }>
  emptyMessage: string
  listLoading: boolean
  listError: boolean
  listAttempt: number
  retryList: () => void
  sampleWorkflow: boolean
  assignedTab: boolean
  selfAssigneeId: string | null
  onOpenDetail: (row: WorkOrderRow) => void
}) {
  useRenderWatch('ChinaWorkOrderBoard')
  const queryClient = useQueryClient()
  const savingRound = useRef(false)
  const [roundAction, setRoundAction] = useState<{ key: string; action: 'receive' | 'check' | 'ship' } | null>(null)
  const [receiveError, setReceiveError] = useState('')
  const bulk = useSamplePackDownload()
  const [choices, setChoices] = useState<Record<string, { assigneeId: string; saving: boolean }>>({})
  const [handingOffId, setHandingOffId] = useState<string | null>(null)
  const [assignmentWarning, setAssignmentWarning] = useState<string[]>([])
  const [handoffError, setHandoffError] = useState<{ draftId: string; message: string } | null>(null)
  const rememberChoice = useCallback((draftId: string, choice: { assigneeId: string; saving: boolean }) => {
    setChoices(current => {
      const previous = current[draftId]
      if (previous?.assigneeId === choice.assigneeId && previous.saving === choice.saving) return current
      return { ...current, [draftId]: choice }
    })
  }, [])

  function canShip(row: WorkOrderRow) {
    return isOwnOpenChinaSampleRound(row, selfAssigneeId, sampleWorkflow) && Boolean(row.assigneeCheckedAt)
      && (sampleWorkflow || !samplePackId(row.url) || Boolean(row.fileCheckedAt))
  }

  async function actOnRound(row: WorkOrderRow, action: 'receive' | 'check' | 'ship') {
    const ownRound = isOwnOpenChinaSampleRound(row, selfAssigneeId, sampleWorkflow)
    const checkTransfer = !row.url && ownRound && row.legacyTransfer?.state === 'working' && !row.assigneeCheckedAt
    if (savingRound.current || (action === 'receive' && !row.url) || (action === 'check' && !checkTransfer) || (action === 'ship' && !canShip(row))
      || (!sampleWorkflow && chinaSampleRoundClosed(row))) return
    savingRound.current = true
    const pack = samplePackId(row.url)
    setRoundAction({ key: chinaSampleRoundKey({ draftId: row.draft.id, kind: row.kind, orderId: row.rowId }), action })
    setReceiveError('')
    const trace = startWorkflow('app', action === 'ship' ? 'china_work_ship' : 'china_work_check')
    try {
      trace.step('validate_input')
      if (action === 'receive' && row.url) {
        if (pack) {
          const saved = await trace.run('get_file', () => bulk.download(pack, `${row.draft.draftNo} ${row.stageLabel}`))
          if (!saved) { trace.done({ writeOutcome: 'none' }); return }
        } else await trace.run('get_file', () => downloadLegacySampleWorkOrder(row.url!, row.fileName, sampleWorkflow))
        const shouldCheck = ownRound ? !row.assigneeCheckedAt : (!sampleWorkflow || row.initialReceipt) && !row.fileCheckedAt
        if (!shouldCheck) { trace.done({ writeOutcome: 'none' }); return }
      }
      await trace.run('save', async context => {
        if (action === 'receive' && pack) await receiveSamplePack(pack, row.draft.updatedAt, context)
        else await applyChinaWorkOrder(row.draft, row.rowId, row.kind, action === 'ship' ? 'ship' : 'check', null, context)
      })
      trace.step('refresh')
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['product-drafts'] }),
        ...(sampleWorkflow || ownRound ? [queryClient.invalidateQueries({ queryKey: ['china-work-screen'] })] : []),
        ...(sampleWorkflow && ownRound ? [queryClient.invalidateQueries({ queryKey: chinaSampleNoticesKey(selfAssigneeId ?? undefined) })] : []),
      ])
      trace.done({ writeOutcome: 'committed' })
    } catch (cause) {
      trace.fail(cause)
      console.warn('[china-work] 작업 지시서 처리 실패', { action })
      setReceiveError(cause instanceof Error ? cause.message : '작업 지시서를 처리하지 못했습니다.')
      if (isChinaWorkRevisionConflict(cause)) await refreshChinaWorkRevision(queryClient)
    } finally {
      savingRound.current = false
      setRoundAction(null)
    }
  }

  async function handoff(draft: WorkOrderRow['draft'], assigneeId: string) {
    if (!assigneeId) return
    setHandingOffId(draft.id)
    setHandoffError(null)
    try {
      await saveChinaSampleHandoff(queryClient, draft, assigneeId)
    } catch (cause) {
      console.warn('[china-work] 업무 배정 실패', { code: 'handoff' })
      const message = cause instanceof Error && cause.message.includes('최초 배정 전')
        ? '최초 배정 전에 작업지시서를 받아 주세요.' : assigneeError(cause)
      setHandoffError({ draftId: draft.id, message: message === '담당자를 저장하지 못했습니다.' ? '업무를 배정하지 못했습니다.' : message })
    } finally {
      setHandingOffId(null)
    }
  }
  const actionBusy = handingOffId || roundAction || Object.values(choices).some(choice => choice.saving)
  const actionError = handoffError || receiveError
  return <Card className="overflow-hidden">
    <WorkspaceFeedback
      loading={actionBusy && !bulk.dialog ? (roundAction?.action === 'ship' ? '발송 처리를 저장하는 중입니다.'
        : roundAction?.action === 'check' ? '기존 지시서 확인을 저장하는 중입니다.'
        : roundAction ? '작업 지시서를 받는 중입니다.' : '업무 배정을 저장하는 중입니다.') :
        listLoading && '작업 지시서를 불러오는 중입니다.'}
      error={actionError ? '업무 처리 결과를 확인하지 못했습니다. 최신 목록에서 반영 여부를 확인해 주세요.' :
        listError && '작업 지시서를 불러오지 못했습니다. 다시 조회해 주세요.'}
      errorKey={actionError ? undefined : listAttempt}
      onRetry={retryList}
    />
    <div role="region" aria-label="중국팀 작업 지시서 목록" tabIndex={0} className="overflow-x-auto">
      <table className="w-full min-w-[1280px] table-fixed border-collapse text-sm">
        <colgroup><col className="w-[24%]" /><col className="w-[8%]" /><col className="w-[18%]" /><col className="w-[41%]" /><col className="w-[9%]" /></colgroup>
        <thead className="bg-primary text-primary-foreground">
          <tr>{['상품', '담당자', '샘플차수', '파일', '업무배정'].map(label => <th key={label} scope="col" className="px-4 py-5 text-center font-medium">{label}</th>)}</tr>
        </thead>
        {groups.length === 0 && <tbody><tr><td colSpan={5} className="px-6 py-16 text-center text-muted-foreground">{emptyMessage}</td></tr></tbody>}
        {groups.map(({ draft, rows, inProgressAssigneeId }) => {
          const brand = draft.brandId ? brandById.get(draft.brandId)?.name ?? '브랜드 미정' : '브랜드 미정'
          const unassigned = assignedTab ? [] : rows.filter(row => !row.legacyTransfer && row.overviewState === 'unassigned')
          // A same-worker handoff is a no-op when every open round already carries that ID.
          const requiresDetail = Boolean(sampleWorkflow && inProgressAssigneeId && unassigned.length
            && unassigned.every(row => row.assigneeId === inProgressAssigneeId))
          const canAssign = unassigned.length > 0 && !requiresDetail
          const current = openRound(unassigned)
          const choice = choices[draft.id]
          const existingAssignment = draft.specs.chinaWorkAssignment
          const assignedName = existingAssignment?.assigneeName || rows.find(row => !row.legacyTransfer && row.assigneeId)?.assigneeName
          const assigneeId = inProgressAssigneeId || choice?.assigneeId || ''
          return <tbody key={draft.id} className="border-b border-primary/35 last:border-b-0" aria-label={`${draft.draftNo} 상품 묶음`}>
            {rows.map((row, index) => {
              const done = chinaSampleRoundClosed(row)
              const ownRound = isOwnOpenChinaSampleRound(row, selfAssigneeId, sampleWorkflow)
              const workingOnRound = roundAction?.key === chinaSampleRoundKey({ draftId: draft.id, kind: row.kind, orderId: row.rowId })
              const transfer = row.url ? undefined : row.legacyTransfer
              const canReceive = row.china && (sampleWorkflow || !done) && Boolean(row.url)
              const canCheckTransfer = ownRound && transfer?.state === 'working' && !row.assigneeCheckedAt
              const receivedFile = Boolean(row.fileCheckedAt)
              const pack = samplePackId(row.url)
              const hideDays = Boolean(transfer && (done || row.draft.status === 'confirmed'))
              const days = done ? sampleTripSpanDays(row.shippedAt, row.returnedAt || row.receivedAt)
                : sampleElapsedDays(sampleWorkOrderStartDate(row.shippedAt, transfer))
              const sent = fileTime(row.returnedAt)
              const received = fileTime(row.receivedAt)
              const registered = fileTime(row.shippedAt)
              const note = done ? row.failReason : row.focusReason
              return <tr key={`${row.kind}:${row.rowId}`} className="border-t border-border first:border-t-0">
                {index === 0 && <>
                  <td rowSpan={rows.length} className="border-r border-border px-4 py-3 align-middle">
                    <div className="flex items-center gap-3 [&>.draft-sheet-photo]:h-28 [&>.draft-sheet-photo]:w-20 [&>.draft-sheet-photo]:shrink-0">
                      <DraftListPhoto draft={draft} name={draft.nameEn.trim() || draft.nameKo.trim() || draft.draftNo} />
                      <div className="min-w-0 space-y-2">
                        <strong className="block break-words text-base">{brand}</strong>
                        <p className="text-xs text-muted-foreground">Designer <strong className="ml-1 text-foreground">{draft.owner.trim() || '미정'}</strong></p>
                        <strong className="block">No. {draft.draftNo}</strong>
                        <div className="space-y-1 pt-3 font-medium text-primary">
                          {draft.nameKo.trim() && <p className="break-words">{draft.nameKo}</p>}
                          {draft.nameEn.trim() && <p className="break-words">{draft.nameEn}</p>}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td rowSpan={rows.length} className="border-r border-border px-3 py-3 text-center align-middle">
                    {canAssign ? <AssigneePicker key={current?.rowId} rows={unassigned} draftId={draft.id} sampleWorkflow={sampleWorkflow} lockedTo={inProgressAssigneeId} onChoice={rememberChoice} />
                      : (assignedName || '—')}
                  </td>
                </>}
                <td className="border-r border-border px-3 py-3 align-middle">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0"><strong className="block font-medium">{row.stageLabel}</strong></div>
                    {!hideDays && <span className={cn('shrink-0 whitespace-nowrap text-base font-semibold tabular-nums', done ? 'text-foreground' : 'text-primary')}>{days == null ? '기간 미등록' : `${done ? '' : '+ '}${formatNumber(days)} days`}</span>}
                  </div>
                  {row.china && (row.shipped || row.returnedAt || row.receivedAt) && row.assigneeName.trim() && <p className="mt-1 text-xs text-muted-foreground">발송 당시 담당자 · {row.assigneeName.trim()}</p>}
                </td>
                <td className="border-r border-border px-3 py-3 align-middle">
                  <div className={cn('flex min-w-0 flex-wrap items-center gap-3', done && 'text-muted-foreground')}>
                    <FileText className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <div className="min-w-0 flex-1 basis-40"><p className="break-words">{transfer ? '기존 방식으로 전달' : row.url ? row.fileName : '작업 지시서 미등록'}</p>
                      {transfer?.assigneeName && <p className="mt-1 text-xs text-muted-foreground">이관 당시 담당자 · {transfer.assigneeName}</p>}
                      {transfer?.state === 'working' && row.assigneeName && <p className="mt-1 text-xs text-muted-foreground">담당자 · {row.assigneeName}</p>}
                      {row.overviewState ? <div className="mt-1 flex flex-wrap items-center gap-2">
                        <StatusPill tone={overviewTones[row.overviewState]}>{chinaSampleRoundLabel(row)}</StatusPill>
                        {(received || sent) && <span className="text-xs text-muted-foreground">{received || sent}</span>}
                      </div> : <p className="mt-1 text-xs text-muted-foreground">{received ? `${received} 본사 수령 완료` : sent || row.shipped ? [sent, '본사로 이동 중'].filter(Boolean).join(' ')
                        : transfer?.state === 'received' ? '본사 수령 완료'
                        : transfer ? row.assigneeCheckedAt ? '작업 중' : '기존 지시서 확인 대기'
                        : ownRound || (sampleWorkflow && assignedTab) ? row.assigneeCheckedAt ? '작업 중' : '파일 받기 대기' : registered ? `${registered} 지시서 발송` : '발송일 미등록'}</p>}
                      {row.managerPending && <p className="mt-1 text-xs font-medium text-warning">관리자 미확인</p>}
                    </div>
                    <div className="flex shrink-0 gap-2">
                      {!transfer && <Button type="button" variant={receivedFile && !sampleWorkflow ? 'secondary' : 'outline'} size="sm" disabled={!canReceive || Boolean(roundAction)} onClick={() => void actOnRound(row, 'receive')} className={cn('disabled:opacity-100', (ownRound ? row.assigneeCheckedAt : receivedFile) || done ? 'text-muted-foreground' : 'text-primary')}><Download className="size-3.5" aria-hidden="true" />{workingOnRound && roundAction.action === 'receive' ? '받는 중…' : row.initialReceipt ? '배정 전 받기' : ownRound ? pack ? '담당자 전체 받기' : '담당자 받기' : sampleWorkflow ? pack ? '전체 다운로드' : '다운로드' : pack ? '전체 받기' : '받기'}</Button>}
                      {canCheckTransfer && <Button type="button" variant="outline" size="sm" disabled={Boolean(roundAction)} onClick={() => void actOnRound(row, 'check')}>기존 지시서 확인</Button>}
                      {ownRound && <Button type="button" variant="outline" size="sm" disabled={!canShip(row) || Boolean(roundAction)} onClick={() => void actOnRound(row, 'ship')}><Send className="size-3.5" aria-hidden="true" />{workingOnRound && roundAction.action === 'ship' ? '발송 저장 중…' : '발송 하기'}</Button>}
                      {row.china && ((sampleWorkflow && row.url) || transfer) && <Button type="button" variant="outline" size="sm" onClick={() => onOpenDetail(row)}>{row.managerPending ? '상세 확인' : '상세'}</Button>}
                      {!pack && <ChinaWorkOrderPreviewButton url={row.url} name={row.fileName} />}
                    </div>
                  </div>
                  {transfer?.state === 'working' && !row.assigneeId && row.overviewState === 'unassigned'
                    && <div className="mt-2"><LegacySampleAssignee row={row} /></div>}
                  {pack && <SampleWorkOrderPackDetails id={pack} label={row.fileName} showBulk={done && !sampleWorkflow} />}
                  {receiveError && row.rowId === current?.rowId ? <p className="mt-3 text-xs text-danger">{receiveError}</p> : null}
                  {note && <p className="mt-3 whitespace-pre-wrap rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">진행 메모: {note}</p>}
                </td>
                {index === 0 && <td rowSpan={rows.length} className="px-3 py-3 text-center align-middle">
                  {canAssign && <Button type="button" variant="outline" disabled={choice?.saving || handingOffId === draft.id}
                    onClick={() => {
                      const missing = []
                      if (!assigneeId) missing.push('담당자를 지정해 주세요.')
                      if (sampleWorkflow ? unassigned.some(item => item.initialReceipt)
                        : !current?.fileCheckedAt || unassigned.some(item => samplePackId(item.url) && !item.fileCheckedAt)) {
                        missing.push(sampleWorkflow ? '최초 배정 전에 작업지시서를 받아 주세요.' : '진행 중인 작업지시서에서 전체 받기를 완료해 주세요.')
                      }
                      if (missing.length) {
                        setAssignmentWarning(missing)
                        return
                      }
                      void handoff(draft, assigneeId)
                    }} className="disabled:opacity-100">업무 배정</Button>}
                  {requiresDetail && <p className="text-xs text-muted-foreground">진행 회차 상세에서 담당자를 변경할 수 있습니다.</p>}
                  {handoffError?.draftId === draft.id ? <p className="mt-2 text-xs text-danger">{handoffError.message}</p> : null}
                </td>}
              </tr>
            })}
          </tbody>
        })}
      </table>
    </div>
    {assignmentWarning.length > 0 && <ChinaAssignmentWarning messages={assignmentWarning} onClose={() => setAssignmentWarning([])} />}
    {bulk.dialog}
  </Card>
}

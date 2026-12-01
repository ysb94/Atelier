import { useEffect, useId, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Select } from '@/components/ui/input'
import { SampleWorkOrderPackDetails } from '@/features/drafts/SampleWorkOrderPackDetails'
import { useSamplePackDownload } from '@/features/drafts/useSamplePackDownload'
import { startWorkflow } from '@/lib/diagnostics/workflow-trace'
import { useAuth } from '@/lib/supabase/auth'
import type { ChinaSampleRoundKey } from '@/lib/supabase/china-assigned-work-orders'
import { applyChinaWorkOrder } from '@/lib/supabase/china-work-orders'
import {
  downloadLegacySampleWorkOrder, getSamplePack, listChinaSampleWorkOrderVersions, receiveSamplePack, samplePackPrefix, samplePackServerMissing,
} from '@/lib/supabase/sample-work-order-packs'
import { ChinaWorkOrderPreviewButton } from './ChinaWorkOrderPreview'
import { chinaSampleNoticesKey, useReadChinaSampleNotice, type ChinaSampleNotice } from './use-china-sample-notices'
import type { ChinaLegacySampleTransfer, WorkOrderRow } from './work-order-types'
import { isOwnOpenChinaSampleRound, LegacySampleAssignee, saveChinaSampleHandoff, useChinaSampleAssigneeOptions } from './ChinaWorkOrderBoard'

export type ChinaSampleDetail = ChinaSampleRoundKey & {
  draftNo: string
  productName: string
  stageLabel: string
  fileName: string
  revision?: string
  packId?: string | null
  legacyUrl?: string | null
  legacyTransfer?: ChinaLegacySampleTransfer
  readLegacyUrl?: () => Promise<string>
  status: string
  managerRound?: WorkOrderRow
  note?: string
}

export type ChinaSampleNoticeDetail = { id: string; notice?: ChinaSampleNotice; loading: boolean; loadError: boolean; retry: () => void; onClose: () => void }

export function ChinaSampleOrderDetail({ detail, notice, loading, loadError, retry, onClose, onReceive, onCheck, onShip, canShip, workerAction, receiveError, canReassign, selfAssigneeId }: {
  detail?: ChinaSampleDetail
  notice?: ChinaSampleNotice
  loading?: boolean
  loadError?: boolean
  retry?: () => void
  onClose: () => void
  onReceive?: () => void
  onCheck?: () => void
  onShip?: () => void
  canShip?: boolean
  workerAction?: 'download' | 'check' | 'ship' | null
  receiveError?: string
  canReassign?: boolean
  selfAssigneeId?: string | null
}) {
  const title = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)
  const [action, setAction] = useState<'download' | 'confirm' | 'receive' | 'check' | 'ship' | null>(null)
  const [error, setError] = useState('')
  const busy = useRef(false)
  const cache = useQueryClient()
  const { profile, session } = useAuth()
  const actor = profile?.id === session?.user.id ? profile?.id : undefined
  const bulk = useSamplePackDownload()
  const handoffOnly = notice?.event === 'reassigned_away'
  const packId = handoffOnly ? null : detail?.packId
  const pack = useQuery({
    queryKey: [...samplePackPrefix, actor, packId], queryFn: () => getSamplePack(packId ?? null),
    enabled: Boolean(actor && packId), retry: false,
  })
  const legacy = useQuery({
    queryKey: ['china-sample-file', actor, detail?.draftId, detail?.kind, detail?.orderId, detail?.revision],
    queryFn: () => detail?.readLegacyUrl?.() ?? null, enabled: Boolean(actor && !handoffOnly && !packId && detail?.readLegacyUrl), retry: false,
  })
  const legacyUrl = detail?.readLegacyUrl ? legacy.data : detail?.legacyUrl
  const transfer = handoffOnly || packId || legacyUrl ? undefined : detail?.legacyTransfer
  const attachmentsReady = Boolean(detail && (packId ? pack.isSuccess && pack.data?.published && pack.data.files.length : legacyUrl))
  const roundReady = attachmentsReady || Boolean(transfer)
  const managerRound = detail?.managerRound
  const ownRound = managerRound && isOwnOpenChinaSampleRound(managerRound, selfAssigneeId ?? null, true) ? managerRound : null
  const noticeRead = useReadChinaSampleNotice(notice, open && !loading && !loadError && Boolean(handoffOnly || roundReady))

  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    setOpen(Boolean(element?.open))
    return () => element?.close()
  }, [])

  async function run(next: 'download' | 'confirm' | 'receive' | 'check' | 'ship') {
    if (!detail || !roundReady || busy.current) return
    if ((next === 'download' || next === 'receive') && !attachmentsReady) return
    if (next === 'check' && (transfer?.state !== 'working' || !ownRound || ownRound.assigneeCheckedAt)) return
    if ((next === 'receive' && !ownRound) || (next === 'ship' && !ownRound?.assigneeCheckedAt)) return
    busy.current = true
    setAction(next)
    setError('')
    const trace = startWorkflow('app', { confirm: 'china_work_manager_confirm', download: 'china_work_manager_download', check: 'china_work_check',
      receive: 'china_assigned_work_file', ship: 'china_work_ship' }[next])
    try {
      trace.step('validate_input')
      if (next === 'download' || next === 'receive') {
        const saved = await trace.run('get_file', async () => {
          if (packId) return bulk.download(packId, `${detail.draftNo} ${detail.stageLabel}`)
          await downloadLegacySampleWorkOrder(legacyUrl!, detail.fileName, true)
          return true
        })
        const row = next === 'receive'
          ? ownRound && !ownRound.assigneeCheckedAt ? ownRound : null
          : managerRound?.initialReceipt ? managerRound : null
        if (saved && row) {
          await trace.run('save', async context => {
            if (packId) await receiveSamplePack(packId, row.draft.updatedAt, context)
            else await applyChinaWorkOrder(row.draft, row.rowId, row.kind, 'check', null, context)
          })
          await trace.run('refresh', () => Promise.all([
            cache.invalidateQueries({ queryKey: ['product-drafts'] }),
            cache.invalidateQueries({ queryKey: ['china-work-screen', actor] }),
            ...(next === 'receive' ? [cache.invalidateQueries({ queryKey: chinaSampleNoticesKey(actor) })] : []),
          ]), { writeOutcome: 'committed' })
        }
        trace.done({ writeOutcome: saved && row ? 'committed' : 'none' })
      } else {
        const row = next === 'ship' || next === 'check' ? ownRound : managerRound?.managerPending ? managerRound : null
        if (!row) { trace.done({ writeOutcome: 'none' }); return }
        await trace.run('save', context => applyChinaWorkOrder(row.draft, row.rowId, row.kind, next, null, context))
        await trace.run('refresh', () => Promise.all([
          cache.invalidateQueries({ queryKey: ['product-drafts'] }),
          cache.invalidateQueries({ queryKey: ['china-work-screen', actor] }),
          cache.invalidateQueries({ queryKey: chinaSampleNoticesKey(actor) }),
        ]), { writeOutcome: 'committed' })
        trace.done({ writeOutcome: 'committed' })
      }
    } catch (cause) {
      trace.fail(cause)
      setError(next === 'confirm' ? '관리자 확인 결과를 확인하지 못했습니다. 최신 내용을 다시 조회해 주세요.'
        : next === 'ship' ? '발송 결과를 확인하지 못했습니다. 최신 내용을 다시 조회해 주세요.'
        : next === 'check' ? '기존 지시서 확인 결과를 확인하지 못했습니다. 최신 내용을 다시 조회해 주세요.'
        : cause instanceof Error ? cause.message : '파일을 받지 못했습니다.')
    } finally {
      busy.current = false
      setAction(null)
    }
  }

  return <>
    <dialog ref={dialog} aria-labelledby={title} onCancel={event => { event.preventDefault(); onClose() }}
      className="fixed inset-0 m-auto max-h-[88dvh] w-[calc(100%-1.5rem)] max-w-xl overflow-y-auto rounded-xl border border-border bg-card p-4 text-card-foreground shadow-xl backdrop:bg-black/50 sm:p-6">
      <header className="flex items-start justify-between gap-3 border-b border-border pb-3">
        <h2 id={title} className="min-w-0 break-words font-semibold">{handoffOnly ? '작업지시서 인계 안내' : '샘플 작업지시서 상세'}</h2>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>닫기</Button>
      </header>
      {notice && <div className="mt-3 space-y-1 text-sm"><p className="font-medium">{notice.title}</p><p className="whitespace-pre-wrap text-muted-foreground">{notice.body}</p></div>}
      {!handoffOnly && (loading ? <p role="status" className="mt-3 text-sm text-muted-foreground">작업지시서를 불러오는 중입니다.</p>
        : loadError ? <p role="alert" className="mt-3 text-sm text-danger">작업지시서를 불러오지 못했습니다. <Button type="button" variant="outline" size="sm" onClick={retry}>다시 조회</Button></p>
        : detail ? <div className="mt-4 space-y-3">
          <div className="space-y-1 text-sm">
            <p className="font-medium">{[detail.draftNo, detail.productName, detail.stageLabel].filter(Boolean).join(' · ')}</p>
            <div className="flex flex-wrap items-center gap-2"><p className="text-muted-foreground">{detail.status}</p>
              {detail.managerRound?.managerPending && <Badge variant="outline" className="text-warning">관리자 미확인</Badge>}
            </div>
          </div>
          {detail.note && <p className="whitespace-pre-wrap rounded-lg bg-muted p-3 text-sm">{detail.note}</p>}
          {packId ? <SampleWorkOrderPackDetails key={packId} id={packId} label={detail.fileName} initiallyExpanded />
            : legacy.isLoading ? <p role="status" className="text-sm text-muted-foreground">등록된 파일을 불러오는 중입니다.</p>
            : legacy.isError ? <p role="alert" className="text-sm text-danger">등록된 파일을 불러오지 못했습니다. <Button type="button" variant="outline" size="sm" onClick={() => void legacy.refetch()}>다시 조회</Button></p>
            : legacyUrl ? <div className="flex flex-wrap items-center gap-2 text-sm"><span>{detail.fileName}</span><ChinaWorkOrderPreviewButton url={legacyUrl} name={detail.fileName} /></div>
            : transfer ? <div className="space-y-1 text-sm"><p>기존 방식으로 전달</p>
              {transfer.assigneeName && <p className="text-muted-foreground">이관 당시 담당자 · {transfer.assigneeName}</p>}</div>
            : <p className="text-sm text-muted-foreground">등록된 파일이 없습니다.</p>}
          {detail.managerRound && !transfer && <ChinaSampleOrderHistory round={detail} currentPackId={packId} />}
          {detail.managerRound && <div className="flex flex-wrap justify-end gap-2">
            {ownRound ? <>
              {transfer ? !ownRound.assigneeCheckedAt && <Button type="button" variant="outline" disabled={Boolean(action)} onClick={() => void run('check')}>{action === 'check' ? '저장 중…' : '기존 지시서 확인'}</Button>
                : <Button type="button" variant="outline" disabled={!attachmentsReady || Boolean(action)} onClick={() => void run('receive')}>{action === 'receive' ? '파일 준비 중…' : packId ? '담당자 전체 받기' : '담당자 받기'}</Button>}
              <Button type="button" variant="outline" disabled={!roundReady || !ownRound.assigneeCheckedAt || Boolean(action)} onClick={() => void run('ship')}>{action === 'ship' ? '발송 저장 중…' : '발송 하기'}</Button>
            </> : !transfer && <Button type="button" variant="outline" disabled={!attachmentsReady || Boolean(action)} onClick={() => void run('download')}>{action === 'download' ? '파일 준비 중…' : detail.managerRound.initialReceipt ? packId ? '배정 전 전체 받기' : '배정 전 받기' : packId ? '전체 다운로드' : '파일 다운로드'}</Button>}
            {detail.managerRound.managerPending && <Button type="button" disabled={!roundReady || Boolean(action)} onClick={() => void run('confirm')}>{action === 'confirm' ? '저장 중…' : '관리자 확인'}</Button>}
          </div>}
          {canReassign && detail.managerRound && <ChinaSampleReassignment draft={detail.managerRound.draft} disabled={Boolean(action)} />}
          {transfer?.state === 'working' && managerRound?.assigneeId && managerRound.draft.status !== 'confirmed'
            && (managerRound.overviewState === 'waiting' || managerRound.overviewState === 'working' || managerRound.overviewState === 'unassigned')
            && <details className="border-t border-border pt-3 text-sm"><summary className="mb-2 cursor-pointer font-medium">담당자 변경</summary>
              <p className="mb-2 text-muted-foreground">같은 상품의 담당자가 있는 미발송 이관 회차도 새 담당자에게 넘어갑니다.</p>
              <LegacySampleAssignee row={managerRound} disabled={Boolean(action)} />
            </details>}
          {(onReceive || onCheck || onShip) && <div className="flex flex-wrap justify-end gap-2">
            {onReceive && <Button type="button" variant="outline" disabled={!attachmentsReady || Boolean(workerAction)} onClick={onReceive}>{workerAction === 'download' ? '파일 준비 중…' : packId ? '전체 받기' : '받기'}</Button>}
            {onCheck && <Button type="button" variant="outline" disabled={!transfer || Boolean(workerAction)} onClick={onCheck}>{workerAction === 'check' ? '저장 중…' : '기존 지시서 확인'}</Button>}
            {onShip && <Button type="button" disabled={!canShip || Boolean(workerAction)} onClick={onShip}>{workerAction === 'ship' ? '발송 저장 중…' : '발송 하기'}</Button>}
          </div>}
        </div> : <p className="mt-3 text-sm text-muted-foreground">현재 열 수 있는 작업지시서가 없습니다.</p>)}
      {error && <p role="alert" className="mt-3 text-sm text-danger">{error} {retry && <Button type="button" variant="outline" size="sm" onClick={() => { setError(''); retry() }}>다시 조회</Button>}</p>}
      {receiveError && <p role="alert" className="mt-3 text-sm text-danger">{receiveError}</p>}
      {noticeRead.error && <p role="alert" className="mt-3 text-sm text-danger">알림 읽음을 저장하지 못했습니다. <Button type="button" size="sm" variant="outline" onClick={noticeRead.retry}>다시 저장</Button></p>}
    </dialog>
    {bulk.dialog}
  </>
}

function ChinaSampleReassignment({ draft, disabled }: { draft: WorkOrderRow['draft']; disabled: boolean }) {
  const cache = useQueryClient()
  const { people, loading } = useChinaSampleAssigneeOptions(true)
  const [selected, setSelected] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const inFlight = useRef(false)
  const current = draft.specs.chinaWorkAssignment?.assigneeId
  const alternatives = people.filter(person => person.id !== current)
  const eligible = alternatives.some(person => person.id === selected)

  async function reassign() {
    if (disabled || !eligible || inFlight.current) return
    inFlight.current = true
    setSaving(true)
    setError('')
    setSaved(false)
    try {
      await saveChinaSampleHandoff(cache, draft, selected)
      setSelected('')
      setSaved(true)
    } catch {
      setError('담당자 변경 결과를 확인하지 못했습니다. 내용을 다시 조회해 주세요.')
      void cache.invalidateQueries({ queryKey: ['product-drafts'] })
    } finally {
      setSaving(false)
      inFlight.current = false
    }
  }

  return <details className="border-t border-border pt-3 text-sm">
    <summary className="cursor-pointer font-medium">담당자 변경</summary>
    <p className="mt-2 text-muted-foreground">새 담당자는 발송 전 회차와 이후 지시서를 맡습니다.</p>
    <div className="mt-2 flex flex-wrap gap-2">
      <Select aria-label="새 담당자" value={eligible ? selected : ''} disabled={disabled || saving || loading || alternatives.length === 0}
        onChange={event => { setSelected(event.target.value); setSaved(false) }}>
        <option value="">{loading ? '불러오는 중' : alternatives.length ? '새 담당자 선택' : '변경할 담당자 없음'}</option>
        {alternatives.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
      </Select>
      <Button type="button" size="sm" disabled={disabled || saving || !eligible} onClick={() => void reassign()}>{saving ? '저장 중…' : '담당자 변경 저장'}</Button>
    </div>
    {saved && <p role="status" className="mt-2 text-muted-foreground">담당자를 변경했습니다.</p>}
    {error && <p role="alert" className="mt-2 text-danger">{error}</p>}
  </details>
}

function ChinaSampleOrderHistory({ round, currentPackId }: { round: ChinaSampleRoundKey; currentPackId?: string | null }) {
  const [expanded, setExpanded] = useState(false)
  const [downloading, setDownloading] = useState<string | null>(null)
  const [downloadError, setDownloadError] = useState('')
  const { profile, session } = useAuth()
  const actor = profile?.id === session?.user.id ? profile?.id : undefined
  const versions = useQuery({
    queryKey: ['china-sample-order-versions', actor, round.draftId, round.kind, round.orderId, currentPackId],
    queryFn: () => listChinaSampleWorkOrderVersions(round.draftId, round.orderId, round.kind),
    enabled: Boolean(actor && expanded), retry: false,
  })
  const older = versions.data?.filter(version => !version.current && (version.packId === null || version.packId !== currentPackId)) ?? []

  async function downloadLegacy(id: string, url: string, name: string) {
    setDownloading(id)
    setDownloadError('')
    try { await downloadLegacySampleWorkOrder(url, name, true) }
    catch (cause) { setDownloadError(cause instanceof Error ? cause.message : '이전 작업지시서를 받지 못했습니다.') }
    finally { setDownloading(null) }
  }
  return <details className="text-sm" onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary className="cursor-pointer font-medium">이전 작업지시서</summary>
    {expanded && <div className="mt-2 space-y-2">
      {versions.isPending ? <p role="status" className="text-muted-foreground">이력을 불러오는 중입니다.</p>
        : versions.isError && !samplePackServerMissing(versions.error) ? <p role="alert" className="text-danger">이력을 불러오지 못했습니다. <Button type="button" size="sm" variant="ghost" onClick={() => void versions.refetch()}>다시 조회</Button></p>
        : older.length === 0 ? <p className="text-muted-foreground">이전 작업지시서가 없습니다.</p>
        : older.map((version, index) => <section key={version.packId ?? version.id} className="space-y-1 rounded-lg border border-border p-3">
          <p className="font-medium">{`이전 버전 ${older.length - index}`} <span className="text-xs text-muted-foreground">{version.publishedAt?.slice(0, 10)}</span></p>
          {version.packId === null ? <div className="flex flex-wrap items-center gap-2">
            <span className="break-all text-xs">{version.fileName || '작업지시서'}</span>
            <Button type="button" size="sm" variant="outline" disabled={Boolean(downloading)} onClick={() => void downloadLegacy(version.id, version.url, version.fileName)}>
              {downloading === version.id ? '받는 중…' : '다운로드'}
            </Button>
            <ChinaWorkOrderPreviewButton url={version.url} name={version.fileName || '작업지시서'} />
          </div> : <SampleWorkOrderPackDetails id={version.packId} label={`이전 작업지시서 ${older.length - index}`} showBulk />}
        </section>)}
      {downloadError && <p role="alert" className="text-danger">{downloadError}</p>}
    </div>}
  </details>
}

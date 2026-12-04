import { useRef, useState } from 'react'
import { useDraftLoading } from './DraftLoading'
import { Button } from '@/components/ui/button'
import type { DraftSampleWorkOrder } from '@/lib/types'
import { hasSampleWorkOrder, parseLegacySampleTransfer, sampleElapsedDays, sampleHistoryDay, sampleTripSpanDays, sampleWorkOrderStartDate, wasLegacySampleReceived } from '@/lib/drafts/sample-work-order'
import { CHINA_EXTERNAL_DESTINATION, canReceiveSample, sampleCountry, sampleReadyForNextStage } from '@/lib/drafts/sample-receipt'
import { colorSampleLabel, sampleOrderLabel } from '@/lib/drafts/sample-registration'
import { canReceiveColorSample, colorSampleReadyForNextRound, isColorSampleReceived, isLegacyColorSampleRound } from '@/lib/drafts/draft-flow'
import { samplePackId } from '@/lib/supabase/sample-work-order-packs'
import { useSamplePackDownload } from './useSamplePackDownload'
import './draft-sample-progress.css'

type WorkOrderFile = { url: string; name: string }
type ChinaSampleState = {
  receivedAt?: string | null; returnedAt?: string | null; shipped?: boolean; passed?: boolean
  assigneeId?: string | null; assigneeCheckedAt?: string | null
}

export function chinaDraftSampleStatus(order: ChinaSampleState, legacy?: { received: boolean; working: boolean }) {
  if (order.receivedAt || legacy?.received) return '수령 완료'
  if (order.shipped || order.returnedAt) return '본사로 이동 중'
  if (order.passed) return '이전 기록'
  if (legacy ? order.assigneeId && legacy.working : order.assigneeCheckedAt) return '작업 중'
  return order.assigneeId ? '파일 받기 대기' : '중국팀 배정 대기'
}

export function legacyDraftSampleStatus(order: Pick<DraftSampleWorkOrder, 'url' | 'round' | 'sampleStage' | 'legacyTransfer' | 'receivedAt' | 'returnedAt'>) {
  if (order.receivedAt) return '수령 완료'
  if (wasLegacySampleReceived(order)) return '수령 완료 · 수령일 기록 없음'
  return order.returnedAt ? '본사로 이동 중' : '제작 중'
}

export function legacyColorSampleStatus(round: Parameters<typeof isColorSampleReceived>[0], complete: boolean) {
  if (complete) return '컬러 샘플 완료'
  if (isColorSampleReceived(round)) return '입고 · 판정 전'
  return round?.returnedAt ? '본사로 이동 중' : '제작 중'
}

type Props = {
  orders: readonly (Pick<DraftSampleWorkOrder, 'id' | 'round' | 'url' | 'name' | 'originCountry' | 'shippedAt' | 'returnedAt' | 'receivedAt' | 'shipped' | 'passed' | 'sampleStage' | 'assigneeCheckedAt' | 'legacyTransfer'>
    & { assigneeId?: string | null })[]
  kind?: 'sample' | 'color'
  completedColorRoundIds?: ReadonlySet<string>
  /** 다음 단계 목록이 이미 아래에 있으면 경과·다음샘플을 샘플 줄처럼 붙여 둔다. */
  joined?: boolean
  originCountry: string
  readOnly?: boolean
  saving?: boolean
  onReceive: (id: string) => Promise<void>
  onNext?: (file: WorkOrderFile, country: string) => Promise<void>
  onOpen?: () => void
  onRevise?: (id: string) => void
}

export function DraftSampleProgress({ orders, kind = 'sample', completedColorRoundIds, joined = false, originCountry, readOnly = false, saving = false, onReceive, onOpen, onRevise }: Props) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const bulk = useSamplePackDownload()
  useDraftLoading(busy && !bulk.dialog && '샘플 작업을 처리하는 중…', true)
  const pending = useRef(false)
  const list = orders.filter(order => kind === 'color' ? order.url?.trim() || isLegacyColorSampleRound(order) : hasSampleWorkOrder(order)).sort((a, b) => a.round - b.round)
  const latest = list.at(-1)

  async function run(action: () => Promise<void>) {
    if (readOnly || saving || pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try { await action() }
    catch (cause) {
      console.warn('[drafts] 샘플 수령·검토 상태 저장 실패', cause)
      setError(cause instanceof Error ? cause.message : '샘플 상태를 저장하지 못했습니다.')
    } finally { pending.current = false; setBusy(false) }
  }

  async function downloadPack(id: string, label: string) {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try { await bulk.download(id, label) }
    catch (cause) { setError(cause instanceof Error ? cause.message : '작업지시서를 받지 못했습니다.') }
    finally { pending.current = false; setBusy(false) }
  }

  return <div className={`draft-sample-progress${joined ? ' is-joined' : ''}`} aria-label={kind === 'color' ? '컬러샘플 등록·수령 이력' : '샘플 등록·수령 이력'}>
    {list.map(order => {
      const colorComplete = kind === 'color' && completedColorRoundIds?.has(order.id)
      const legacy = !order.url?.trim()
      const receivedFromLegacy = legacy && (kind === 'color' ? isColorSampleReceived(order) : wasLegacySampleReceived(order))
      const completedLegacy = legacy && (receivedFromLegacy || Boolean(order.receivedAt) || order.passed)
      const transfer = legacy ? parseLegacySampleTransfer(order.legacyTransfer) : undefined
      const startDate = completedLegacy && !order.receivedAt ? null
        : sampleWorkOrderStartDate(order.shippedAt, transfer) ?? transfer?.sourceDate ?? null
      const startLabel = startDate === order.shippedAt ? '작업지시서 등록' : '마지막 작업지시서 전달'
      const country = sampleCountry(order.originCountry || originCountry)
      const isExternalSample = country.code === CHINA_EXTERNAL_DESTINATION.value
      const registered = order.receivedAt ? sampleTripSpanDays(startDate, order.receivedAt) : sampleElapsedDays(startDate)
      const received = completedLegacy ? null : sampleElapsedDays(order.receivedAt ?? null)
      const current = order.id === latest?.id
      const awaitingChinaDispatch = country.code === 'CN' && !order.shipped && !order.receivedAt
      const canReceive = kind === 'color' ? canReceiveColorSample(order, originCountry) : canReceiveSample(order, originCountry)
      const canRegisterNext = kind === 'color' ? colorSampleReadyForNextRound(order) : sampleReadyForNextStage(order)
      const showReceipt = current && !order.passed && !order.receivedAt && (!legacy || canReceive)
      const showRevision = !legacy && showReceipt && awaitingChinaDispatch
      const label = kind === 'color' ? colorSampleLabel(order.round) : sampleOrderLabel(order, list)
      const pack = samplePackId(order.url)
      const registeredDay = sampleHistoryDay(startDate).slice(2)
      const title = registeredDay ? `${label} ${registeredDay}` : legacy ? label : `${label} 등록일 기록 없음`
      return <section key={order.id} aria-label={label} className="draft-sample-round">
        <div className={`draft-sample-route${showRevision ? ' has-revision-preview' : ''}`}>
          <div className="draft-sample-heading">
            <span className="draft-sample-country" title={country.label}>
              {country.code === 'CN' || isExternalSample ? country.label : country.code}
              <span aria-hidden="true"> | </span>
            </span>
            {legacy ? <span>{title}</span> : pack
              ? <button type="button" className="text-left underline-offset-2 hover:underline" title="작업지시서 전체 받기" disabled={busy}
                onClick={() => void downloadPack(pack, label)}>{title}</button>
              : <a href={order.url!} download={order.name} title="작업지시서 내려받기">{title}</a>}
            {registered !== null && <span className={`draft-sample-registered-elapsed${order.receivedAt ? '' : ' is-pending'}`}
              title={order.receivedAt ? `${startLabel}부터 실물 수령까지 걸린 일수` : `${startLabel} 후 경과일`}>
              {`${order.receivedAt ? '' : '+'}${registered} day`}
            </span>}
          </div>
          {(colorComplete || !order.receivedAt || country.code === 'CN') && <p className="draft-sample-dispatch">{colorComplete ? '완료' : country.code === 'CN'
            ? chinaDraftSampleStatus(order, legacy ? { received: receivedFromLegacy, working: order.legacyTransfer?.state === 'working' } : undefined)
            : country.code === 'PROMO' ? '프로모션 샘플 · 기록용'
              : isExternalSample ? '외부 업체 샘플 · 기록용' : '국내 샘플'}</p>}
          {showReceipt && <div className="draft-sample-receipt-actions">
            {showRevision && <Button type="button" size="sm" variant="outline" className="draft-sample-revision-preview"
              disabled={readOnly || saving || busy || !onRevise} onClick={() => onRevise?.(order.id)}>수정 작업지시서</Button>}
            <Button type="button" size="sm" variant="outline" disabled={readOnly || saving || busy || !canReceive}
              title="실물을 받은 뒤 수령일을 기록하세요." onClick={() => void run(() => onReceive(order.id))}>{busy ? '저장 중' : '수령 확인'}</Button>
          </div>}
        </div>
        {current && !joined ? <div className="draft-sample-interval">
          {order.receivedAt || receivedFromLegacy ? <>
            {order.receivedAt && received !== null && <strong className="draft-sample-received-elapsed" title={`수령일 ${sampleHistoryDay(order.receivedAt)}`}>+ {received} days</strong>}
            {canRegisterNext && <div className="draft-sample-next-actions">
              <Button type="button" size="sm" variant="outline" onClick={onOpen}>다음샘플</Button>
            </div>}
          </> : <>{!legacy && <span className="draft-sample-waiting">{order.passed ? '이전 기록 · 수령일 기록 없음' : '실물 수령 대기'}</span>}{canRegisterNext && <Button type="button" size="sm" variant="outline" onClick={onOpen}>다음샘플</Button>}</>}
        </div> : null}
      </section>
    })}
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    {bulk.dialog}
  </div>
}

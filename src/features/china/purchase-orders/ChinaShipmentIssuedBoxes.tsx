import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { WorkspaceTabOverlay } from '@/components/layout/workspace-tab-overlay'
import { printShipmentLabels } from './ChinaShipmentLabelPrint'
import type { ShipmentDocument, ShipmentDocumentAction, ShipmentHistoryEntry, ShipmentLabelItem } from './china-shipment-documents'

type EditItem = { key: string; sku: string; name: string; quantity: string; sourceIndex?: number }
type Confirmation = { revision: number } & (
  { kind: 'correct'; sd: number; items: EditItem[] } |
  { kind: 'exclude'; sd: number } |
  { kind: 'confirm' | 'finalize' }
)

const clock = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Seoul' })
const quantity = new Intl.NumberFormat('ko-KR')
const actionNames = {
  issue: '발행', reprint: '재출력', correction: '정정', exclude: '제외',
  replace: '번호 보정', confirm: '라벨 교체 확인', finalize: '최종 확정',
} as const

function ItemList({ items }: { items: readonly ShipmentLabelItem[] }) {
  return <ul className="space-y-1">
    {items.map((item, index) => <li key={index}>
      {[item.sku, item.name].filter(Boolean).join(' · ')} <span className="tabular-nums">· {quantity.format(item.quantity)}개</span>
      {item.factory && <span className="text-muted-foreground"> · 생산공장 {item.factory.name}</span>}
    </li>)}
  </ul>
}

function HistorySnapshots({ entry, sd }: { entry: ShipmentHistoryEntry; sd: number | null }) {
  const [expanded, setExpanded] = useState(false)
  const changed = entry.kind === 'correction' || entry.kind === 'replace' || entry.kind === 'exclude'
  if (!entry.before?.length && !entry.after?.length) return null
  const snapshots = changed
    ? ([['변경 전', entry.before], ['변경 후', entry.after]] as const)
    : ([['라벨 정보', entry.after]] as const)
  const content = (expanded || sd !== null) && <div className={changed ? 'mt-2 grid gap-2 sm:grid-cols-2' : 'mt-2'}>
    {snapshots.map(([label, boxes]) => {
      const visible = sd === null || entry.kind === 'replace' ? boxes : boxes?.filter(box => box.sd === sd)
      return <section key={label} aria-label={label} className="space-y-2 rounded-md border border-border bg-card p-2.5">
        <h4 className="font-medium">{label}</h4>
        {visible?.length ? visible.map(box => <div key={box.id}>
          <p className="tabular-nums">SD {box.sd}{box.factory && ` · ${box.factory.name}`}</p>
          <ItemList items={box.items} />
        </div>) : <p className="text-muted-foreground">해당 박스 없음</p>}
      </section>
    })}
  </div>
  if (sd !== null) return <div className="w-full">{content}</div>
  return <details className="w-full pt-1" onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary className="cursor-pointer text-muted-foreground">{changed ? '변경 내역 보기' : '라벨 정보 보기'}</summary>
    {content}
  </details>
}

function useIssuedDialog() {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    const previous = window.document.activeElement
    if (dialog && !dialog.open) dialog.showModal()
    return () => {
      dialog?.close()
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true })
    }
  }, [])
  return ref
}

function IssuedBoxDialog({ title, locked, onClose, children }: {
  title: string; locked: boolean; onClose: () => void; children: ReactNode
}) {
  const ref = useIssuedDialog()
  const titleId = useId()
  return <WorkspaceTabOverlay>
    <dialog ref={ref} aria-labelledby={titleId}
      className="fixed inset-0 m-auto max-h-[90dvh] w-[min(42rem,calc(100%_-_2rem))] overflow-y-auto rounded-xl border border-border bg-card p-0 text-card-foreground shadow-lg backdrop:bg-black/35"
      onCancel={event => { event.preventDefault(); event.stopPropagation(); if (!locked) onClose() }}>
      <h3 id={titleId} className="border-b border-border px-5 py-3 font-semibold">{title}</h3>
      <div className="grid gap-4 p-5 text-sm">{children}</div>
    </dialog>
  </WorkspaceTabOverlay>
}

type IssuedBoxesProps = {
  document: ShipmentDocument
  busy: boolean
  hasDraft?: boolean
  onAction: (action: ShipmentDocumentAction) => Promise<ShipmentDocument | null>
}

export function ChinaShipmentIssuedBoxes({ document, busy, hasDraft = false, onAction }: IssuedBoxesProps) {
  const [dialog, setDialog] = useState<Confirmation | null>(null)
  const [agreed, setAgreed] = useState(false)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const [sdQuery, setSdQuery] = useState('')
  const searchStatusId = useId()
  const inFlight = useRef(false)
  const locked = busy || working
  const pending = document.pendingLabelChange
  const finalizeDisabled = locked || hasDraft || !document.boxes.length || Boolean(pending)
  const finalizeHint = hasDraft ? '작성 중인 품목을 먼저 발행하거나 제거해 주세요.' : undefined
  const { orderedBoxes, totalItems } = useMemo(() => {
    const orderedBoxes = [...document.boxes].sort((a, b) => a.sd - b.sd)
    const totalItems = orderedBoxes.reduce((total, box) =>
      total + box.items.reduce((subtotal, item) => subtotal + BigInt(item.quantity), 0n), 0n)
    return { orderedBoxes, totalItems }
  }, [document.boxes])
  const query = sdQuery.trim()
  const queryNumber = Number(query)
  const searchedSd = /^[0-9]+$/.test(query) && Number.isSafeInteger(queryNumber) && queryNumber > 0 ? queryNumber : null
  const invalidSd = Boolean(query && searchedSd === null)
  const visibleBoxes = searchedSd === null ? orderedBoxes : orderedBoxes.filter(box => box.sd === searchedSd)
  const visibleHistory = searchedSd === null ? document.history : document.history.filter(entry => entry.sds.includes(searchedSd))
  const selected = dialog && 'sd' in dialog ? document.boxes.find(box => box.sd === dialog.sd) : undefined
  const tail = orderedBoxes.at(-1)
  const replacement = dialog?.kind === 'exclude' && selected && tail && tail.sd !== selected.sd ? tail : undefined
  const stale = dialog !== null && dialog.revision !== document.revision

  function open(next: Confirmation) {
    setError('')
    setAgreed(false)
    setDialog(next)
  }

  async function apply(action: ShipmentDocumentAction) {
    if (busy || inFlight.current) return
    inFlight.current = true
    setWorking(true)
    setError('')
    try {
      const saved = await onAction(action)
      if (!saved) {
        setError('변경을 완료하지 못했습니다. 최신 발행 목록을 확인한 뒤 다시 시도해 주세요.')
        return
      }
      setDialog(null)
      const change = saved.pendingLabelChange
      const sds = action.type === 'reprint' ? action.sds
        : action.type === 'correct' && change?.kind === 'correction' ? [change.sd]
          : action.type === 'exclude' && change?.kind === 'replace' ? [change.sd] : []
      if (sds.length) {
        try {
          await printShipmentLabels(saved, sds.flatMap(sd => saved.boxes.filter(box => box.sd === sd)))
        } catch (failure) {
          setError(failure instanceof Error
            ? `발행 목록에서 다시 출력할 수 있습니다. ${failure.message}`
            : '라벨 인쇄를 시작하지 못했습니다. 발행 목록에서 다시 출력해 주세요.')
        }
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '발행 목록을 갱신하지 못했습니다.')
    } finally {
      inFlight.current = false
      setWorking(false)
    }
  }

  function changeItem(key: string, change: Partial<Omit<EditItem, 'key'>>) {
    setDialog(current => current?.kind === 'correct'
      ? { ...current, items: current.items.map(item => item.key === key ? { ...item, ...change } : item) }
      : current)
  }

  const correctedItems = dialog?.kind === 'correct' ? dialog.items.map(item => ({
    sku: item.sku.trim() || undefined, name: item.name.trim(), quantity: Number(item.quantity),
  })) : []
  const validCorrection = correctedItems.length > 0 && correctedItems.every(item => item.name
    && Number.isSafeInteger(item.quantity) && item.quantity > 0)

  const errorMessage = error && <p role="alert" className="text-sm text-danger">{error}</p>
  const hasBoxes = orderedBoxes.length > 0
  if (!hasBoxes && !document.history.length) return null

  return <section aria-label={hasBoxes ? '발행 박스 목록' : '발행 이력'} className="space-y-4 rounded-lg border border-border bg-muted/40 p-4">
    {hasBoxes && <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="space-y-1">
        <h3 className="font-semibold">발행 박스</h3>
        <p className="text-sm tabular-nums text-muted-foreground" aria-live="polite">
          {quantity.format(orderedBoxes.length)}박스 · 낱개 {quantity.format(totalItems)}개
        </p>
      </div>
      {document.finalizedAt ? <Badge variant="success">최종 확정</Badge>
        : <Button type="button" size="sm" disabled={finalizeDisabled} title={finalizeHint}
          onClick={() => open({ kind: 'finalize', revision: document.revision })}>최종 확정</Button>}
    </div>}
    {!dialog && errorMessage}
    {pending && <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card p-3 text-sm">
      <p>{pending.kind === 'replace' ? `SD ${pending.previousSd} → SD ${pending.sd} 보정 라벨 교체 대기`
        : `SD ${pending.sd} 정정 라벨 교체 대기`}</p>
      <Button type="button" size="sm" disabled={locked}
        onClick={() => open({ kind: 'confirm', revision: document.revision })}>실제 교체 완료 확인</Button>
    </div>}
    <div className="flex flex-wrap items-end gap-2">
      <label className="grid gap-1 text-sm">SD 번호 조회
        <Input type="search" inputMode="numeric" placeholder="예: 12" value={sdQuery} className="w-36"
          onChange={event => setSdQuery(event.currentTarget.value)} aria-invalid={invalidSd} aria-describedby={searchStatusId} />
      </label>
      {sdQuery && <Button type="button" size="sm" variant="outline" onClick={() => setSdQuery('')}>전체 보기</Button>}
      <p id={searchStatusId} role="status" className={invalidSd ? 'text-sm text-danger' : 'text-sm text-muted-foreground'}>
        {invalidSd ? 'SD 번호를 양의 정수로 입력해 주세요.' : searchedSd !== null
          ? `SD ${searchedSd} · ${visibleBoxes.length ? '현재 발행 박스 있음' : '현재 발행 박스 없음'} · 이력 ${visibleHistory.length}건` : ''}
      </p>
    </div>
    {!!visibleBoxes.length && <ul className="divide-y divide-border">
      {visibleBoxes.map(box => <li key={box.id} className="grid gap-2 py-3 text-sm sm:grid-cols-[1fr_auto]">
        <div>
          <p className="mb-1 font-medium"><span className="tabular-nums">SD {box.sd}</span>{box.factory && ` · ${box.factory.name}`}</p>
          <ItemList items={box.items} />
          <time className="text-xs text-muted-foreground" dateTime={box.issuedAt}>{clock.format(new Date(box.issuedAt))}</time>
        </div>
        <div className="flex flex-wrap items-start gap-1.5">
          <Button type="button" size="sm" variant="outline" disabled={locked || Boolean(pending && pending.sd !== box.sd)}
            onClick={() => void apply({ type: 'reprint', sds: [box.sd] })}>라벨 재출력</Button>
          {!document.finalizedAt && <>
            <Button type="button" size="sm" variant="outline" disabled={locked || Boolean(pending)} onClick={() => open({
              kind: 'correct', sd: box.sd, revision: document.revision,
              items: box.items.map((item, sourceIndex) => ({
                key: crypto.randomUUID(), name: item.name, sku: item.sku ?? '', quantity: String(item.quantity), sourceIndex,
              })),
            })}>정정</Button>
            <Button type="button" size="sm" variant="outline" disabled={locked || Boolean(pending)}
              onClick={() => open({ kind: 'exclude', sd: box.sd, revision: document.revision })}>제외</Button>
          </>}
        </div>
      </li>)}
    </ul>}
    {!!visibleHistory.length && <details key={searchedSd ?? 'all'} className="text-sm" open={searchedSd !== null || undefined}>
      <summary className="cursor-pointer">발행 이력 ({visibleHistory.length})</summary>
      <ol className="mt-2 divide-y divide-border">
        {[...visibleHistory].reverse().map(entry => <li key={entry.id} className="flex flex-wrap gap-x-3 py-2">
          <time className="text-muted-foreground" dateTime={entry.at}>{clock.format(new Date(entry.at))}</time>
          <strong>{actionNames[entry.kind]}</strong>
          <span>{entry.kind === 'replace' && entry.before?.[1] && entry.after?.[0]
            ? `SD ${entry.before[1].sd} → SD ${entry.after[0].sd}`
            : searchedSd !== null ? `SD ${searchedSd}` : entry.sds.map(sd => `SD ${sd}`).join(', ')}</span>
          {entry.factory && <span>{entry.factory.name}</span>}
          <HistorySnapshots entry={entry} sd={searchedSd} />
        </li>)}
      </ol>
    </details>}

    {dialog && <IssuedBoxDialog title={dialog.kind === 'correct' ? `SD ${dialog.sd} 라벨 정정`
      : dialog.kind === 'exclude' ? `SD ${dialog.sd} 제외`
        : dialog.kind === 'confirm' ? '실제 라벨 교체 확인' : '납품서 최종 확정'}
      locked={locked} onClose={() => setDialog(null)}>
      {stale && <p role="alert" className="text-danger">목록이 바뀌었습니다. 창을 닫고 최신 내용을 확인해 주세요.</p>}
      {dialog.kind === 'correct' && selected && <>
        {selected.factory && <p>{selected.factory.name}</p>}
        {dialog.items.map((item, index) => <div key={item.key} className="grid gap-2 sm:grid-cols-[1fr_2fr_7rem_auto]">
          <label>품번<Input value={item.sku} disabled={locked || stale} onChange={event => changeItem(item.key, { sku: event.target.value })} /></label>
          <label>품목명<Input value={item.name} disabled={locked || stale} onChange={event => changeItem(item.key, { name: event.target.value })} /></label>
          <label>수량<Input type="number" min={1} step={1} value={item.quantity} disabled={locked || stale}
            onChange={event => changeItem(item.key, { quantity: event.target.value })} /></label>
          <Button type="button" size="sm" variant="outline" className="self-end" aria-label={`품목 ${index + 1} 삭제`}
            disabled={locked || stale || dialog.items.length === 1}
            onClick={() => setDialog({ ...dialog, items: dialog.items.filter(row => row.key !== item.key) })}>삭제</Button>
        </div>)}
        <Button type="button" size="sm" variant="outline" className="justify-self-start" disabled={locked || stale}
          onClick={() => setDialog({ ...dialog, items: [...dialog.items, { key: crypto.randomUUID(), sku: '', name: '', quantity: '' }] })}>품목 추가</Button>
      </>}
      {dialog.kind === 'exclude' && selected && <>
        <div className="rounded-lg bg-muted p-3"><p className="font-medium">제외할 SD {selected.sd}{selected.factory && ` · ${selected.factory.name}`}</p><ItemList items={selected.items} /></div>
        {replacement && <div className="rounded-lg bg-muted p-3">
          <p className="font-medium">SD {replacement.sd} → SD {selected.sd}{replacement.factory && ` · ${replacement.factory.name}`}</p>
          <ItemList items={replacement.items} />
          <p className="mt-1">보정된 번호의 라벨을 인쇄합니다.</p>
        </div>}
        <label className="flex items-start gap-2">
          <input type="checkbox" checked={agreed} disabled={locked || stale} onChange={event => setAgreed(event.target.checked)} />
          {replacement ? `SD ${selected.sd} 박스가 미출고 상태이며 기존 라벨을 제거했습니다. 위 번호 보정에 동의합니다.`
            : '박스가 미출고 상태이며 기존 라벨을 제거했습니다.'}
        </label>
      </>}
      {dialog.kind === 'confirm' && <label className="flex items-start gap-2">
        <input type="checkbox" checked={agreed} disabled={locked || stale} onChange={event => setAgreed(event.target.checked)} />
        {pending?.kind === 'replace'
          ? `기존 SD ${pending.previousSd} 라벨을 제거하고 새 SD ${pending.sd} 라벨로 교체했습니다.`
          : `SD ${pending?.sd ?? ''}의 기존 라벨을 제거하고 정정 라벨로 교체했습니다.`}
      </label>}
      {dialog.kind === 'finalize' && <p>발행된 박스 {document.boxes.length}개를 최종 확정합니다.</p>}
      {errorMessage}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" size="sm" variant="outline" disabled={locked} onClick={() => setDialog(null)}>닫기</Button>
        {dialog.kind === 'correct' && <Button type="button" size="sm" disabled={locked || stale || !selected || !validCorrection}
          onClick={() => void apply({ type: 'correct', sd: dialog.sd, items: correctedItems,
            sourceItemIndexes: dialog.items.map(item => item.sourceIndex ?? null) })}>저장 및 재출력</Button>}
        {dialog.kind === 'exclude' && <Button type="button" size="sm" disabled={locked || stale || !selected || !agreed}
          onClick={() => void apply({ type: 'exclude', sd: dialog.sd })}>제외 확인</Button>}
        {dialog.kind === 'confirm' && <Button type="button" size="sm" disabled={locked || stale || !pending || !agreed}
          onClick={() => void apply({ type: 'confirm' })}>교체 완료</Button>}
        {dialog.kind === 'finalize' && <Button type="button" size="sm" disabled={stale || finalizeDisabled} title={finalizeHint}
          onClick={() => void apply({ type: 'finalize' })}>최종 확정</Button>}
      </div>
    </IssuedBoxDialog>}
  </section>
}

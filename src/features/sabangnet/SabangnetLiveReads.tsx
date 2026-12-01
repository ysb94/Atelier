import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input, Select } from '@/components/ui/input'
import { StatusPill } from '@/components/ui/status-pill'
import { useRenderWatch } from '@/lib/diagnostics/render-watch'
import {
  liveReadOperations,
  liveReadsPath,
  type LiveReadId,
  type LiveReadInputKey,
  type LiveReadItem,
  type LiveReadRequest,
  type LiveReadsResult,
} from './live-read-contract'
import { sandboxExampleAreas, type JsonValue } from './sandbox-product-contract'

type LookupInputs = Omit<LiveReadRequest, 'operation' | 'page'>
type DetailKey = Exclude<LiveReadInputKey, 'page' | 'startDate' | 'endDate'>
type CompletedRead = { item: LiveReadItem; request: LiveReadRequest; pageError?: LiveReadItem }
type ReadError = Extract<LiveReadsResult, { error: string }>

const detailFields = {
  productCode: { label: '사방넷 상품번호', hint: '상품 단건 조회에는 상품번호와 자체상품코드 중 하나를 입력' },
  customProductCode: { label: '자체상품코드', hint: '사방넷 상품에 저장한 자체 코드' },
  skuCode: { label: 'SKU 코드', hint: '주문관리 SKU 조회에 쓰는 skuCode' },
  noticeType: { label: '고시 분류코드', hint: '상품정보제공고시 분류코드. 예 WEAR' },
  categoryCode: { label: '마이카테고리 코드', hint: '마이카테고리 목록에서 받은 코드' },
  standardLargeCategory: { label: '표준카테고리 대분류', hint: '표준카테고리 목록에 쓰는 대분류. 예 FASHION_CLOTHES' },
  standardCategoryCode: { label: '표준카테고리 코드', hint: '표준카테고리 목록에서 받은 상세 코드' },
  memberId: { label: '창고 고객사 ID', hint: '물류사의 고객사 식별자 member_id' },
  shippingProductId: { label: '출고상품 ID', hint: '재고 단건에 쓰는 창고 출고상품 ID' },
  shippingProductIds: { label: '출고상품 ID 목록', hint: '재고 목록에 쓸 출고상품 ID를 쉼표로 구분' },
  receivingPlanId: { label: '입고예정 ID', hint: '입고예정 목록에서 받은 ID' },
  releaseIds: { label: '출고 ID 목록', hint: '출고 목록의 ID를 쉼표로 구분. 출고 ID·출고지시 ID·릴리즈코드 중 하나를 입력' },
  shippingOrderInfoId: { label: '출고지시 ID', hint: '출고지시의 shipping_order_info_id' },
  releaseCodes: { label: '릴리즈코드 목록', hint: '출고 목록의 릴리즈코드를 쉼표로 구분' },
  warehouseDate: { label: '창고 기준일', hint: '출고회차·운송장 등 단일 날짜 조회. 비우면 조회 종료일 사용' },
} satisfies Record<DetailKey, { label: string; hint: string }>

function inputLabel(key: LiveReadInputKey) {
  switch (key) {
    case 'page': return '페이지'
    case 'startDate': return '조회 시작일'
    case 'endDate': return '조회 종료일'
    default: return detailFields[key].label
  }
}

function missingInputs({ id, missing }: LiveReadItem) {
  if (!missing?.length) return ''
  if (id === 'product') return '사방넷 상품번호 또는 자체상품코드 중 하나'
  if (id === 'warehouse-release-items' || id === 'warehouse-release-item-stock') {
    return '출고 ID 목록, 출고지시 ID, 릴리즈코드 목록 중 하나'
  }
  return missing.map(inputLabel).join(', ')
}

const errorMessages: Record<ReadError['error'], string> = {
  invalid_input: '조회 날짜와 입력값을 확인해 주세요.',
  not_configured: '운영 조회 설정이 없습니다. %LOCALAPPDATA%/Atelier/sabangnet-live.env를 확인해 주세요.',
  authentication: '사방넷 운영 인증에 실패했습니다. 운영 키와 등록한 공인 IP를 확인해 주세요.',
  unavailable: '이 PC의 로컬 개발 화면에서 운영 조회를 실행할 수 있습니다.',
  busy: '사방넷 조회가 이미 진행 중입니다. 끝난 뒤 다시 눌러 주세요.',
  lookup: '사방넷 운영 조회를 완료하지 못했습니다.',
}

const statuses = {
  ok: { label: '조회 완료', tone: 'success' },
  failed: { label: '조회 실패', tone: 'danger' },
  skipped: { label: '조회 건너뜀', tone: 'muted' },
} as const

function operationLabel({ id, label }: { id: LiveReadId; label: string }) {
  if (id === 'category-one') return '마이카테고리 상세'
  if (id === 'standard-one') return '표준카테고리 상세'
  return label
}

const seoulDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', dateStyle: 'short' })

function resolveDates(inputs: LookupInputs = {}): LookupInputs {
  const endDate = inputs.endDate || seoulDate.format(new Date())
  const weekStart = Date.parse(endDate) - 6 * 86_400_000
  return {
    ...inputs,
    startDate: inputs.startDate || (Number.isFinite(weekStart) ? new Date(weekStart).toISOString().slice(0, 10) : undefined),
    endDate,
  }
}

function jsonObject(value: JsonValue | undefined) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : undefined
}

function responseCount(value: JsonValue | undefined) {
  const envelope = jsonObject(value)
  const data = envelope?.data ?? envelope?.response ?? value
  const details = jsonObject(data)
  const rows = [data, details?.results, details?.malls, details?.items, details?.details, details?.data_list].find(Array.isArray)
  return rows?.length
}

function ResultJson({ data }: { data: JsonValue }) {
  const [open, setOpen] = useState(false)
  return (
    <details onToggle={event => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer font-medium">전체 응답 JSON</summary>
      {open && <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-muted/25 p-3 text-xs">{JSON.stringify(data, null, 2)}</pre>}
    </details>
  )
}

type Props = {
  localDev: boolean
  busy: boolean
  loading: boolean
  beginLookup: () => boolean
  endLookup: () => void
}

export function SabangnetLiveReads({ localDev, busy, loading, beginLookup, endLookup }: Props) {
  useRenderWatch('SabangnetLiveReads')
  const [inputs, setInputs] = useState(resolveDates)
  const [selectedId, setSelectedId] = useState<LiveReadId>('orders')
  const [page, setPage] = useState('1')
  const [results, setResults] = useState<Partial<Record<LiveReadId, CompletedRead>>>({})
  const [error, setError] = useState<ReadError | null>(null)
  const selected = liveReadOperations.find(({ id }) => id === selectedId)
  const disabled = !localDev || busy

  function setInput(key: keyof LookupInputs, value: string) {
    setInputs(previous => ({ ...previous, [key]: value }))
  }

  async function lookup(request: LiveReadRequest, paging = false) {
    if (disabled || !beginLookup()) return
    setError(null)
    try {
      const query = new URLSearchParams()
      for (const [key, value] of Object.entries(request)) {
        const text = String(value ?? '').trim()
        if (text) query.set(key, text)
      }
      const response = await fetch(`${liveReadsPath}?${query}`, { method: 'POST', redirect: 'error', cache: 'no-store' })
      if (!response.headers.get('Content-Type')?.startsWith('application/json')) {
        setError({ error: 'unavailable' })
        return
      }
      const payload = await response.json() as LiveReadsResult
      if ('error' in payload) {
        setError(payload)
        return
      }
      const items = payload.results
      setResults(previous => {
        const next: typeof previous = request.operation === 'all' ? {} : { ...previous }
        for (const item of items) {
          const existing = previous[item.id]
          next[item.id] = paging && item.state !== 'ok' && existing
            ? { ...existing, pageError: item }
            : { item, request }
        }
        return next
      })
    } catch {
      setError({ error: 'lookup' })
    } finally {
      endLookup()
    }
  }

  function submitItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void lookup({ ...resolveDates(inputs), operation: selectedId, page: selected?.paged ? Number(page) : undefined })
  }

  const completed = Object.values(results)
  return (
    <Card aria-busy={loading}>
      <CardHeader><CardTitle>사방넷 운영 데이터 조회</CardTitle></CardHeader>
      <CardContent className="space-y-4 text-sm">
        <p className="text-muted-foreground">주문관리와 창고관리의 운영 데이터를 읽습니다. 조회해도 주문 상태는 그대로 유지됩니다.</p>
        <form onSubmit={submitItem} className="space-y-4">
          <fieldset disabled={disabled} className="space-y-3">
            <div className="flex flex-wrap items-end gap-3">
              <label className="grid gap-1.5">
                조회 시작일
                <Input type="date" value={inputs.startDate ?? ''} onChange={event => setInput('startDate', event.target.value)} />
              </label>
              <label className="grid gap-1.5">
                조회 종료일
                <Input type="date" value={inputs.endDate ?? ''} onChange={event => setInput('endDate', event.target.value)} />
              </label>
              <Button type="button" onClick={() => void lookup({ ...resolveDates(inputs), operation: 'all', page: 1 })}>
                운영 전체 조회
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">기본 기간은 서울 기준 오늘을 포함한 최근 7일입니다. 주문은 주문일 기준으로 한 번에 최대 60일까지 조회합니다. 전체 조회는 각 목록의 1페이지를 열며, 상세 조회에 필요한 코드가 비어 있으면 결과에 표시합니다.</p>
            <details className="rounded-md border border-border p-3">
              <summary className="cursor-pointer font-medium">상세 조회 조건</summary>
              <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {(Object.entries(detailFields) as [DetailKey, typeof detailFields[DetailKey]][]).map(([key, { label, hint }]) => (
                  <div key={key} className="grid content-start gap-1.5">
                    <label htmlFor={`sabangnet-reads-${key}`}>{label}</label>
                    <Input id={`sabangnet-reads-${key}`} type={key === 'warehouseDate' ? 'date' : 'text'}
                      aria-describedby={`sabangnet-reads-hint-${key}`} autoComplete="off"
                      value={inputs[key] ?? ''} onChange={event => setInput(key, event.target.value)} />
                    <p id={`sabangnet-reads-hint-${key}`} className="text-xs text-muted-foreground">{hint}</p>
                  </div>
                ))}
              </div>
            </details>
            <div className="flex flex-wrap items-end gap-3">
              <label className="grid gap-1.5">
                조회 항목
                <Select value={selectedId} onChange={event => { setSelectedId(event.target.value as LiveReadId); setPage('1') }}>
                  {Object.entries(sandboxExampleAreas).map(([area, { label }]) => (
                    <optgroup key={area} label={label}>
                      {liveReadOperations.filter(operation => operation.area === area).map(operation => (
                        <option key={operation.id} value={operation.id}>{operationLabel(operation)}</option>
                      ))}
                    </optgroup>
                  ))}
                </Select>
              </label>
              {selected?.paged && (
                <label className="grid w-24 gap-1.5">
                  페이지
                  <Input type="number" min={1} max={2_147_483_647} step={1} required value={page} onChange={event => setPage(event.target.value)} />
                </label>
              )}
              <Button type="submit" variant="outline">선택 항목 조회</Button>
            </div>
          </fieldset>
        </form>
        {!localDev && <p className="text-muted-foreground">{errorMessages.unavailable}</p>}
        {loading && <p role="status" className="text-muted-foreground">사방넷 운영 데이터를 조회 중입니다.</p>}
        {error && <p role="alert" className="break-words text-danger">{errorMessages[error.error]} {error.reason}</p>}
        {completed.length > 0 && (
          <div className="space-y-4">
            <p role="status" className="text-muted-foreground">
              완료 {completed.filter(({ item }) => item.state === 'ok').length}개 · 실패 {completed.filter(({ item }) => item.state === 'failed').length}개 · 건너뜀 {completed.filter(({ item }) => item.state === 'skipped').length}개
            </p>
            {Object.entries(sandboxExampleAreas).map(([area, { label }]) => {
              const operations = liveReadOperations.filter(operation => operation.area === area && results[operation.id])
              if (!operations.length) return null
              return (
                <section key={area} aria-label={label} className="space-y-2">
                  <h3 className="font-semibold">{label}</h3>
                  <div className="divide-y divide-border rounded-md border border-border px-3">
                    {operations.map(operation => {
                      const read = results[operation.id]
                      if (!read) return null
                      const { item, request, pageError } = read
                      const status = statuses[item.state]
                      const currentPage = item.page ?? request.page ?? 1
                      const count = responseCount(item.data)
                      const empty = item.state === 'ok' && (item.totalCount === 0 || count === 0)
                      const label = operationLabel(operation)
                      const required = missingInputs(item)
                      const hasNext = item.hasNextPage ?? (item.totalPages != null && currentPage < item.totalPages)
                      const loadPage = (page: number) => void lookup({ ...request, operation: item.id, page }, true)
                      return (
                        <section key={item.id} aria-label={label} className="space-y-2 py-3">
                          <div className="flex flex-wrap items-center gap-2">
                            <h4 className="font-semibold">{label}</h4>
                            <StatusPill tone={status.tone}>{empty ? '조회 결과 없음' : status.label}</StatusPill>
                            {!empty && item.status != null && <span className="text-xs text-muted-foreground">HTTP {item.status}</span>}
                            {!empty && item.responseCode && <span className="break-all text-xs text-muted-foreground">{item.responseCode}</span>}
                          </div>
                          {!required && !empty && item.reason && <p className={item.state === 'failed' ? 'break-words text-danger' : 'break-words text-muted-foreground'}>{item.reason}</p>}
                          {required && <p className="text-muted-foreground">필수 입력 · {required}</p>}
                          {item.state === 'ok' && (
                            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                              {count != null && <span>받은 항목 {count.toLocaleString()}건</span>}
                              {item.totalCount != null && <span>전체 {item.totalCount.toLocaleString()}건</span>}
                              {operation.paged && <span>{currentPage}페이지{item.totalPages ? ` / 총 ${item.totalPages}페이지` : ''}</span>}
                              {operation.paged && currentPage > 1 && (
                                <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => loadPage(currentPage - 1)}>이전 페이지</Button>
                              )}
                              {operation.paged && hasNext && (
                                <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => loadPage(currentPage + 1)}>다음 페이지</Button>
                              )}
                            </div>
                          )}
                          {pageError && <p role="alert" className="break-words text-danger">요청한 페이지를 불러오지 못했습니다. {pageError.reason}</p>}
                          {item.data !== undefined && <ResultJson data={item.data} />}
                        </section>
                      )
                    })}
                  </div>
                </section>
              )
            })}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

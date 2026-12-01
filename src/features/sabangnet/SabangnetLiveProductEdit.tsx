import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input, Textarea } from '@/components/ui/input'
import { StatusPill } from '@/components/ui/status-pill'
import type { LiveProduct } from './live-product-contract'
import {
  editableLiveProductCode, liveProductEditPath,
  type LiveProductEditCheck, type LiveProductEditField, type LiveProductEditRequest, type LiveProductEditResult,
} from './live-product-edit-contract'

type Field = LiveProductEditCheck['field']
type Target = { field: Exclude<Field, 'optionAlias'> } | { field: 'optionAlias'; optionDetailName: string }
type Draft = Target & LiveProductEditField
type EditError = Extract<LiveProductEditResult, { error: string }>['error']

const fieldLabels: Record<Field, string> = {
  printProductName: '출력 상품명',
  detailHtml: '기본 상세 HTML',
  optionAlias: '옵션 별칭',
}

const errors: Record<EditError, string> = {
  invalid_input: '저장할 항목과 값의 형식을 확인해 주세요.',
  not_configured: '운영 사방넷 설정을 확인해 주세요.',
  authentication: '운영 사방넷 인증에 실패했습니다.',
  permission: '이 서비스 계정에는 상품 수정 권한이 없습니다.',
  unavailable: '로컬 개발 서버에서 편집 요청을 처리할 수 없습니다.',
  busy: '다른 사방넷 요청이 진행 중입니다.',
  not_found: '편집 대상 상품을 다시 찾지 못했습니다.',
  conflict: '사방넷의 현재 값이 처음 조회한 값과 달라 저장을 완료하지 못했습니다.',
  vendor_rejected: '사방넷이 상품 수정 요청을 거부했습니다.',
  lookup: '저장 결과를 확인하지 못했습니다. 상품을 다시 조회해 반영 여부를 확인해 주세요.',
}

function text(value: unknown) {
  return typeof value === 'string' ? value : null
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

function productFields(product: LiveProduct) {
  const optionRows = record(product.optionInfo)?.options
  const options = Array.isArray(optionRows) ? optionRows.map(row => {
    const option = record(row)
    return { optionDetailName: text(option?.optionDetailName) ?? '', alias: text(option?.abbreviationName) }
  }) : []
  const nameCounts = new Map<string, number>()
  for (const { optionDetailName } of options) {
    nameCounts.set(optionDetailName, (nameCounts.get(optionDetailName) ?? 0) + 1)
  }
  const aliases = new Map(options.filter(({ optionDetailName }) =>
    optionDetailName.trim() && nameCounts.get(optionDetailName) === 1,
  ).map(({ optionDetailName, alias }) => [optionDetailName, alias]))
  return { printProductName: text(product.prtProductName), detailHtml: text(product.productDetailDescription), options, aliases }
}

function keyOf({ field, optionDetailName }: Pick<LiveProductEditCheck, 'field' | 'optionDetailName'>) {
  return field === 'optionAlias' ? `option:${optionDetailName}` : field
}

function currentValue(fields: ReturnType<typeof productFields>, target: Target) {
  return target.field === 'optionAlias' ? fields.aliases.get(target.optionDetailName) : fields[target.field]
}

function requestFor(drafts: Iterable<Draft>): LiveProductEditRequest {
  const request: LiveProductEditRequest = { productCode: editableLiveProductCode }
  const optionAliases: NonNullable<LiveProductEditRequest['optionAliases']> = []
  for (const draft of drafts) {
    const { previous, next } = draft
    if (draft.field === 'optionAlias') optionAliases.push({ optionDetailName: draft.optionDetailName, previous, next })
    else request[draft.field] = { previous, next }
  }
  if (optionAliases.length) request.optionAliases = optionAliases
  return request
}

function resultMessage(result: LiveProductEditResult) {
  if ('error' in result) return errors[result.error]
  return result.status === 'verified' ? '사방넷 재조회에서 변경값의 반영을 확인했습니다.'
    : '사방넷에서 일부 또는 전체 변경값의 반영을 확인하지 못했습니다.'
}

type Props = {
  product: LiveProduct
  busy: boolean
  saving: boolean
  beginSave: () => boolean
  endSave: () => void
  onProduct: (product: LiveProduct) => void
  onRefresh: () => Promise<LiveProduct | null>
}

export function SabangnetLiveProductEdit({ product, busy, saving, beginSave, endSave, onProduct, onRefresh }: Props) {
  const [drafts, setDrafts] = useState(new Map<string, Draft>())
  const [result, setResult] = useState<LiveProductEditResult | null>(null)
  const [mustRefresh, setMustRefresh] = useState(false)
  const [refreshMessage, setRefreshMessage] = useState('')
  const fields = productFields(product)
  const stale = [...drafts.values()].filter(draft => currentValue(fields, draft) !== draft.previous)
  const canSave = !busy && !mustRefresh && drafts.size > 0 && stale.length === 0

  function change(target: Target, previous: string | null, next: string) {
    setDrafts(drafts => {
      const updated = new Map(drafts)
      if (next === (previous ?? '')) updated.delete(keyOf(target))
      else updated.set(keyOf(target), { ...target, previous, next })
      return updated
    })
  }

  async function refresh() {
    setRefreshMessage('')
    const refreshed = await onRefresh()
    if (!refreshed || String(refreshed.productCode) !== editableLiveProductCode) {
      setRefreshMessage('현재 상품 값을 다시 불러오지 못했습니다. 초안은 남아 있습니다.')
      return
    }
    const freshFields = productFields(refreshed)
    const remaining = new Map([...drafts].filter(([, draft]) => currentValue(freshFields, draft) !== draft.next))
    const matched = drafts.size - remaining.size
    setDrafts(remaining)
    setMustRefresh(false)
    setRefreshMessage(matched ? `현재 상품 값을 다시 불러왔습니다. 초안 ${matched}개가 현재 값과 일치합니다.`
      : '현재 상품 값을 다시 불러왔습니다.')
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canSave || !beginSave()) return
    setResult(null)
    setRefreshMessage('')
    try {
      const response = await fetch(liveProductEditPath, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestFor(drafts.values())), redirect: 'error', cache: 'no-store',
      })
      if (!response.headers.get('Content-Type')?.startsWith('application/json')) {
        setResult({ error: 'lookup' })
        setMustRefresh(true)
        return
      }
      const next = await response.json() as LiveProductEditResult
      if (!next || (!('error' in next) && !Array.isArray(next.checks))) throw new Error('Invalid product edit response')
      const refreshed = next.product && String(next.product.productCode) === editableLiveProductCode ? next.product : undefined
      if (refreshed) onProduct(refreshed)
      if ('error' in next) {
        setMustRefresh(!refreshed && ['lookup', 'conflict', 'vendor_rejected', 'not_found'].includes(next.error))
        setResult(next)
      } else {
        const checks = next.checks.map(check => ({ ...check, applied: check.applied && check.actual === check.requested }))
        const matched = new Set(checks.filter(check => check.applied && drafts.get(keyOf(check))?.next === check.requested).map(keyOf))
        setDrafts(drafts => {
          const updated = new Map(drafts)
          for (const key of matched) updated.delete(key)
          return updated
        })
        setMustRefresh(!refreshed)
        setResult({ ...next, checks, status: next.status === 'verified' && refreshed && matched.size === drafts.size ? 'verified' : 'unverified' })
      }
    } catch {
      setResult({ error: 'lookup' })
      setMustRefresh(true)
    } finally {
      endSave()
    }
  }

  const verified = result !== null && 'status' in result && result.status === 'verified'
  return (
    <Card role="region" aria-labelledby="sabangnet-product-edit-title" aria-busy={saving}>
      <CardHeader><CardTitle id="sabangnet-product-edit-title">운영 상품 편집</CardTitle></CardHeader>
      <CardContent className="space-y-4 text-sm">
        <p className="text-muted-foreground">시험 상품 {editableLiveProductCode} · 변경한 값만 저장한 뒤 사방넷에서 다시 조회합니다.</p>
        <form onSubmit={event => void save(event)} className="space-y-4">
          <fieldset disabled={busy} className="space-y-4">
            <label className="grid gap-1.5">
              출력 상품명
              <Input value={drafts.get('printProductName')?.next ?? fields.printProductName ?? ''}
                onChange={event => change({ field: 'printProductName' }, fields.printProductName, event.target.value)} />
            </label>
            <div className="grid gap-1.5">
              <label htmlFor="sabangnet-product-detail-html">기본 상세 HTML</label>
              <Textarea id="sabangnet-product-detail-html" rows={8} className="font-mono" spellCheck={false}
                value={drafts.get('detailHtml')?.next ?? fields.detailHtml ?? ''}
                onChange={event => change({ field: 'detailHtml' }, fields.detailHtml, event.target.value)} />
            </div>
            {fields.options.length > 0 && (
              <details className="rounded-md border border-border p-3">
                <summary className="cursor-pointer font-medium">옵션 별칭 편집 ({fields.options.length}개)</summary>
                <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {fields.options.map(({ optionDetailName, alias }, index) => {
                    const target = { field: 'optionAlias', optionDetailName } as const
                    const editable = fields.aliases.has(optionDetailName)
                    return (
                      <label key={index} className="grid gap-1.5">
                        {optionDetailName || '옵션 상세명 없음'}
                        {!editable && <span className="text-xs text-muted-foreground">상세명을 고유하게 확인할 수 없어 편집할 수 없습니다.</span>}
                        <Input aria-label={`옵션 별칭 · ${optionDetailName || '상세명 없음'}`}
                          value={(editable ? drafts.get(keyOf(target))?.next : undefined) ?? alias ?? ''} disabled={!editable}
                          onChange={event => change(target, alias, event.target.value)} />
                      </label>
                    )
                  })}
                </div>
              </details>
            )}
          </fieldset>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" disabled={!canSave}>{saving ? '저장·재조회 중…' : '사방넷에 저장'}</Button>
            <Button type="button" variant="outline" disabled={busy} onClick={() => void refresh()}>현재 상품 다시 조회</Button>
            {drafts.size > 0 && <Button type="button" variant="ghost" disabled={busy} onClick={() => setDrafts(new Map())}>초안 지우기</Button>}
          </div>
        </form>
        {mustRefresh && <p className="text-danger">다시 저장하기 전에 현재 상품을 조회해 주세요. 초안은 남아 있습니다.</p>}
        {stale.length > 0 && (
          <p role="alert" className="text-danger">
            현재 값이 달라진 항목 · {stale.map(draft => draft.field === 'optionAlias' ? draft.optionDetailName : fieldLabels[draft.field]).join(', ')}.
            아래 조회 결과에서 현재 값을 확인한 후 해당 입력을 다시 편집하거나 초안을 지워 주세요.
          </p>
        )}
        {refreshMessage && <p role="status" className="text-muted-foreground">{refreshMessage}</p>}
        {result && (
          <section className="space-y-2 rounded-md border border-border p-3" aria-label="상품 저장 결과">
            <p role={verified ? 'status' : 'alert'} className={verified ? 'text-success' : 'text-danger'}>{resultMessage(result)} {result.reason}</p>
            {'checks' in result && result.checks.length > 0 && (
              <ul className="space-y-2">
                {result.checks.map(check => (
                  <li key={keyOf(check)} className="space-y-1">
                    <span className="mr-2 font-medium">{fieldLabels[check.field]}{check.optionDetailName && ` · ${check.optionDetailName}`}</span>
                    <StatusPill tone={check.applied ? 'success' : 'warning'}>{check.applied ? '반영 확인' : '반영 미확인'}</StatusPill>
                    <details>
                      <summary className="cursor-pointer text-muted-foreground">요청값과 재조회값</summary>
                      <dl className="mt-1 space-y-1">
                        <dt>요청값</dt><dd><pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all">{check.requested || '빈 문자열'}</pre></dd>
                        <dt>재조회값</dt><dd><pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all">{check.actual === null ? '확인된 값 없음' : check.actual || '빈 문자열'}</pre></dd>
                      </dl>
                    </details>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </CardContent>
    </Card>
  )
}

import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { useRenderWatch } from '@/lib/diagnostics/render-watch'
import { liveOrderLinksPath, maxOrderLinkDays, orderLinkDateRange, parseOrderLinksQuery, type LiveOrderLinksResult } from './live-order-links-contract'

const errors: Record<Extract<LiveOrderLinksResult, { error: string }>['error'], string> = {
  invalid_input: `쇼핑몰 상품코드와 최대 ${maxOrderLinkDays}일의 주문일 범위를 입력해 주세요.`,
  not_configured: '운영 사방넷 조회 설정을 확인해 주세요.',
  authentication: '운영 사방넷 인증에 실패했습니다. 운영 키와 등록한 공인 IP를 확인해 주세요.',
  permission: '이 서비스 계정에는 운영 주문 조회 권한이 없습니다.',
  lookup: '사방넷 주문을 조회하지 못했습니다. 잠시 후 다시 조회해 주세요.',
  unavailable: '로컬 개발 서버에서 조회할 수 있습니다.',
  busy: '다른 사방넷 요청이 진행 중입니다. 완료 후 다시 조회해 주세요.',
}

const headers = ['쇼핑몰', '쇼핑몰 계정', '수집 옵션명', '사방넷 품번', '사방넷 단품번호', '확정 단품명', '주문 행']
const pageSize = 50

export function SabangnetOrderLinks({ localDev, busy, loading, beginLookup, endLookup }: {
  localDev: boolean
  busy: boolean
  loading: boolean
  beginLookup: () => boolean
  endLookup: () => void
}) {
  useRenderWatch('SabangnetOrderLinks')
  const [query, setQuery] = useState(() => ({ mallProductCode: '', ...orderLinkDateRange() }))
  const [result, setResult] = useState<LiveOrderLinksResult | 'cancelled' | null>(null)
  const [page, setPage] = useState(1)
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => {
    request.current?.abort()
    request.current = null
  }, [])
  const disabled = !localDev || busy

  function changeField(field: keyof typeof query, value: string) {
    setQuery(previous => ({ ...previous, [field]: value }))
    setResult(null)
  }

  async function lookup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (disabled || request.current) return
    const params = new URLSearchParams(query)
    if (!parseOrderLinksQuery(params)) {
      setResult({ error: 'invalid_input' })
      return
    }
    if (!beginLookup()) return
    const controller = new AbortController()
    request.current = controller
    setResult(null)
    setPage(1)
    try {
      const response = await fetch(`${liveOrderLinksPath}?${params}`, {
        method: 'POST', redirect: 'error', cache: 'no-store', signal: controller.signal,
      })
      const output: LiveOrderLinksResult | null = response.headers.get('Content-Type')?.startsWith('application/json')
        ? await response.json() : { error: 'unavailable' }
      if (request.current === controller) {
        const valid = output && typeof output === 'object'
          && ('error' in output || (['complete', 'partial'].includes(output.status) && Array.isArray(output.rows)))
        setResult(valid ? output : { error: 'lookup' })
      }
    } catch {
      if (request.current === controller) setResult({ error: 'lookup' })
    } finally {
      if (request.current === controller) {
        request.current = null
        endLookup()
      }
    }
  }

  function cancel() {
    const controller = request.current
    if (!controller) return
    request.current = null
    controller.abort()
    endLookup()
    setResult('cancelled')
  }

  const output = result && result !== 'cancelled' && 'rows' in result ? result : null
  const pageCount = output ? Math.ceil(output.rows.length / pageSize) : 0
  const offset = (page - 1) * pageSize
  return (
    <Card aria-busy={loading}>
      <CardContent className="space-y-3 pt-5 text-sm">
        <p className="text-muted-foreground">실제 주문에 적용된 품번·단품을 확인합니다. 주문일 기준 한 번에 최대 {maxOrderLinkDays}일을 조회할 수 있습니다.</p>
        <form onSubmit={lookup} className="flex flex-wrap items-end gap-2">
          <label className="grid gap-1.5">쇼핑몰 상품코드
            <Input type="text" value={query.mallProductCode} onChange={event => changeField('mallProductCode', event.target.value)}
              autoComplete="off" maxLength={100} required disabled={disabled} />
          </label>
          <label className="grid gap-1.5">시작일
            <Input type="date" value={query.startDate} onChange={event => changeField('startDate', event.target.value)}
              max={query.endDate || orderLinkDateRange().endDate} required disabled={disabled} />
          </label>
          <label className="grid gap-1.5">종료일
            <Input type="date" value={query.endDate} onChange={event => changeField('endDate', event.target.value)}
              min={query.startDate} max={orderLinkDateRange().endDate} required disabled={disabled} />
          </label>
          <Button type="submit" disabled={disabled}>{loading ? '조회 중…' : '주문 연결 조회'}</Button>
          {loading && <Button type="button" variant="ghost" onClick={cancel}>조회 취소</Button>}
        </form>
        {!localDev && <p className="text-muted-foreground">{errors.unavailable}</p>}
        {loading && <p role="status" className="text-muted-foreground">사방넷에서 주문 연결을 조회하고 있습니다.</p>}
        {result === 'cancelled' && <p role="status" className="text-muted-foreground">조회를 취소했습니다.</p>}
        {result && result !== 'cancelled' && 'error' in result && <p role="alert" className="text-danger">{errors[result.error] ?? errors.lookup}</p>}
        {output?.status === 'partial' && <p role="status" className="text-warning">조회가 일부만 완료됐습니다. 누락 여부를 확인하려면 기간을 줄여 다시 조회해 주세요.</p>}
        {output?.status === 'complete' && !output.rows.length && <p role="status" className="text-muted-foreground">해당 기간에 이 상품코드의 주문 이력이 없습니다.</p>}
        {output && output.rows.length > 0 && <>
          <p role="status" className="text-muted-foreground">주문에서 확인된 연결 {output.rows.length.toLocaleString()}개. 같은 연결은 한 줄로 합쳐 표시합니다.</p>
          <div className="overflow-x-auto rounded-md border border-border" tabIndex={0} role="region" aria-label="주문 연결 결과 표">
            <table className="min-w-full text-left" aria-label="주문에 적용된 품번과 단품">
              <thead className="bg-primary text-primary-foreground">
                <tr>{headers.map(label => <th key={label} scope="col" className="whitespace-nowrap px-3 py-2">{label}</th>)}</tr>
              </thead>
              <tbody>
                {output.rows.slice(offset, offset + pageSize).map((row, index) => (
                  <tr key={offset + index} className="border-b border-border last:border-0">
                    {[row.shopName, row.shopAccount, row.collectedOption, row.productCode, row.unitCode, row.confirmedOption].map((value, column) => (
                      <td key={column} className="min-w-24 break-words px-3 py-2">{value || '—'}</td>
                    ))}
                    <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{row.count.toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {pageCount > 1 && <nav aria-label="주문 연결 결과 페이지" className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" size="sm" disabled={page === 1} onClick={() => setPage(page - 1)}>이전 페이지</Button>
            <span className="text-muted-foreground">{page} / {pageCount} 페이지</span>
            <Button type="button" variant="outline" size="sm" disabled={page === pageCount} onClick={() => setPage(page + 1)}>다음 페이지</Button>
          </nav>}
        </>}
      </CardContent>
    </Card>
  )
}

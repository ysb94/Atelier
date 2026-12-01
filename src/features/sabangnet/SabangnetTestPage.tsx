import { useEffect, useRef, useState, type FormEvent } from 'react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { useRenderWatch } from '@/lib/diagnostics/render-watch'
import { SabangnetCrudTable, SabangnetExampleResults } from './SabangnetExamples'
import { SabangnetLiveProduct } from './SabangnetLiveProduct'
import { SabangnetLiveProductEdit } from './SabangnetLiveProductEdit'
import { SabangnetLiveReads } from './SabangnetLiveReads'
import { SabangnetOrderMatrix } from './SabangnetOrderMatrix'
import { SabangnetSalesChannels } from './SabangnetSalesChannels'
import { liveOrderMatrixPath, type LiveOrderMatrixResult } from './live-order-matrix-contract'
import { isLiveProductCode, liveProductPath, type LiveProduct, type LiveProductError, type LiveProductResult } from './live-product-contract'
import { editableLiveProductCode } from './live-product-edit-contract'
import {
  exampleProductCode,
  sandboxExamples,
  sandboxExamplesPath,
  sandboxProductPath,
  type SandboxExamplesResult,
  type SandboxProductError,
  type SandboxProductResult,
} from './sandbox-product-contract'

const errorMessages: Record<SandboxProductError, string> = {
  not_configured: '샌드박스 설정 세 항목을 확인해 주세요. Windows에서는 %LOCALAPPDATA%/Atelier/sabangnet-sandbox.env를 먼저 읽습니다. 이 파일이 없으면 프로젝트의 .env.sabangnet-sandbox.local을 읽습니다.',
  authentication: '사방넷 샌드박스 인증에 실패했습니다. 샌드박스 키와 개발자센터에 등록한 공인 IP를 확인해 주세요.',
  lookup: '사방넷 샌드박스 상품을 조회하지 못했습니다.',
  response_format: '사방넷 상품 응답에서 상품번호와 상품명을 확인할 수 없습니다.',
  unavailable: '로컬 개발 서버에서만 조회할 수 있습니다.',
  busy: '이미 사방넷 샌드박스 조회가 진행 중입니다.',
}

const liveErrors: Record<LiveProductError, string> = {
  invalid_code: '상품번호를 숫자로만 입력해 주세요.',
  not_configured: '운영 조회 설정이 없습니다. %LOCALAPPDATA%/Atelier/sabangnet-live.env의 세 항목을 확인해 주세요.',
  authentication: '사방넷 운영 인증에 실패했습니다. 운영 키와 등록한 공인 IP를 확인해 주세요.',
  permission: '이 서비스 계정에는 운영 상품 조회 권한이 없습니다.',
  not_found: '입력한 상품번호의 조회 결과가 없습니다.',
  product_failed: '사방넷이 이 상품 조회를 실패로 반환했습니다.',
  code_mismatch: '사방넷 응답의 상품번호가 입력한 번호와 일치하지 않습니다.',
  response_format: '사방넷 상품 응답 형식을 확인할 수 없습니다.',
  lookup: '사방넷 운영 상품을 조회하지 못했습니다.',
  unavailable: errorMessages.unavailable,
  busy: '이미 사방넷 운영 상품 조회가 진행 중입니다.',
}

export function SabangnetTestPage() {
  useRenderWatch('SabangnetTestPage')
  const [loading, setLoading] = useState<'live' | 'product' | 'examples' | 'reads' | 'edit' | 'matrix' | null>(null)
  const lookupInProgress = useRef(false)
  const matrixRequest = useRef<AbortController | null>(null)
  const [result, setResult] = useState<SandboxProductResult | null>(null)
  const [examples, setExamples] = useState<SandboxExamplesResult | null>(null)
  const [liveCode, setLiveCode] = useState('')
  const [liveResult, setLiveResult] = useState<Extract<LiveProductResult, { product: LiveProduct }> | null>(null)
  const [liveReadError, setLiveReadError] = useState<LiveProductError | null>(null)
  const [matrixResult, setMatrixResult] = useState<LiveOrderMatrixResult | 'cancelled' | null>(null)
  const localDev = import.meta.env.DEV && ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)

  useEffect(() => () => {
    matrixRequest.current?.abort()
    matrixRequest.current = null
  }, [])

  function beginLookup(kind: NonNullable<typeof loading>) {
    if (!localDev || lookupInProgress.current) return false
    lookupInProgress.current = true
    setLoading(kind)
    return true
  }

  function endLookup() {
    lookupInProgress.current = false
    setLoading(null)
  }

  async function lookupLive(): Promise<LiveProduct | null> {
    if (!localDev || lookupInProgress.current) return null
    if (!isLiveProductCode(liveCode)) {
      setLiveReadError('invalid_code')
      return null
    }
    if (!beginLookup('live')) return null
    setLiveReadError(null)
    try {
      const query = new URLSearchParams({ productCode: liveCode })
      const response = await fetch(`${liveProductPath}?${query}`, { method: 'POST', redirect: 'error' })
      const result: LiveProductResult = response.headers.get('Content-Type')?.startsWith('application/json')
        ? await response.json() as LiveProductResult
        : { error: 'unavailable' }
      if ('error' in result) {
        setLiveReadError(result.error)
        return null
      }
      setLiveResult(result)
      return result.product
    } catch {
      setLiveReadError('lookup')
      return null
    } finally {
      endLookup()
    }
  }

  function submitLiveLookup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void lookupLive()
  }

  async function lookupOrderMatrix() {
    if (!beginLookup('matrix')) return
    const controller = new AbortController()
    matrixRequest.current = controller
    setMatrixResult(null)
    const report = (result: LiveOrderMatrixResult) => {
      if (matrixRequest.current === controller && !controller.signal.aborted) setMatrixResult(result)
    }
    try {
      const response = await fetch(liveOrderMatrixPath, {
        method: 'POST', redirect: 'error', cache: 'no-store', signal: controller.signal,
      })
      if (!response.headers.get('Content-Type')?.startsWith('application/json')) {
        report({ error: 'unavailable' })
        return
      }
      const result = await response.json() as LiveOrderMatrixResult
      if ('error' in result) report(result)
      else if ((result.status === 'complete' || result.status === 'partial') && Array.isArray(result.rows)
        && typeof result.startDate === 'string' && typeof result.endDate === 'string') report(result)
      else report({ error: 'lookup' })
    } catch {
      report({ error: 'lookup' })
    } finally {
      if (matrixRequest.current === controller) {
        matrixRequest.current = null
        endLookup()
      }
    }
  }

  function cancelOrderMatrix() {
    const controller = matrixRequest.current
    if (!controller) return
    matrixRequest.current = null
    controller.abort()
    setMatrixResult('cancelled')
    endLookup()
  }

  function applyEditedProduct(product: LiveProduct) {
    if (String(product.productCode) !== editableLiveProductCode) return
    setLiveResult(previous => previous && String(previous.product.productCode) === editableLiveProductCode
      ? { ...previous, product } : previous)
  }

  async function lookup(kind: 'product' | 'examples') {
    if (!beginLookup(kind)) return
    const path = kind === 'product' ? sandboxProductPath : sandboxExamplesPath
    if (kind === 'product') setResult(null)
    else setExamples(null)
    const reportError = (error: SandboxProductError) => {
      if (kind === 'product') setResult({ error })
      else setExamples({ error })
    }
    try {
      const response = await fetch(path, { method: 'POST', redirect: 'error' })
      if (!response.headers.get('Content-Type')?.startsWith('application/json')) {
        reportError('unavailable')
        return
      }
      const payload: unknown = await response.json()
      if (kind === 'product') setResult(payload as SandboxProductResult)
      else setExamples(payload as SandboxExamplesResult)
    } catch {
      reportError('lookup')
    } finally {
      endLookup()
    }
  }

  return (
    <>
      <PageHeader title="사방넷TEST" eyebrow={false} />
      <div className="space-y-4">
        <SabangnetLiveReads localDev={localDev} busy={loading !== null} loading={loading === 'reads'}
          beginLookup={() => beginLookup('reads')} endLookup={endLookup} />
        <Card aria-busy={loading === 'live'}>
          <CardHeader><CardTitle>운영 상품 단건 조회</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-sm">
            <form onSubmit={submitLiveLookup} className="flex flex-wrap items-end gap-2">
              <label className="grid gap-1.5">
                사방넷 상품번호
                <Input value={liveCode} onChange={event => { setLiveCode(event.target.value); setLiveResult(null); setLiveReadError(null) }}
                  name="productCode" inputMode="numeric" autoComplete="off" disabled={!localDev || loading === 'live' || loading === 'edit'} />
              </label>
              <Button type="submit" disabled={!localDev || Boolean(loading)}>
                {loading === 'live' ? '운영 상품 조회 중…' : '운영 상품 조회'}
              </Button>
              <Button type="button" variant="outline" disabled={!localDev || Boolean(loading)} onClick={() => void lookupOrderMatrix()}>
                전체 조회
              </Button>
              {loading === 'matrix' && <Button type="button" variant="ghost" onClick={cancelOrderMatrix}>전체 조회 취소</Button>}
            </form>
            {loading === 'live' && <p role="status" className="text-muted-foreground">사방넷에서 운영 상품 한 건을 읽는 중입니다.</p>}
            {loading === 'matrix' && <p role="status" className="text-muted-foreground">최근 6개월 주문에서 쇼핑몰 상품코드를 조회 중입니다. 주문량에 따라 시간이 걸릴 수 있습니다.</p>}
            {matrixResult === 'cancelled' && <p role="status" className="text-muted-foreground">전체 조회를 취소했습니다.</p>}
            {!localDev && <p className="text-muted-foreground">{liveErrors.unavailable}</p>}
            {liveReadError && <p role="alert" className="text-danger">{liveErrors[liveReadError]}</p>}
          </CardContent>
        </Card>
        {matrixResult && matrixResult !== 'cancelled' && <SabangnetOrderMatrix result={matrixResult} />}
        {liveResult && <>
          <SabangnetSalesChannels product={liveResult.product} orders={liveResult.orderChannels} />
          {localDev && liveCode === editableLiveProductCode && String(liveResult.product.productCode) === editableLiveProductCode && (
            <SabangnetLiveProductEdit product={liveResult.product} busy={loading !== null} saving={loading === 'edit'}
              beginSave={() => beginLookup('edit')} endSave={endLookup} onProduct={applyEditedProduct} onRefresh={lookupLive} />
          )}
          <SabangnetLiveProduct product={liveResult.product} />
        </>}
        <Card>
          <CardContent className="space-y-4 p-5 text-sm" aria-busy={Boolean(loading)}>
            <p className="text-muted-foreground">사방넷 샌드박스에서 주문관리와 창고관리 조회 예제를 {sandboxExamples.length}개 요청으로 실행합니다. 상품 단건 예제 번호는 {exampleProductCode}입니다.</p>
            <p className="text-muted-foreground">일부 창고관리는 물류사 권한이 필요합니다. 목록은 샌드박스 고정 조건의 첫 페이지를 표시합니다.</p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" disabled={!localDev || Boolean(loading)} onClick={() => void lookup('examples')}>
                {loading === 'examples' ? '전체 예제 조회 중…' : '전체 예제 조회'}
              </Button>
              <Button type="button" variant="outline" disabled={!localDev || Boolean(loading)} onClick={() => void lookup('product')}>
                {loading === 'product' ? '상품 조회 중…' : '예제 상품 조회'}
              </Button>
            </div>
            {!localDev && <p className="text-muted-foreground">{errorMessages.unavailable}</p>}
            {loading === 'examples' && <p role="status" className="text-muted-foreground">조회가 끝나면 요청별 결과를 표시합니다.</p>}
            {examples && 'error' in examples && <p role="alert" className="text-danger">
              {examples.error === 'lookup' ? '전체 예제 조회를 완료하지 못했습니다.' : errorMessages[examples.error]}
            </p>}
            {result && 'error' in result && (
              <p role="alert" className="text-danger">{errorMessages[result.error]}</p>
            )}
            {result && 'product' in result && (
              <dl aria-live="polite" className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-lg border border-border bg-muted/25 p-3">
                <dt className="text-muted-foreground">상품번호</dt><dd>{result.product.productCode}</dd>
                <dt className="text-muted-foreground">상품명</dt><dd className="break-words">{result.product.productName}</dd>
              </dl>
            )}
          </CardContent>
        </Card>
        {(loading === 'examples' || (examples && 'results' in examples)) && (
          <SabangnetExampleResults
            results={examples && 'results' in examples ? examples.results : []}
            loading={loading === 'examples'}
          />
        )}
        <SabangnetCrudTable />
      </div>
    </>
  )
}

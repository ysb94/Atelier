import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { useRenderWatch } from '@/lib/diagnostics/render-watch'
import { SabangnetChannelDescriptionEdit } from './SabangnetChannelDescriptionEdit'
import { SabangnetLiveProduct } from './SabangnetLiveProduct'
import { SabangnetLiveProductEdit } from './SabangnetLiveProductEdit'
import { SabangnetLiveReads } from './SabangnetLiveReads'
import { SabangnetOrderLinks } from './SabangnetOrderLinks'
import { SabangnetOrderMatrix } from './SabangnetOrderMatrix'
import { SabangnetSalesChannels } from './SabangnetSalesChannels'
import { liveOrderMatrixPath, type LiveOrderMatrixResult } from './live-order-matrix-contract'
import { isLiveProductCode, liveProductPath, type LiveProduct, type LiveProductError, type LiveProductResult } from './live-product-contract'
import { editableLiveProductCode } from './live-product-edit-contract'

const lookupTabs = [
  { value: 'reads', label: '사방넷 운영 데이터 조회' },
  { value: 'product', label: '운영 상품 단건 조회' },
  { value: 'order-links', label: '주문 품번·단품 연결' },
] as const
type LookupTab = typeof lookupTabs[number]['value']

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
  unavailable: '로컬 개발 서버에서만 조회할 수 있습니다.',
  busy: '이미 사방넷 운영 상품 조회가 진행 중입니다.',
}

export function SabangnetTestPage() {
  useRenderWatch('SabangnetTestPage')
  const lookupTabsId = useId()
  const [activeTab, setActiveTab] = useState<LookupTab>('reads')
  const [loading, setLoading] = useState<'live' | 'reads' | 'edit' | 'matrix' | 'channel-malls' | 'channel-save' | 'order-links' | null>(null)
  const lookupInProgress = useRef(false)
  const matrixRequest = useRef<AbortController | null>(null)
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

  function moveTabFocus(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.altKey || event.ctrlKey || event.metaKey) return
    let nextIndex: number
    switch (event.key) {
      case 'ArrowRight':
        nextIndex = (index + 1) % lookupTabs.length
        break
      case 'ArrowLeft':
        nextIndex = (index + lookupTabs.length - 1) % lookupTabs.length
        break
      case 'Home':
        nextIndex = 0
        break
      case 'End':
        nextIndex = lookupTabs.length - 1
        break
      default: return
    }
    event.preventDefault()
    const next = lookupTabs[nextIndex].value
    setActiveTab(next)
    document.getElementById(`${lookupTabsId}-tab-${next}`)?.focus()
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

  return (
    <>
      <PageHeader title="사방넷TEST" eyebrow={false} />
      <div className="space-y-4">
        <div role="tablist" aria-label="사방넷TEST 조회" className="flex flex-wrap gap-2">
          {lookupTabs.map(({ value, label }, index) => {
            const selected = activeTab === value
            return (
              <Button key={value} type="button" role="tab" id={`${lookupTabsId}-tab-${value}`}
                aria-controls={`${lookupTabsId}-panel-${value}`} aria-selected={selected}
                tabIndex={selected ? 0 : -1} variant={selected ? 'default' : 'outline'}
                onClick={() => setActiveTab(value)} onKeyDown={event => moveTabFocus(event, index)}>
                {label}
              </Button>
            )
          })}
        </div>
        <div id={`${lookupTabsId}-panel-reads`} role="tabpanel" aria-labelledby={`${lookupTabsId}-tab-reads`} hidden={activeTab !== 'reads'}>
          <SabangnetLiveReads localDev={localDev} busy={loading !== null} loading={loading === 'reads'}
            beginLookup={() => beginLookup('reads')} endLookup={endLookup} />
        </div>
        <div id={`${lookupTabsId}-panel-product`} role="tabpanel" aria-labelledby={`${lookupTabsId}-tab-product`}
          hidden={activeTab !== 'product'} className="space-y-4">
          <Card aria-busy={loading === 'live'}>
            <CardContent className="space-y-3 pt-5 text-sm">
              <form onSubmit={submitLiveLookup} className="flex flex-wrap items-end gap-2">
                <label className="grid gap-1.5">
                  사방넷 상품번호
                  <Input value={liveCode} onChange={event => { setLiveCode(event.target.value); setLiveResult(null); setLiveReadError(null) }}
                    name="productCode" inputMode="numeric" autoComplete="off"
                    disabled={!localDev || loading === 'live' || loading === 'edit' || loading === 'channel-malls' || loading === 'channel-save'} />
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
              {localDev && liveResult && liveCode === String(liveResult.product.productCode) && (
                <SabangnetChannelDescriptionEdit key={JSON.stringify([liveCode, liveResult.product.customProductCode])}
                  product={liveResult.product} busy={loading !== null} loadingMalls={loading === 'channel-malls'}
                  saving={loading === 'channel-save'} beginRequest={kind => beginLookup(kind === 'malls' ? 'channel-malls' : 'channel-save')}
                  endRequest={endLookup} />
              )}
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
        </div>
        <div id={`${lookupTabsId}-panel-order-links`} role="tabpanel" aria-labelledby={`${lookupTabsId}-tab-order-links`}
          hidden={activeTab !== 'order-links'}>
          <SabangnetOrderLinks localDev={localDev} busy={loading !== null} loading={loading === 'order-links'}
            beginLookup={() => beginLookup('order-links')} endLookup={endLookup} />
        </div>
      </div>
    </>
  )
}

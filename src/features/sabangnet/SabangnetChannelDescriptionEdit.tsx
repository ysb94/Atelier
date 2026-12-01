import { useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Select, Textarea } from '@/components/ui/input'
import type { LiveProduct } from './live-product-contract'
import {
  liveChannelDescriptionPath, liveChannelMallsPath, maxLiveChannelDescriptionBytes,
  type LiveChannelDescriptionError, type LiveChannelDescriptionRequest,
  type LiveChannelDescriptionResult, type LiveChannelMallsResult,
} from './live-channel-description-contract'

const errors: Record<LiveChannelDescriptionError, string> = {
  invalid_input: '대상 상품, 쇼핑몰과 HTML 입력을 확인해 주세요.',
  not_configured: '운영 사방넷 설정 파일을 확인해 주세요.',
  authentication: '운영 사방넷 인증에 실패했습니다.',
  permission: '이 서비스 계정에는 요청을 실행할 권한이 없습니다.',
  not_found: '사방넷에서 대상 상품을 찾지 못했습니다.',
  conflict: '조회한 상품과 현재 사방넷의 상품 정보가 다릅니다. 상품을 다시 조회해 주세요.',
  vendor_rejected: '사방넷이 상세설명 요청을 거부했습니다.',
  unverified: '상세설명 반영 여부를 확인하지 못했습니다. 판매채널별 상품관리에서 확인해 주세요.',
  lookup: '사방넷과 통신하지 못했습니다.',
  unavailable: '로컬 개발 서버에서 이 기능을 실행할 수 있습니다.',
  busy: '다른 사방넷 요청이 진행 중입니다.',
}

type Props = {
  product: LiveProduct
  busy: boolean
  loadingMalls: boolean
  saving: boolean
  beginRequest: (kind: 'malls' | 'save') => boolean
  endRequest: () => void
}

export function SabangnetChannelDescriptionEdit({ product, busy, loadingMalls, saving, beginRequest, endRequest }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const id = useId()
  const [mallResult, setMallResult] = useState<LiveChannelMallsResult | null>(null)
  const [shopCode, setShopCode] = useState('')
  const [detailHtml, setDetailHtml] = useState('')
  const [result, setResult] = useState<LiveChannelDescriptionResult | null>(null)
  const customProductCode = typeof product.customProductCode === 'string' ? product.customProductCode : ''
  const productCode = String(product.productCode)
  const productName = typeof product.productName === 'string' ? product.productName : '미반환'
  const malls = mallResult && 'malls' in mallResult ? mallResult.malls : []
  const shop = malls.find(mall => mall.shopCode === shopCode)
  const { body, limitExceeded } = useMemo(() => {
    const request: LiveChannelDescriptionRequest = { productCode, customProductCode, shopCode, detailHtml }
    const body = JSON.stringify(request)
    return { body, limitExceeded: new TextEncoder().encode(body).length > maxLiveChannelDescriptionBytes }
  }, [productCode, customProductCode, shopCode, detailHtml])
  const succeeded = result !== null && 'status' in result
  const canSave = !busy && Boolean(customProductCode.trim() && shop && detailHtml.trim()) && !limitExceeded && !succeeded

  async function loadMalls() {
    if (!customProductCode.trim() || !beginRequest('malls')) return
    setMallResult(null)
    try {
      const response = await fetch(liveChannelMallsPath, { method: 'POST', redirect: 'error', cache: 'no-store' })
      if (!response.headers.get('Content-Type')?.startsWith('application/json')) {
        setMallResult({ error: 'unavailable' })
        return
      }
      const payload = await response.json() as LiveChannelMallsResult
      setMallResult('error' in payload || (response.ok && Array.isArray(payload.malls)) ? payload : { error: 'lookup' })
    } catch {
      setMallResult({ error: 'lookup' })
    } finally {
      endRequest()
    }
  }

  function open() {
    dialog.current?.showModal()
    if (!mallResult) void loadMalls()
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canSave || !beginRequest('save')) return
    setResult(null)
    try {
      const response = await fetch(liveChannelDescriptionPath, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body, redirect: 'error', cache: 'no-store',
      })
      if (!response.headers.get('Content-Type')?.startsWith('application/json')) {
        setResult({ error: 'unverified' })
        return
      }
      const payload = await response.json() as LiveChannelDescriptionResult
      if ('error' in payload) setResult(payload)
      else if (response.ok && (payload.status === 'registered' || payload.status === 'updated')
        && payload.productCode === productCode && payload.customProductCode === customProductCode && payload.shopCode === shopCode) setResult(payload)
      else setResult({ error: 'unverified' })
    } catch {
      setResult({ error: 'unverified' })
    } finally {
      endRequest()
    }
  }

  return <div>
    <Button type="button" variant="outline" disabled={busy} onClick={open}>쇼핑몰별 상세설명등록</Button>
    <dialog ref={dialog} aria-labelledby={`${id}-title`} aria-describedby={`${id}-instructions`}
      onCancel={event => { if (saving) event.preventDefault() }}
      className="m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-3xl overflow-auto rounded-xl border border-border bg-card p-5 text-card-foreground shadow-lg backdrop:bg-foreground/40">
      <form onSubmit={event => void save(event)} className="space-y-4 text-sm" aria-busy={saving}>
        <h3 id={`${id}-title`} className="text-base font-semibold">쇼핑몰별 상세설명등록</h3>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 break-words">
          <dt className="text-muted-foreground">사방넷 품번</dt><dd>{productCode}</dd>
          <dt className="text-muted-foreground">상품명</dt><dd>{productName}</dd>
          <dt className="text-muted-foreground">자체상품코드</dt><dd>{customProductCode.trim() ? customProductCode : '미반환'}</dd>
        </dl>
        <p id={`${id}-instructions`} className="text-muted-foreground">
          기존 쇼핑몰 HTML은 API로 조회할 수 없습니다. 전송하면 사방넷에서 선택한 쇼핑몰의 상품 상세설명에 입력한 HTML을 등록하거나 기존 내용을 덮어씁니다.
        </p>
        {!customProductCode.trim() && <p role="alert" className="text-danger">자체상품코드를 확인해야 전송할 수 있습니다.</p>}
        <div className="grid gap-1.5">
          <label htmlFor={`${id}-shop`}>쇼핑몰</label>
          <Select id={`${id}-shop`} value={shopCode} disabled={busy || malls.length === 0}
            onChange={event => { setShopCode(event.target.value); setResult(null) }}>
            <option value="">쇼핑몰 선택</option>
            {malls.map(mall => <option key={mall.shopCode} value={mall.shopCode}>{mall.shopName} ({mall.shopCode})</option>)}
          </Select>
          {loadingMalls && <p role="status" className="text-muted-foreground">사방넷에서 쇼핑몰 목록을 불러오는 중입니다.</p>}
          {mallResult && 'error' in mallResult && (
            <div className="flex flex-wrap items-center gap-2">
              <p role="alert" className="text-danger">{errors[mallResult.error] ?? errors.lookup} {mallResult.reason}</p>
              <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void loadMalls()}>쇼핑몰 다시 조회</Button>
            </div>
          )}
          {mallResult && 'malls' in mallResult && mallResult.partial && <p role="status" className="text-warning">조회에 성공한 쇼핑몰만 표시합니다.</p>}
          {mallResult && 'malls' in mallResult && malls.length === 0 && <p role="status" className="text-muted-foreground">확인된 쇼핑몰이 없습니다.</p>}
        </div>
        <div className="grid gap-1.5">
          <label htmlFor={`${id}-html`}>쇼핑몰 상세 HTML 원문</label>
          <Textarea id={`${id}-html`} rows={12} className="font-mono" spellCheck={false} disabled={saving}
            value={detailHtml} onChange={event => { setDetailHtml(event.target.value); setResult(null) }}
            aria-invalid={limitExceeded || undefined} aria-describedby={limitExceeded ? `${id}-limit` : undefined} />
          {limitExceeded && <p id={`${id}-limit`} role="alert" className="text-danger">전송 요청은 {maxLiveChannelDescriptionBytes / 1024} KiB까지 가능합니다.</p>}
        </div>
        {result && ('error' in result
          ? <p role="alert" className="text-danger">{errors[result.error] ?? errors.lookup} {result.reason}</p>
          : <p role="status" className="text-success">
            사방넷 API에서 {result.status === 'registered' ? '등록' : '수정'}을 처리했습니다. 판매채널별 상품관리에서 확인할 수 있습니다.
          </p>)}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" disabled={saving} onClick={() => dialog.current?.close()}>닫기</Button>
          <Button type="submit" disabled={!canSave}>{saving ? '전송 중…' : '입력한 HTML 전송'}</Button>
        </div>
      </form>
    </dialog>
  </div>
}

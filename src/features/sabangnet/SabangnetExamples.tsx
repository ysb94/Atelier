import { useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { StatusPill } from '@/components/ui/status-pill'
import { sandboxExampleAreas, sandboxExamples, type JsonValue, type SandboxExampleResult } from './sandbox-product-contract'

const operations = [
  ['상품', '지원', '지원', '지원', '-'],
  ['SKU 상품', '지원', '지원', '지원', '-'],
  ['상품정보제공고시', '-', '지원', '-', '-'],
  ['쇼핑몰', '-', '지원', '-', '-'],
  ['마이카테고리', '지원', '지원', '지원', '-'],
  ['표준카테고리', '-', '지원', '-', '-'],
  ['주문', '-', '지원', '상태 변경', '-'],
  ['문의사항', '-', '지원', '답변 저장', '-'],
  ['클레임', '-', '지원', '-', '-'],
  ['운송장', '지원', '-', '지원', '-'],
  ['추가상품', '지원', '-', '지원', '-'],
  ['판매채널별 상품', '지원', '-', '지원', '-'],
]

function jsonObject(data: JsonValue | undefined) {
  return data !== null && typeof data === 'object' && !Array.isArray(data) ? data : undefined
}

function ExampleSummary({ result }: { result: SandboxExampleResult }) {
  const envelope = jsonObject(result.data)
  const data = envelope && 'response' in envelope ? envelope.response : envelope && 'data' in envelope ? envelope.data : result.data
  const details = jsonObject(data)
  const product = result.id === 'product' ? details : undefined
  if (product && (typeof product.productCode === 'string' || typeof product.productCode === 'number')
    && typeof product.productName === 'string') {
    const description = Object.hasOwn(product, 'productDetailDescription')
      ? (typeof product.productDetailDescription === 'string' && product.productDetailDescription.trim() ? '있음' : '없음')
      : '미확인'
    const imageCount = Array.isArray(product.imageInfo) ? `${product.imageInfo.length.toLocaleString()}개`
      : product.imageInfo === null ? '0개' : '미확인'
    return <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
      <dt className="text-muted-foreground">상품번호</dt><dd>{product.productCode}</dd>
      <dt className="text-muted-foreground">상품명</dt><dd className="break-words">{product.productName}</dd>
      <dt className="text-muted-foreground">자체상품코드</dt>
      <dd className="break-words">{typeof product.customProductCode === 'string' ? product.customProductCode || '없음' : '미확인'}</dd>
      <dt className="text-muted-foreground">공통 상세설명</dt><dd>{description}</dd>
      <dt className="text-muted-foreground">이미지</dt><dd>{imageCount}</dd>
    </dl>
  }
  if (result.id.startsWith('mall-') && Array.isArray(details?.malls)) {
    const shops = details.malls.flatMap(item => {
      const shop = jsonObject(item)
      const name = shop?.shopName ?? shop?.mallName
      const code = shop?.shopCode ?? shop?.mallCode
      const displayName = typeof name === 'string' ? name.trim() : ''
      const displayCode = typeof code === 'string' || typeof code === 'number' ? String(code) : ''
      return displayName || displayCode ? [{ displayName, displayCode }] : []
    })
    return <div className="space-y-1 text-sm">
      <p className="text-muted-foreground">{details.malls.length.toLocaleString()}건</p>
      {shops.length > 0 && <ul className="list-disc space-y-1 break-words pl-5">
        {shops.map(({ displayName, displayCode }, index) =>
          <li key={index}>{[displayName, displayCode].filter(Boolean).join(' · ')}</li>)}
      </ul>}
    </div>
  }
  const list = [data, details?.results, details?.malls, details?.items, details?.details, details?.data_list].find(Array.isArray)
  if (Array.isArray(list)) return <p className="text-sm text-muted-foreground">{list.length.toLocaleString()}건</p>
  return null
}

function JsonDetails({ data }: { data: JsonValue }) {
  const [open, setOpen] = useState(false)
  return (
    <details onToggle={event => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer text-sm font-medium">전체 응답 JSON</summary>
      {open && <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-muted/25 p-3 text-xs">{JSON.stringify(data, null, 2)}</pre>}
    </details>
  )
}

function exampleStatus(result: SandboxExampleResult | undefined) {
  if (!result) return '대기 중'
  if (result.status === 429) return '호출 한도 초과'
  if (result.status === 403) return '조회 권한 없음'
  if (result.status === 401) return '인증 오류'
  if (result.error === 'response_format') return '응답 형식 오류'
  return result.error ? '조회 실패' : '정상'
}

export function SabangnetExampleResults({ results, loading }: { results: SandboxExampleResult[]; loading: boolean }) {
  const resultsById = new Map(results.map(result => [result.id, result]))
  return (
    <Card aria-busy={loading}>
      <CardHeader><CardTitle>조회 결과</CardTitle></CardHeader>
      <CardContent className="space-y-5">
        {Object.entries(sandboxExampleAreas).map(([area, { label, prefix }]) => <section key={area} className="space-y-2" aria-label={label}>
          <h3 className="font-semibold">{label}</h3>
          <div className="divide-y divide-border rounded-md border border-border px-3">
            {sandboxExamples.filter(example => example.area === area).map(example => {
              const result = loading ? undefined : resultsById.get(example.id)
              return <section key={example.id} className="space-y-2 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-sm font-semibold">{example.label}</h4>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <StatusPill tone={!result ? 'muted' : result.error ? 'danger' : 'success'}>{exampleStatus(result)}</StatusPill>
                    {result?.status != null && <span>HTTP {result.status}</span>}
                    {result?.responseCode != null && <span>응답 코드 {result.responseCode}</span>}
                  </div>
                </div>
                <p className="break-all font-mono text-xs text-muted-foreground">{example.method} {prefix}{example.path}</p>
                {result?.reason && <p className="break-words text-sm text-danger">{result.reason}</p>}
                {result && !result.error && <ExampleSummary result={result} />}
                {result?.data !== undefined && <JsonDetails data={result.data} />}
              </section>
            })}
          </div>
        </section>)}
      </CardContent>
    </Card>
  )
}

export function SabangnetCrudTable() {
  return (
    <Card>
      <CardHeader><CardTitle>사방넷 주문관리 v3 지원 범위</CardTitle></CardHeader>
      <CardContent>
        <p className="mb-3 text-sm text-muted-foreground">
          공식 API 문서 기준입니다. ‘-’는 지원이 확인되지 않은 항목입니다.
          등록·수정·삭제는 지원 범위만 표시합니다.
        </p>
        <div className="overflow-x-auto rounded-md border border-border">
          <table aria-label="사방넷 주문관리 v3 CRUD 지원 범위" className="w-full min-w-[34rem] text-sm">
            <thead className="bg-primary text-primary-foreground">
              <tr>
                {['업무 항목', '등록(C)', '조회(R)', '수정(U)', '삭제(D)'].map(label => (
                  <th key={label} scope="col" className="px-3 py-2 text-left">{label}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {operations.map(([label, ...cells]) => (
                <tr key={label}>
                  <th scope="row" className="px-3 py-2 text-left font-medium">{label}</th>
                  {cells.map((cell, index) => <td key={index} className="px-3 py-2">{cell}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  )
}

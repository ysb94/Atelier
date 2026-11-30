import { useState } from 'react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { SabangnetCrudTable, SabangnetExampleResults } from './SabangnetExamples'
import {
  exampleProductCode,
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

export function SabangnetTestPage() {
  const [loading, setLoading] = useState<'product' | 'examples' | null>(null)
  const [result, setResult] = useState<SandboxProductResult | null>(null)
  const [examples, setExamples] = useState<SandboxExamplesResult | null>(null)
  const localDev = import.meta.env.DEV && ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)

  async function lookup(kind: 'product' | 'examples') {
    if (!localDev || loading) return
    setLoading(kind)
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
      setLoading(null)
    }
  }

  return (
    <>
      <PageHeader title="사방넷TEST" eyebrow={false} />
      <div className="space-y-4">
        <Card>
          <CardContent className="space-y-4 p-5 text-sm" aria-busy={Boolean(loading)}>
            <p className="text-muted-foreground">사방넷 샌드박스 예제입니다. 전체 조회는 공개 조회 10종을 12개 요청으로 실행합니다. 상품 단건 요청 번호는 {exampleProductCode}입니다.</p>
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

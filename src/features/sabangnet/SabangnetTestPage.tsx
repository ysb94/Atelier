import { useState } from 'react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import {
  exampleProductCode,
  sandboxProductPath,
  type SandboxProductError,
  type SandboxProductResult,
} from './sandbox-product-contract'

const errorMessages: Record<SandboxProductError, string> = {
  not_configured: '샌드박스 설정 세 항목을 확인해 주세요. Windows에서는 %LOCALAPPDATA%/Atelier/sabangnet-sandbox.env를 먼저 읽습니다. 이 파일이 없으면 프로젝트의 .env.sabangnet-sandbox.local을 읽습니다.',
  authentication: '사방넷 샌드박스 인증에 실패했습니다. 샌드박스 키와 개발자센터에 등록한 공인 IP를 확인해 주세요.',
  lookup: '사방넷 샌드박스 상품을 조회하지 못했습니다.',
  response_format: '사방넷 상품 응답에서 상품번호와 상품명을 확인할 수 없습니다.',
  unavailable: '로컬 개발 서버에서만 조회할 수 있습니다.',
  busy: '이미 샌드박스 상품을 조회하고 있습니다.',
}

export function SabangnetTestPage() {
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState<SandboxProductResult | null>(null)
  const localDev = import.meta.env.DEV && ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)

  async function lookup() {
    if (!localDev || loading) return
    setLoading(true)
    setResult(null)
    try {
      const response = await fetch(sandboxProductPath, { method: 'POST', redirect: 'error' })
      setResult(response.headers.get('Content-Type')?.startsWith('application/json')
        ? await response.json() as SandboxProductResult
        : { error: 'unavailable' })
    } catch {
      setResult({ error: 'lookup' })
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
      <PageHeader title="사방넷TEST" eyebrow={false} />
      <Card>
        <CardContent className="space-y-4 p-5 text-sm" aria-busy={loading}>
          <p className="text-muted-foreground">사방넷 테스트 환경에서 예제 상품번호 {exampleProductCode}로 조회합니다.</p>
          <Button type="button" disabled={!localDev || loading} onClick={() => void lookup()}>
            {loading ? '조회 중…' : '예제 상품 조회'}
          </Button>
          {!localDev && <p className="text-muted-foreground">{errorMessages.unavailable}</p>}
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
    </>
  )
}

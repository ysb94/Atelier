import { useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { useRenderWatch } from '@/lib/diagnostics/render-watch'
import type { LiveOrderMatrixResult, LiveOrderMatrixRow } from './live-order-matrix-contract'

type MatrixError = Extract<LiveOrderMatrixResult, { error: string }>['error']
type MatrixResult = Extract<LiveOrderMatrixResult, { rows: LiveOrderMatrixRow[] }>

const pageSize = 50
const order = new Intl.Collator('ko', { numeric: true })
const errors: Record<MatrixError, string> = {
  not_configured: '운영 사방넷 설정 파일을 확인해 주세요.',
  authentication: '운영 사방넷 인증에 실패했습니다. 운영 키와 등록한 공인 IP를 확인해 주세요.',
  permission: '이 서비스 계정에는 운영 주문 조회 권한이 없습니다.',
  lookup: '사방넷 주문 상품코드를 불러오지 못했습니다.',
  unavailable: '로컬 개발 서버에서 전체 조회를 실행할 수 있습니다.',
  busy: '다른 사방넷 요청이 진행 중입니다. 끝난 뒤 다시 눌러 주세요.',
}

function matrixRows(rows: LiveOrderMatrixRow[]) {
  const shops = new Map<string, string>()
  const products = new Map<string, Map<string, Set<string>>>()
  for (const row of rows) {
    const productCode = row.productCode.trim()
    const shopName = row.shopName.trim()
    const mallProductCode = row.mallProductCode.trim()
    if (!productCode || !shopName || !mallProductCode) continue
    const shop = shopName.normalize('NFC').toLowerCase()
    if (!shops.has(shop)) shops.set(shop, shopName)
    const product = products.get(productCode) ?? new Map<string, Set<string>>()
    const codes = product.get(shop) ?? new Set<string>()
    codes.add(mallProductCode)
    product.set(shop, codes)
    products.set(productCode, product)
  }
  return {
    shops: [...shops.entries()].sort(([, first], [, second]) => order.compare(first, second)),
    products: [...products.entries()].sort(([first], [second]) => order.compare(first, second)),
  }
}

function displayDate(value: string) {
  return /^\d{8}$/.test(value) ? `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}` : value
}

function MatrixTable({ result }: { result: MatrixResult }) {
  const { shops, products } = useMemo(() => matrixRows(result.rows), [result.rows])
  const [page, setPage] = useState(1)
  const scrollArea = useRef<HTMLDivElement | null>(null)
  const pageCount = Math.ceil(products.length / pageSize)
  const offset = (page - 1) * pageSize

  function goToPage(next: number) {
    setPage(next)
    if (scrollArea.current) scrollArea.current.scrollTop = 0
  }

  return <>
    <p className="text-muted-foreground">
      주문 조회 기간 {displayDate(result.startDate)} ~ {displayDate(result.endDate)} · 품번 {products.length.toLocaleString()}개 · 쇼핑몰 {shops.length.toLocaleString()}개
    </p>
    {result.status === 'partial' && <p role="status" className="text-warning">
      {products.length ? '부분 조회 · 확인된 상품코드를 표시합니다.' : '부분 조회 · 현재 확인된 상품코드가 없습니다.'}
    </p>}
    {result.status === 'complete' && products.length === 0 && (
      <p role="status" className="text-muted-foreground">해당 기간에 확인된 쇼핑몰 상품코드가 없습니다.</p>
    )}
    {pageCount > 0 && <>
      {pageCount > 1 && (
        <nav aria-label="전체 조회 결과 페이지" className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" disabled={page === 1} onClick={() => goToPage(page - 1)}>이전 페이지</Button>
          <span role="status" className="text-muted-foreground">{page} / {pageCount} 페이지</span>
          <Button type="button" variant="outline" size="sm" disabled={page === pageCount} onClick={() => goToPage(page + 1)}>다음 페이지</Button>
        </nav>
      )}
      <div ref={scrollArea} role="region" aria-label="전체 조회 표 스크롤" tabIndex={0}
        className="max-h-[35rem] overflow-auto rounded-md border border-border outline-primary focus-visible:outline-2">
        <table aria-label="사방넷 품번 및 쇼핑몰별 상품코드" className="min-w-full border-separate border-spacing-0 text-left text-sm">
          <thead className="sticky top-0 z-20 bg-primary text-primary-foreground">
            <tr>
              <th scope="col" className="sticky left-0 z-10 whitespace-nowrap border-r border-primary-foreground/30 bg-primary px-3 py-2">사방넷 품번</th>
              {shops.map(([key, shopName]) => <th key={key} scope="col" className="min-w-40 max-w-64 break-words border-r border-primary-foreground/30 px-3 py-2">{shopName}</th>)}
            </tr>
          </thead>
          <tbody>
            {products.slice(offset, offset + pageSize).map(([productCode, product]) => (
              <tr key={productCode}>
                <th scope="row" className="sticky left-0 z-10 whitespace-nowrap border-b border-r border-border bg-card px-3 py-2 font-medium tabular-nums">{productCode}</th>
                {shops.map(([key]) => {
                  const codes = product.get(key)
                  return <td key={key} className="border-b border-r border-border px-3 py-2">
                    {codes ? <ul className="flex flex-wrap gap-x-3 gap-y-1">
                      {[...codes].map(code => <li key={code} className="break-all tabular-nums">{code}</li>)}
                    </ul> : <span className="text-muted-foreground">—</span>}
                  </td>
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>}
  </>
}

export function SabangnetOrderMatrix({ result }: { result: LiveOrderMatrixResult }) {
  useRenderWatch('SabangnetOrderMatrix')
  return <Card>
    <CardHeader><CardTitle>쇼핑몰 상품코드 전체 조회 결과</CardTitle></CardHeader>
    <CardContent className="space-y-3 text-sm">
      {'error' in result ? <p role="alert" className="text-danger">{errors[result.error] ?? errors.lookup}</p>
        : <MatrixTable result={result} />}
    </CardContent>
  </Card>
}

import { useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { LiveProduct } from './live-product-contract'
import type { JsonValue } from './sandbox-product-contract'

type Field = readonly [label: string, key: string, format?: typeof valueText]

const productGroups: readonly [string, readonly Field[]][] = [
  ['상품 기본 정보', [
    ['상품번호', 'productCode'], ['상품명', 'productName'], ['출력 상품명', 'prtProductName'],
    ['자체상품코드', 'customProductCode'], ['브랜드', 'brandName'],
    ['추가상품 그룹 ID', 'addProductGroupId'],
    ['모델명', 'modelName'], ['모델번호', 'modelNo'], ['제조사', 'manufacturerName'],
    ['원산지', 'originName'], ['원산지 지역', 'originAreaName'],
  ]],
  ['가격·배송', [
    ['소비자가', 'consumerPrice'], ['판매가', 'sellingPrice'], ['원가', 'costPrice'],
    ['관리원가', 'managementCostPrice'],
    ['배송비 구분', 'deliveryCostCode'], ['배송비', 'deliveryCost'],
    ['세금 구분', 'taxCode'],
  ]],
  ['분류·고시·인증', [
    ['대분류', 'myCategoryCodeL'], ['중분류', 'myCategoryCodeM'], ['소분류', 'myCategoryCodeS'],
    ['표준카테고리', 'standardCategoryCode'],
    ['관리자 메모', 'adminMemo'],
  ]],
]
const detailFields: readonly Field[] = [
  ['기본 상세 HTML', 'productDetailDescription'],
  ['추가 상세 HTML 1', 'additionalDetailDescription1'],
  ['추가 상세 HTML 2', 'additionalDetailDescription2'],
  ['추가 상세 HTML 3', 'additionalDetailDescription3'],
]
const optionFields: readonly Field[] = [
  ['옵션명', 'optionName'], ['옵션값', 'optionDetailName'], ['옵션 별칭', 'abbreviationName', optionAliasText],
  ['추가금액', 'additionalAmount'],
  ['SKU 코드', 'skuCode'], ['재고', 'stockQuantity'], ['안전재고', 'safetyStockQuantity'],
  ['바코드', 'barcode'], ['공급 상태', 'optionSupplyStatusCode'],
]
const imageFields: readonly Field[] = [
  ['이미지 번호', 'imageSrno'], ['이미지 경로', 'imagePath'],
]
const noticeFields: readonly Field[] = [
  ['분류코드', 'attributeClassificationCode'], ['항목번호', 'attributeSrno'], ['문구', 'attributeText'],
]
const certificationFields: readonly Field[] = [
  ['인증번호', 'certificationNo'], ['인증기관', 'organizationName'],
  ['유효기간 시작', 'validityStartDate'], ['유효기간 종료', 'validityEndDate'],
  ['발급일', 'issueDate'], ['인증일', 'certificationDate'], ['인증분야', 'certificationField'],
]

function valueText(value: JsonValue | undefined) {
  if (value === undefined) return '미반환'
  if (value === '') return '빈 문자열'
  if (typeof value === 'string') return value
  return JSON.stringify(value, null, 2)
}

function optionAliasText(value: JsonValue | undefined) {
  return value === null || (typeof value === 'string' && !value.trim()) ? '값 없음' : valueText(value)
}

function productObject(value: JsonValue | undefined) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : undefined
}

function ProductRows({ title, rows, fields }: { title: string; rows: JsonValue | undefined; fields: readonly Field[] }) {
  return (
    <section className="space-y-2">
      <h3 className="font-semibold">{title}{Array.isArray(rows) && rows.length > 0 && (
        <span className="ml-2 font-normal text-muted-foreground">{rows.length.toLocaleString()}건</span>
      )}</h3>
      {Array.isArray(rows) && rows.length ? (
        <div className="max-h-96 overflow-auto rounded-md border border-border">
          <table aria-label={title} className="w-full text-left text-sm">
            <thead className="sticky top-0 bg-primary text-primary-foreground">
              <tr>{fields.map(([label]) => <th key={label} className="whitespace-nowrap px-3 py-2" scope="col">{label}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((row, index) => (
                <tr key={index}>
                  {fields.map(([label, key, format = valueText]) => (
                    <td key={label} className="break-all px-3 py-2">{format(productObject(row)?.[key])}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="text-sm text-muted-foreground">{Array.isArray(rows) ? '0건' : valueText(rows)}</p>}
    </section>
  )
}

export function SabangnetLiveProduct({ product }: { product: LiveProduct }) {
  const [jsonOpen, setJsonOpen] = useState(false)
  const optionInfo = productObject(product.optionInfo)
  const options = optionInfo && Object.hasOwn(optionInfo, 'options') ? optionInfo.options
    : Array.isArray(product.optionInfo) || product.optionInfo === null ? product.optionInfo : product.options
  return (
    <Card>
      <CardHeader><CardTitle>운영 상품 조회 결과</CardTitle></CardHeader>
      <CardContent className="space-y-5 text-sm">
        {productGroups.map(([title, fields]) => (
          <section key={title} className="space-y-2">
            <h3 className="font-semibold">{title}</h3>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
              {fields.map(([label, key]) => (
                <div key={label} className="contents">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="whitespace-pre-wrap break-all">{valueText(product[key])}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
        <ProductRows title="옵션" rows={options} fields={optionFields} />
        <ProductRows title="이미지" rows={product.imageInfo} fields={imageFields} />
        <ProductRows title="상품정보제공고시" rows={product.attributeInfo} fields={noticeFields} />
        <ProductRows title="상품 인증" rows={product.productCertifications} fields={certificationFields} />
        <section className="space-y-2">
          <h3 className="font-semibold">상세 설명</h3>
          {detailFields.map(([label, key]) => (
            <details key={label} className="rounded-md border border-border p-3">
              <summary className="cursor-pointer font-medium">{label}</summary>
              <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-all bg-muted/25 p-2 text-xs">{valueText(product[key])}</pre>
            </details>
          ))}
        </section>
        <details onToggle={event => setJsonOpen(event.currentTarget.open)}>
          <summary className="cursor-pointer font-medium">전체 상품 응답 JSON</summary>
          {jsonOpen && <pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-muted/25 p-3 text-xs">{JSON.stringify(product, null, 2)}</pre>}
        </details>
      </CardContent>
    </Card>
  )
}

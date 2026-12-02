import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { ImageOff, Minus, Plus, Search } from 'lucide-react'
import { WorkspaceTabOverlay } from '@/components/layout/workspace-tab-overlay'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input, Select } from '@/components/ui/input'
import type { ChinaPurchaseData } from './china-purchase-model'

const exampleBoxQuantities = [['150', '130'], ['100', ''], ['50', '48']] as const
const exampleFactoryNames = ['광저우 가방', '광저우 지갑', '이우', '선배', '로우']

export function ChinaPurchaseOutboundView({ data, preview, loading, notice, children }: {
  data: ChinaPurchaseData
  preview: boolean
  loading: boolean
  notice?: ReactNode
  children: ReactNode
}) {
  const [adding, setAdding] = useState(false)
  const [factoryDialogOpen, setFactoryDialogOpen] = useState(false)
  const panelId = useId()
  const brands = new Map(data.brands.map(brand => [brand.id, brand]))

  return <>
    <div role="group" aria-label="출고작업 보기" className="mb-3 flex flex-wrap items-center gap-2">
      <div className="flex items-center gap-2">
        <Button type="button" variant={adding ? 'outline' : 'default'} size="sm" aria-controls={panelId} aria-pressed={!adding}
          onClick={() => setAdding(false)}>ALL PRODUCT</Button>
        <span aria-hidden="true" className="h-4 w-px bg-primary" />
      </div>
      <div className="flex items-center gap-2">
        <Button type="button" size="sm" aria-controls={panelId} aria-pressed={adding} onClick={() => setAdding(true)}>
          <Plus aria-hidden="true" />출고장 추가
        </Button>
        <span aria-hidden="true" className="h-4 w-px bg-primary" />
      </div>
    </div>
    {notice}
    <div id={panelId}>
      {adding ? children : <section aria-label="전체 출고 품목 시안" className="min-w-0 space-y-3">
        <div className="grid gap-3 sm:grid-cols-3 sm:items-center">
          {preview && <div className="space-y-1.5 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span>진행률 <strong className="tabular-nums text-primary">21.7%</strong></span>
              <div role="progressbar" aria-label="예시 출고 진행률" aria-valuemin={0} aria-valuemax={100} aria-valuenow={21.7}
                className="h-2.5 w-28 overflow-hidden rounded-full bg-muted sm:w-36">
                <div className="h-full rounded-full bg-primary" style={{ width: '21.7%' }} />
              </div>
            </div>
            <div>총 상품수 <strong className="tabular-nums">2,500개</strong></div>
          </div>}
          <div className="relative w-full sm:col-start-2 sm:max-w-60 sm:justify-self-center">
            <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-2.5 size-4 text-muted-foreground" />
            <Input type="search" aria-label="품번 또는 상품명 검색 시안" placeholder="품번 또는 상품명 검색" className="pl-9" />
          </div>
        </div>
        <Card className="overflow-hidden rounded-xl p-0">
          <div className="overflow-x-auto" role="region" aria-label="출고 품목 표 가로 스크롤" tabIndex={0}>
          <table className="w-full min-w-[800px] text-sm">
            <caption className="sr-only">전체 출고 품목</caption>
            <thead className="bg-muted-foreground text-background">
              <tr>
                <th colSpan={5} className="border-b border-background/30 px-3 py-2 text-center">ALL</th>
                <th className="border-b border-background/30 px-3 py-2 text-center">
                  <Button type="button" variant="outline" size="icon" title="공장 목록에 추가" aria-label="공장 목록에 추가"
                    aria-haspopup="dialog" disabled={!preview} onClick={() => setFactoryDialogOpen(true)}><Plus aria-hidden="true" /></Button>
                </th>
              </tr>
              <tr>
                {['Brand', 'Photo / 품번', 'Product Name', '중국어 이름', 'Box 당 수량', '생산공장 등록'].map(label => (
                  <th key={label} scope="col" className="whitespace-nowrap px-3 py-2 text-left font-semibold">{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.products.map((product, index) => {
                const brand = brands.get(product.brandId)
                return <tr key={product.id} className="border-t border-border">
                  <td className="px-3 py-2"><span className="china-po"><span className="china-po-mark"
                    data-tone={brand?.tone ?? 'neutral'} title={brand?.name}>{brand?.code ?? '—'}</span></span></td>
                  <th scope="row" className="px-3 py-2 text-left">
                    <div className="flex items-center gap-2">
                      <span className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-md bg-muted text-muted-foreground">
                        {product.imageUrl ? <img src={product.imageUrl} alt="" loading="lazy" className="size-full object-cover" /> : <ImageOff aria-hidden="true" className="size-4" />}
                      </span>
                      <span className="font-semibold text-primary">{product.sku}</span>
                    </div>
                  </th>
                  <td className="min-w-44 px-3 py-2">{product.name}</td>
                  <td className="min-w-36 px-3 py-2"><Input aria-label={`${product.sku} 중국어 이름`} placeholder="중국어 이름" /></td>
                  <td className="w-36 px-3 py-2"><div className="grid w-28 grid-cols-2 gap-2">
                    {[0, 1].map(box => <Input key={box} inputMode="numeric" className="px-2 text-right tabular-nums"
                      aria-label={`${product.sku} Box 당 수량 ${box + 1}`} defaultValue={exampleBoxQuantities[index]?.[box] ?? ''} />)}
                  </div></td>
                  <td className="px-3 py-2"><ProductFactoryFields sku={product.sku} preview={preview} /></td>
                </tr>
              })}
              {data.products.length === 0 && <tr><td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">
                {loading ? '품목을 불러오는 중입니다.' : '표시할 품목이 없습니다.'}
              </td></tr>}
            </tbody>
          </table>
          </div>
        </Card>
      </section>}
    </div>
    {factoryDialogOpen && <WorkspaceTabOverlay>
      <FactoryListAddPreviewDialog onClose={() => setFactoryDialogOpen(false)} />
    </WorkspaceTabOverlay>}
  </>
}

function ProductFactoryFields({ sku, preview }: { sku: string; preview: boolean }) {
  const [fieldIds, setFieldIds] = useState([0])
  const nextFieldId = useRef(1)
  const firstFactory = useRef<HTMLSelectElement>(null)

  function addField() {
    const id = nextFieldId.current++
    setFieldIds(current => [...current, id])
  }

  function removeField(id: number) {
    setFieldIds(current => current.filter(fieldId => fieldId !== id))
    firstFactory.current?.focus()
  }

  return (
    <div className="min-w-48 space-y-2">
      {fieldIds.map((id, index) => (
        <div key={id} className="flex items-center gap-2">
          <Select ref={id === 0 ? firstFactory : undefined} className="min-w-0 flex-1"
            aria-label={`${sku} 생산공장 ${index + 1}`} defaultValue="" required disabled={!preview}>
            <option value="" disabled>공장 선택</option>
            {exampleFactoryNames.map(name => <option key={name} value={name}>{name}</option>)}
          </Select>
          <span aria-hidden="true" className="shrink-0 text-xs text-danger">필수</span>
          {id === 0
            ? <Button type="button" variant="outline" size="icon" className="shrink-0"
                aria-label={`${sku} 공장 선택칸 추가`} title="이 상품에 공장 선택칸 추가" disabled={!preview} onClick={addField}>
                <Plus aria-hidden="true" />
              </Button>
            : <Button type="button" variant="outline" size="icon" className="shrink-0"
                aria-label={`${sku} 공장 선택칸 ${index + 1} 제거`} title="공장 선택칸 제거" onClick={() => removeField(id)}>
                <Minus aria-hidden="true" />
              </Button>}
        </div>
      ))}
    </div>
  )
}

function FactoryListAddPreviewDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const descriptionId = useId()
  const factoryNameId = useId()

  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])

  function close() {
    dialog.current?.close()
    onClose()
  }

  return (
    <dialog ref={dialog} aria-labelledby={titleId} aria-describedby={descriptionId}
      onCancel={event => { event.preventDefault(); close() }}
      className="fixed inset-0 m-auto h-fit max-h-[90dvh] w-[calc(100%_-_2rem)] max-w-sm overflow-y-auto rounded-xl border border-border bg-card p-0 text-card-foreground shadow-xl backdrop:bg-black/40">
      <header className="border-b border-border px-4 py-3">
        <h2 id={titleId} className="text-base font-semibold">공장 목록에 추가</h2>
      </header>
      <div className="space-y-4 p-4">
        <div className="space-y-1.5">
          <label htmlFor={factoryNameId} className="text-sm font-medium">공장명</label>
          <Input id={factoryNameId} />
        </div>
        <p id={descriptionId} className="text-sm text-muted-foreground">입력 시안입니다. 공장 목록에는 저장되지 않습니다.</p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={close}>취소</Button>
          <Button type="button" disabled>추가</Button>
        </div>
      </div>
    </dialog>
  )
}

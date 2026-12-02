import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { chinaOutboundWriteErrorCode, type ChinaOutboundEditor } from '@/lib/supabase/china-outbound-purchases'
import { normalizeFactoryName, type OutboundFactory } from './china-outbound-local-factories'

export function ChinaPurchaseFactoryDirectoryDialog({ factories, selectedFactoryIds, editor, onSave, onClose }: {
  factories: readonly OutboundFactory[]
  selectedFactoryIds: ReadonlySet<string>
  editor?: ChinaOutboundEditor
  onSave?: (next: readonly OutboundFactory[]) => void
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const titleId = useId()
  const nameId = useId()
  const errorId = useId()
  const [editingId, setEditingId] = useState<string>()
  const [editingRevision, setEditingRevision] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const newFactory = useRef<{ name: string; id: string } | null>(null)
  const editing = factories.find(factory => factory.id === editingId)
  const serverFactories = new Map(editor?.factories.map(factory => [factory.id, factory]))
  const editable = Boolean(editor || onSave)

  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])

  function close() {
    if (pending.current) return
    dialog.current?.close()
    onClose()
  }

  function reset() {
    setEditingId(undefined)
    setEditingRevision(null)
    setName('')
    setError('')
    newFactory.current = null
  }

  async function persist(action: () => Promise<void> | void) {
    if (pending.current) return false
    pending.current = true
    setBusy(true)
    setError('')
    try {
      await action()
      return true
    } catch (error) {
      const code = chinaOutboundWriteErrorCode(error)
      setError(code === 'PT409' ? '다른 곳에서 공장 정보가 변경됐습니다. 최신 목록에서 다시 수정해 주세요.'
        : code === '23503' ? '상품에서 선택 중인 공장입니다. 공장 선택을 해제하고 상품 설정을 저장한 뒤 삭제해 주세요.'
        : code === '23505' ? '이미 같은 이름의 공장이 있습니다.'
        : code === '42501' || code === 'PGRST301' ? '공장 목록을 수정할 권한이 없습니다.'
        : code === '22023' ? '공장명을 확인해 주세요.'
        : editor ? '공장 목록 변경 결과를 확인하지 못했습니다.' : '브라우저에 공장 목록을 저장하지 못했습니다.')
      return false
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending.current || !editable) return
    const normalized = normalizeFactoryName(name)
    if (!normalized) return setError('공장명을 입력해 주세요.')
    if (factories.some(factory =>
      factory.id !== editingId && normalizeFactoryName(factory.name).toLocaleLowerCase() === normalized.toLocaleLowerCase())) {
      return setError('이미 같은 이름의 공장이 있습니다.')
    }
    if (editingId && !editing) return setError('이 공장이 목록에서 사라졌습니다. 최신 목록을 확인해 주세요.')
    const id = editing?.id ?? (newFactory.current?.name === normalized ? newFactory.current.id : crypto.randomUUID())
    if (!editing) newFactory.current = { name: normalized, id }
    if (await persist(() => editor
      ? editor.saveFactory({ id, name: normalized, expectedRevision: editingRevision })
      : onSave?.(editing ? factories.map(factory => factory.id === id ? { ...factory, name: normalized } : factory)
        : [...factories, { id, name: normalized }]))) reset()
  }

  async function remove(factory: OutboundFactory) {
    const saved = serverFactories.get(factory.id)
    if (!editable || selectedFactoryIds.has(factory.id) || saved?.inUse) return
    if (await persist(() => editor && saved
      ? editor.deleteFactory({ id: factory.id, expectedRevision: saved.revision })
      : onSave?.(factories.filter(item => item.id !== factory.id)))) {
      if (editingId === factory.id) reset()
      else setError('')
    }
  }

  return (
    <dialog ref={dialog} aria-labelledby={titleId} onCancel={event => { event.preventDefault(); close() }}
      className="fixed inset-0 m-auto h-fit max-h-[90dvh] w-[calc(100%_-_2rem)] max-w-lg overflow-y-auto rounded-xl border border-border bg-card p-0 text-card-foreground shadow-xl backdrop:bg-black/40">
      <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
        <h2 id={titleId} className="text-base font-semibold">공장 목록 관리</h2>
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={close}>닫기</Button>
      </header>
      <div className="space-y-4 p-4">
        {factories.length === 0 ? <p className="text-sm text-muted-foreground">등록된 공장이 없습니다.</p> :
          <ul aria-label="등록된 공장" className="divide-y divide-border rounded-md border border-border">
            {factories.map(factory => {
              const saved = serverFactories.get(factory.id)
              const selected = selectedFactoryIds.has(factory.id) || saved?.inUse
              return <li key={factory.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <div className="min-w-0 flex-1 break-words text-sm">
                  <span className="font-medium">{factory.name}</span>
                  {selected && <p className="mt-1 text-xs text-muted-foreground">{saved?.inUse
                    ? '상품에서 이 공장 선택을 해제하고 상품 설정을 저장한 뒤 삭제할 수 있습니다.'
                    : '상품에서 이 공장 선택을 해제한 뒤 삭제할 수 있습니다.'}</p>}
                </div>
                <div className="flex shrink-0 gap-2">
                  <Button type="button" size="sm" variant="outline" aria-label={`${factory.name} 수정`} disabled={busy} onClick={() => {
                    setEditingId(factory.id)
                    setEditingRevision(saved?.revision ?? null)
                    setName(factory.name)
                    setError('')
                    input.current?.focus()
                  }}>수정</Button>
                  <Button type="button" size="sm" variant="outline" aria-label={`${factory.name} 삭제`}
                    disabled={busy || selected} onClick={() => void remove(factory)}>삭제</Button>
                </div>
              </li>
            })}
          </ul>}
        <form className="space-y-2" onSubmit={event => void save(event)}>
          <label htmlFor={nameId} className="block text-sm font-medium">{editingId ? '공장명 수정' : '새 공장명'}</label>
          <div className="flex flex-wrap items-center gap-2">
            <Input ref={input} id={nameId} value={name} readOnly={busy || !editable} aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined}
              className="min-w-36 flex-1" onChange={event => { setName(event.currentTarget.value); setError('') }} />
            {editingId && <Button type="button" variant="outline" size="sm" disabled={busy} onClick={reset}>취소</Button>}
            <Button type="submit" size="sm" disabled={busy || !editable}>{busy ? '처리 중…' : editingId ? '저장' : '추가'}</Button>
          </div>
          {error && <p id={errorId} role="alert" className="text-sm text-danger">{error}</p>}
        </form>
        {onSave && <p className="text-xs text-muted-foreground">이 브라우저의 로컬 미리보기에 저장됩니다.</p>}
      </div>
    </dialog>
  )
}

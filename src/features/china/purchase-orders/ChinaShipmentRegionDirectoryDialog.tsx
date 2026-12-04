import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { normalizeShipmentRegionName } from './china-outbound-local-shipment-regions'
import type { ChinaShipmentRegion } from './china-purchase-model'

export function ChinaShipmentRegionDirectoryDialog({ regions, onSave, onClose }: {
  regions: readonly ChinaShipmentRegion[]
  onSave: (regions: readonly ChinaShipmentRegion[]) => void
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const deletePrompt = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const nameId = useId()
  const messageId = useId()
  const [editingId, setEditingId] = useState<string>()
  const [deleteId, setDeleteId] = useState<string>()
  const [name, setName] = useState('')
  const [message, setMessage] = useState('')
  const deleting = regions.find(region => region.id === deleteId)

  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])

  useEffect(() => {
    if (deleteId) deletePrompt.current?.focus()
  }, [deleteId])

  function close() {
    dialog.current?.close()
    onClose()
  }

  function resetEdit() {
    setEditingId(undefined)
    setName('')
    setMessage('')
  }

  function persist(next: readonly ChinaShipmentRegion[]) {
    try {
      onSave(next)
      return true
    } catch {
      setMessage('브라우저에 출고 지역을 저장하지 못했습니다.')
      return false
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const normalized = normalizeShipmentRegionName(name)
    if (!normalized) return setMessage('지역 이름을 입력해 주세요.')
    if (regions.some(region => region.id !== editingId
      && normalizeShipmentRegionName(region.name).toLocaleLowerCase() === normalized.toLocaleLowerCase())) {
      return setMessage('이미 같은 이름의 출고 지역이 있습니다.')
    }
    const next = editingId
      ? regions.map(region => region.id === editingId ? { ...region, name: normalized } : region)
      : [...regions, { id: crypto.randomUUID(), name: normalized }]
    if (persist(next)) resetEdit()
  }

  function remove() {
    if (!deleting || !persist(regions.filter(region => region.id !== deleting.id))) return
    if (editingId === deleting.id) resetEdit()
    else setMessage('')
    setDeleteId(undefined)
    input.current?.focus()
  }

  return <dialog ref={dialog} aria-labelledby={titleId} onCancel={event => { event.preventDefault(); close() }}
    className="fixed inset-0 m-auto h-fit max-h-[calc(100dvh_-_2rem)] w-[min(26rem,calc(100%_-_2rem))] overflow-y-auto rounded-xl border border-border bg-card p-0 text-card-foreground shadow-lg backdrop:bg-black/35">
    <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
      <h2 id={titleId} className="text-sm font-semibold">출고 지역 관리</h2>
      <Button type="button" variant="outline" size="sm" onClick={close}>닫기</Button>
    </header>
    <div className="space-y-4 p-4 text-sm">
      {regions.length ? <ul aria-label="출고 지역 목록" className="divide-y divide-border rounded-md border border-border">
        {regions.map(region => <li className="px-3 py-2" key={region.id}>
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 break-all font-medium">{region.name}</span>
            <Button type="button" variant="outline" size="sm" aria-label={`${region.name} 수정`} disabled={Boolean(deleteId)}
              onClick={() => { setEditingId(region.id); setName(region.name); setMessage(''); input.current?.focus() }}>수정</Button>
            <Button type="button" variant="outline" size="sm" aria-label={`${region.name} 삭제`} disabled={Boolean(deleteId)}
              onClick={() => { setDeleteId(region.id); setMessage('') }}>삭제</Button>
          </div>
          {deleteId === region.id && <div ref={deletePrompt} tabIndex={-1} role="group" aria-label="출고 지역 삭제 확인"
            className="mt-2 space-y-2 rounded-md border border-danger/30 p-3">
            <p className="break-all"><strong>{region.name}</strong> 지역을 삭제할까요?</p>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => { setDeleteId(undefined); setMessage('') }}>취소</Button>
              <Button type="button" variant="danger" size="sm" onClick={remove}>삭제 확인</Button>
            </div>
          </div>}
        </li>)}
      </ul> : <p className="text-muted-foreground">등록된 출고 지역이 없습니다.</p>}
      <form className="space-y-2" onSubmit={submit}>
        <label htmlFor={nameId} className="block font-medium">{editingId ? '지역 이름 수정' : '새 지역 이름'}</label>
        <div className="flex flex-wrap items-center gap-2">
          <Input ref={input} id={nameId} value={name} disabled={Boolean(deleteId)} className="min-w-28 flex-1"
            aria-describedby={message ? messageId : undefined}
            onChange={event => { setName(event.currentTarget.value); setMessage('') }} />
          {editingId && <Button type="button" size="sm" variant="outline" onClick={resetEdit} disabled={Boolean(deleteId)}>수정 취소</Button>}
          <Button type="submit" size="sm" disabled={Boolean(deleteId)}>{editingId ? '저장' : '추가'}</Button>
        </div>
        {message && <p id={messageId} role="alert" className="text-danger">{message}</p>}
      </form>
    </div>
  </dialog>
}

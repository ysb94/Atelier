import { useRef, useState, type ClipboardEvent, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input, Textarea } from '@/components/ui/input'
import {
  getSabangnetSendHistoryUrl,
  parseSabangnetSendHistoryPaste,
  saveSabangnetSendHistory,
  type SabangnetSendHistory,
  type SabangnetSendHistoryRow,
} from './send-history'

type EditableRow = SabangnetSendHistoryRow & { id: number }

export function SabangnetSendHistoryImport({ actor, code, history, onSave }: {
  actor: string
  code: string
  history: SabangnetSendHistory | null
  onSave: (history: SabangnetSendHistory) => void
}) {
  const url = getSabangnetSendHistoryUrl(code)
  const [rows, setRows] = useState<EditableRow[]>(() => (history?.rows ?? []).map((row, id) => ({ ...row, id })))
  const nextId = useRef(rows.length)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  function paste(event: ClipboardEvent<HTMLTextAreaElement>) {
    event.preventDefault()
    setError('')
    setNotice('')
    try {
      const parsed = parseSabangnetSendHistoryPaste(
        event.clipboardData.getData('text/plain'),
        event.clipboardData.getData('text/html') || undefined,
      )
      if (!parsed.length) {
        setError('붙여넣은 판매처명과 상품코드를 확인하거나 행을 직접 입력해 주세요.')
        return
      }
      setRows(parsed.map(({ shopName, mallProductCode }) => ({ shopName, mallProductCode, id: nextId.current++ })))
      setNotice(`${parsed.length}개 행을 읽었습니다. 두 필드를 확인한 뒤 저장해 주세요.`)
    } catch {
      setError('붙여넣은 표를 읽지 못했습니다. 복사 범위를 확인하거나 행을 직접 입력해 주세요.')
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setNotice('')
    const entries: SabangnetSendHistoryRow[] = []
    for (const [index, row] of rows.entries()) {
      const parsed = parseSabangnetSendHistoryPaste(`${row.shopName.trim()}\t${row.mallProductCode.trim()}`)
      if (parsed.length !== 1 || !parsed[0].shopName || !parsed[0].mallProductCode) {
        setError(`${index + 1}번째 행의 판매처명과 상품코드를 확인해 주세요.`)
        return
      }
      entries.push(parsed[0])
    }
    if (!entries.length) return
    try {
      const snapshot = saveSabangnetSendHistory(window.localStorage, actor, code, entries)
      onSave(snapshot)
      setRows(snapshot.rows.map(row => ({ ...row, id: nextId.current++ })))
      setNotice(`${snapshot.rows.length}개 행을 이 브라우저에 저장했습니다.`)
    } catch {
      setError('송신내역을 저장하지 못했습니다. 이 브라우저의 저장 설정과 입력을 확인해 주세요.')
    }
  }

  return <div className="space-y-2 rounded-lg border border-border px-3 py-2">
    {url && <a href={url} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2">사방넷 송신내역 열기</a>}
    <details>
      <summary className="cursor-pointer font-medium">송신내역 가져오기</summary>
      <form className="mt-3 space-y-2" onSubmit={save}>
        <label className="grid gap-1 text-muted-foreground">
          새 탭에서 송신내역 표를 복사해 붙여넣으세요.
          <Textarea rows={3} value="" onPaste={paste} onBeforeInput={event => event.preventDefault()}
            onDrop={event => event.preventDefault()} onChange={() => { /* Only parsed clipboard rows are kept. */ }} />
        </label>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => {
            const row = { id: nextId.current++, shopName: '', mallProductCode: '' }
            setRows(current => [...current, row])
            setNotice('')
          }}>직접 입력</Button>
        </div>
        {rows.map((row, index) => <div key={row.id} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
          <label className="grid gap-1">판매처명 <Input required value={row.shopName} onChange={event => {
            const shopName = event.target.value
            setRows(current => current.map(item => item.id === row.id ? { ...item, shopName } : item))
          }} /></label>
          <label className="grid gap-1">상품코드 <Input required value={row.mallProductCode} onChange={event => {
            const mallProductCode = event.target.value
            setRows(current => current.map(item => item.id === row.id ? { ...item, mallProductCode } : item))
          }} /></label>
          <Button type="button" variant="ghost" size="sm" aria-label={`${index + 1}번째 행 삭제`} onClick={() => setRows(current => current.filter(item => item.id !== row.id))}>삭제</Button>
        </div>)}
        {rows.length > 0 && <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" size="sm">이 브라우저에 저장</Button>
          {history && <span className="text-muted-foreground">현재 품번에 저장된 내역을 교체합니다.</span>}
        </div>}
        {error && <p role="alert" className="text-danger">{error}</p>}
        {notice && <p role="status" className="text-muted-foreground">{notice}</p>}
      </form>
    </details>
  </div>
}

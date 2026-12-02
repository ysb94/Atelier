import { useEffect, useId, useRef, useState } from 'react'
import { Settings, X } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { WorkspaceTabOverlay } from '@/components/layout/workspace-tab-overlay'
import { Button } from '@/components/ui/button'

export function ChinaWorkHeader() {
  const [settingsOpen, setSettingsOpen] = useState(false)

  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <PageHeader title="중국 업무" description="같은 상품의 샘플 회차를 한 묶음으로 표시합니다. 발송하면 기획안 회차에 발송일이 남습니다." />
        </div>
        <Button type="button" variant="ghost" size="icon" className="shrink-0"
          aria-label="중국 업무 설정" aria-haspopup="dialog" onClick={() => setSettingsOpen(true)}>
          <Settings className="size-4" aria-hidden="true" />
        </Button>
      </div>
      {settingsOpen && <WorkspaceTabOverlay>
        <ChinaWorkSettingsDialog onClose={() => setSettingsOpen(false)} />
      </WorkspaceTabOverlay>}
    </>
  )
}

function ChinaWorkSettingsDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()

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
    <dialog ref={dialog} aria-labelledby={titleId} onCancel={event => { event.preventDefault(); close() }}
      className="fixed inset-0 m-auto h-fit max-h-[90dvh] w-[calc(100%-2rem)] max-w-md rounded-xl border border-border bg-card p-0 text-card-foreground shadow-xl backdrop:bg-black/40">
      <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
        <h2 id={titleId} className="text-base font-semibold">중국 업무 설정</h2>
        <Button type="button" variant="ghost" size="icon" aria-label="닫기" onClick={close}>
          <X className="size-4" aria-hidden="true" />
        </Button>
      </header>
      <div className="min-h-36" />
    </dialog>
  )
}

import { useEffect, useEffectEvent, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CircleAlert, LoaderCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { diagnosticError } from '@/lib/diagnostics/workflow-trace'
import { useWorkspaceTabActivity } from './workspace-tab-activity'
import { useWorkspaceOverlayHost } from './use-workspace-overlay-host'

type FeedbackMessage = string | false | null | undefined

export function WorkspaceLoadingIndicator({ message }: { message?: FeedbackMessage }) {
  const active = useWorkspaceTabActivity()
  const pending = active && Boolean(message)
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (!pending) {
      setShown(false)
      return
    }
    const timer = window.setTimeout(() => setShown(true), 180)
    return () => window.clearTimeout(timer)
  }, [pending])
  const visible = pending && shown
  const { container } = useWorkspaceOverlayHost(visible)

  if (!visible) return null
  return createPortal(
    <div className="pointer-events-none grid h-full place-items-center p-4">
      <div role="status" className="grid max-w-[min(100%,28rem)] justify-items-center gap-2.5 rounded-xl border border-border bg-card px-6 py-4 text-center text-card-foreground shadow-lg">
        <LoaderCircle aria-hidden="true" className="size-7 text-primary motion-safe:animate-spin" />
        <p className="min-w-0 break-words text-sm font-semibold">{message}</p>
        <p className="text-xs text-muted-foreground">완료될 때까지 잠시 기다려 주세요.</p>
      </div>
    </div>,
    container,
  )
}

type ErrorKey = number | string
type Acknowledgement = { message: string; key?: ErrorKey }

export function workspaceReadError(error: unknown, fallback: string) {
  const { category } = diagnosticError(error)
  if (category === 'timeout') return `${fallback} 응답 시간이 초과되었습니다. 다시 조회해 주세요.`
  if (category === 'connection_pool_timeout') return `${fallback} 서버 연결을 기다리다 시간이 초과되었습니다. 잠시 후 다시 조회해 주세요.`
  if (category === 'network') return `${fallback} 연결 상태를 확인한 뒤 다시 조회해 주세요.`
  return fallback
}

type ReadQuery = {
  isLoading: boolean
  isLoadingError: boolean
  isFetching: boolean
  error: unknown
  refetch: () => unknown
}

export function WorkspaceQueryFeedback({ queries, loadingMessage, errorMessage }: {
  queries: readonly ReadQuery[]
  loadingMessage: string
  errorMessage: string
}) {
  const failures = queries.filter(query => query.isLoadingError && !query.isFetching)
  return <WorkspaceFeedback
    loading={queries.some(query => query.isLoading) && loadingMessage}
    error={failures.length > 0 && workspaceReadError(failures[0].error, errorMessage)}
    onRetry={failures.length ? () => failures.forEach(query => { void query.refetch() }) : undefined}
  />
}

export function WorkspaceFeedback({ loading, error, errorKey, onRetry }: {
  loading?: FeedbackMessage
  error?: FeedbackMessage
  errorKey?: ErrorKey
  onRetry?: () => void
}) {
  const active = useWorkspaceTabActivity()
  const titleId = useId()
  const messageId = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const [acknowledged, setAcknowledged] = useState<Acknowledgement | null>(null)
  const showError = active && Boolean(error) && (acknowledged?.message !== error || acknowledged?.key !== errorKey)

  useEffect(() => {
    if (!error) setAcknowledged(null)
  }, [error])

  function dismiss() {
    if (dialog.current?.open) dialog.current.close()
    if (error) setAcknowledged({ message: error, key: errorKey })
  }

  const dismissFromKeyboard = useEffectEvent(dismiss)

  useEffect(() => {
    const popup = dialog.current
    if (!showError || !popup) return
    if (!popup.open) popup.showModal()
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target
      if (event.key !== 'Escape' || !(target instanceof Element) || target.closest('dialog:modal') !== popup) return
      if (target.closest('[data-workspace-overlay-root]')) return
      // 입사일 선택 등 아래 패널의 document 캡처 핸들러보다 먼저 닫는다.
      event.preventDefault()
      event.stopPropagation()
      dismissFromKeyboard()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      if (popup.open) popup.close()
    }
  }, [showError])

  return <>
    <WorkspaceLoadingIndicator message={showError ? false : loading} />
    {showError && createPortal(
      <dialog
        ref={dialog}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={messageId}
        className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-md rounded-xl border border-border bg-card p-5 text-card-foreground shadow-lg backdrop:bg-black/40"
        onPointerDown={event => event.stopPropagation()}
        onCancel={event => { event.preventDefault(); dismiss() }}
      >
        <div className="flex items-center gap-2">
          <CircleAlert aria-hidden="true" className="size-5 shrink-0 text-danger" />
          <h2 id={titleId} className="text-base font-semibold">오류가 발생했습니다</h2>
        </div>
        <p id={messageId} className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed">{error}</p>
        <div className="mt-5 flex justify-end gap-2">
          <Button type="button" variant={onRetry ? 'outline' : 'default'} autoFocus onClick={dismiss}>
            {onRetry ? '닫기' : '확인'}
          </Button>
          {onRetry && <Button type="button" onClick={() => { dismiss(); onRetry() }}>다시 조회</Button>}
        </div>
      </dialog>,
      document.body,
    )}
  </>
}

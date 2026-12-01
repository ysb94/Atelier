import { notificationNeedsAttention } from '@/lib/inbox/my-home-notifications'
import { useMemo, useState, type ReactNode } from 'react'
import {
  AtSign,
  ClipboardList,
  CalendarClock,
  Clock,
  Check,
  CircleAlert,
  ScanBarcode,
  Truck,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { formatInboxTime } from '@/lib/inbox/format'
import type { InboxNotification, InboxNotificationKind } from '@/lib/inbox/types'
import { cn } from '@/lib/utils'

const KIND_ICON: Record<
  InboxNotificationKind,
  { icon: typeof ScanBarcode; label: string }
> = {
  visual_workflow: { icon: ClipboardList, label: 'Visual 업무' },
  draft_information: { icon: ClipboardList, label: '기획안 변경' },
  personal_work_feedback: { icon: ClipboardList, label: '내 업무 피드백' },
  departure_handover: { icon: ClipboardList, label: '퇴사 인계' },
  china_sample: { icon: ClipboardList, label: '중국팀 샘플 지시서' },
  attendance_start_needed: { icon: CalendarClock, label: '출근시간 지정' },
  personal_request: { icon: Check, label: '신청' },
  checkout_needed: { icon: Clock, label: '퇴근 확인' },
  barcode_request: { icon: ScanBarcode, label: '발급 요청' },
  barcode_issued: { icon: Check, label: '발급 완료' },
  barcode_pending: { icon: CircleAlert, label: '미지정' },
  outbound_changed: { icon: Truck, label: '출고 변경' },
  mention: { icon: AtSign, label: '언급' },
  material_nudge: { icon: CircleAlert, label: '자재요청 조르기' },
  meeting_result: { icon: Check, label: '회의 결과' },
  meeting_removed: { icon: CalendarClock, label: '참석 해제' },
  meeting_invitation: { icon: CalendarClock, label: '회의' },
  leave_alarm_sample: { icon: CalendarClock, label: '연차 안내' },
  leave_usage_notice: { icon: CalendarClock, label: '연차 안내' },
  late_statement_manager: { icon: Clock, label: '지각 사유서' },
  late_statement_confirmed: { icon: Clock, label: '지각 사유서' },
  late_appeal: { icon: Clock, label: '지각 이의신청' },
}

export function NotificationPanel({
  items,
  titleId,
  onOpen,
  onClose,
  desktopSettings,
}: {
  items: readonly InboxNotification[]
  titleId: string
  onMarkAllRead?: () => void
  onOpen: (item: InboxNotification) => void
  onClose: () => void
  desktopSettings?: ReactNode
}) {
  const [filter, setFilter] = useState<'attention' | 'all' | 'unread'>('attention')
  const unreadCount = useMemo(
    () => items.filter((item) => item.current!==false&&!item.readAt).length,
    [items],
  )
  const visible = useMemo(
    () => items.filter(item => filter === 'all' || (filter === 'unread' ? item.current!==false&&!item.readAt : notificationNeedsAttention(item))),
    [filter, items],
  )

  return (
    <section
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      className="flex h-full min-h-0 w-full flex-col overflow-hidden rounded-xl border border-border bg-card shadow-xl"
    >
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3 py-2.5">
        <h2 id={titleId} className="text-sm font-medium">
          알림
        </h2>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label="알림 닫기"
            onClick={onClose}
          >
            <X className="size-3.5" />
          </Button>
        </div>
      </header>

      {desktopSettings}

      <div className="flex shrink-0 gap-1 border-b border-border px-3 py-2">
        <FilterButton selected={filter === 'attention'} onClick={() => setFilter('attention')}>확인·처리 필요</FilterButton>
        <FilterButton
          selected={filter === 'all'}
          onClick={() => setFilter('all')}
        >
          전체 기록
        </FilterButton>
        <FilterButton
          selected={filter === 'unread'}
          onClick={() => setFilter('unread')}
        >
          {`안 읽음${unreadCount > 0 ? ` ${unreadCount}` : ''}`}
        </FilterButton>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {visible.length === 0 ? (
          <p className="px-4 py-10 text-center text-sm text-muted-foreground">
            {filter === 'unread' ? '안 읽은 알림이 없습니다.' : '알림이 없습니다.'}
          </p>
        ) : (
          <ul>
            {visible.map((item) => {
              const meta = KIND_ICON[item.kind]
              const Icon = meta.icon
              const unread = !item.readAt
              return (
                <li key={item.id}>
                  <div className={cn(unread && 'bg-primary/5')}>
                    <button
                      type="button"
                      onClick={() => onOpen(item)}
                      className="flex w-full gap-3 px-3 py-3 text-left transition-colors hover:bg-muted"
                    >
                      <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
                        <Icon className="size-4" aria-label={meta.label} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-start justify-between gap-2">
                          <span className={cn('min-w-0 text-sm font-medium', item.kind === 'meeting_invitation' ? 'whitespace-normal break-words' : 'truncate')}>
                            {item.title}
                          </span>
                          {unread ? (
                            <span
                              className="mt-1.5 size-2 shrink-0 rounded-full bg-danger"
                              aria-label="안 읽음"
                            />
                          ) : null}
                        </span>
                        {item.action && item.current !== false && <span className="mt-1 block text-xs font-medium text-primary">{item.action.label}</span>}
                        <span className={cn('mt-0.5 block text-sm text-muted-foreground', item.kind === 'meeting_invitation' ? 'whitespace-pre-line break-words' : 'truncate')}>
                          {item.body}
                        </span>
                        {item.kind==='meeting_invitation'?<span className="mt-1 block text-xs text-primary">{item.meeting?.finalized?'회의 확정 내역 보기 →':item.meeting?.role==='host'?'회의에서 멤버 응답 확인 →':'회의에서 참석 여부 응답 →'}</span>:null}
                        {item.kind==='leave_alarm_sample'||item.kind==='leave_usage_notice'?<span className="mt-1 block text-xs text-primary">안내문 열람·확인 →</span>:null}
                        <span className="mt-1 block text-[11px] text-muted-foreground">
                          {formatInboxTime(item.createdAt)}
                        </span>
                      </span>
                    </button>

                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </section>
  )
}

function FilterButton({
  selected,
  onClick,
  children,
}: {
  selected: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
        selected
          ? 'bg-muted text-foreground'
          : 'text-muted-foreground hover:bg-muted/70 hover:text-foreground',
      )}
    >
      {children}
    </button>
  )
}

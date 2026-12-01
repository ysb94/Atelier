import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { usePagePreview } from '@/lib/company/page-preview-context'
import { isPreviewProfile } from '@/lib/company/profile-preview'
import { releaseHref } from '@/lib/company/release-access'
import { diagnosticRealtime, startWorkflow } from '@/lib/diagnostics/workflow-trace'
import type { InboxNotification } from '@/lib/inbox/types'
import { useNotificationDetailVisibility } from '@/lib/inbox/use-notification-visibility'
import { readPollInterval, sharedReadPolicy } from '@/lib/query/shared-read-policy'
import { useAuth } from '@/lib/supabase/auth'
import { getSupabase } from '@/lib/supabase/client'
import { diagnosticQuery } from '@/lib/supabase/diagnostic-query'

const workOrdersPath = '/china/work-orders'

export type ChinaSampleNotice = {
  id: string
  draftId: string
  draftNo: string | null
  orderId: string
  kind: 'sample' | 'color'
  audience: 'manager' | 'worker'
  event: 'assignment_required' | 'submitted' | 'assigned' | 'revised' | 'reassignment_required' | 'handoff' | 'reassigned_away'
  title: string
  body: string
  createdAt: string
  readAt: string | null
  resolvedAt: string | null
  current: boolean
}

type ChinaSampleNotices = { available: boolean; rows: ChinaSampleNotice[] }

export const chinaSampleNoticesKey = (actor?: string) => ['china-sample-notices', actor] as const

export function chinaSampleNoticeItem(row: ChinaSampleNotice): InboxNotification {
  const href = `${workOrdersPath}?${new URLSearchParams({ sampleNotice: row.id })}`
  const pending = row.current && !row.resolvedAt && row.event !== 'reassigned_away'
  const label = row.event === 'assignment_required' || row.event === 'reassignment_required' ? '담당자 배정 필요'
    : row.audience === 'manager' ? '관리자 확인 필요' : '최신 파일 받기 필요'
  return {
    id: row.id, kind: 'china_sample', title: row.title, body: row.body, href,
    createdAt: row.createdAt, readAt: row.readAt, current: row.current,
    target: { source: 'china-sample', entityId: row.orderId, eventVersion: row.id, tab: 'china-work', href },
    action: pending ? { key: `china-sample:${row.draftId}:${row.kind}:${row.orderId}:${row.audience}`, label } : null,
  }
}

function useChinaNoticeActor() {
  const { profile, session } = useAuth()
  const preview = usePagePreview()
  if (!profile || session?.user.id !== profile.id || preview?.active || isPreviewProfile(profile)) return undefined
  return releaseHref(profile, workOrdersPath) ? profile.id : undefined
}

async function listChinaSampleNotices(signal: AbortSignal): Promise<ChinaSampleNotices> {
  try {
    const rows = await diagnosticQuery<ChinaSampleNotice[]>('notification', 'list_my_china_sample_notices',
      getSupabase().rpc('list_my_china_sample_notices').abortSignal(signal))
    return { available: true, rows: rows ?? [] }
  } catch (error) {
    if ((error as { cause?: { code?: string } }).cause?.code === 'PGRST202') return { available: false, rows: [] }
    throw error
  }
}

export function useChinaSampleNotices(coordinator = false, background = false, enabled = true) {
  const actor = useChinaNoticeActor()
  const active = enabled && Boolean(actor)
  const cache = useQueryClient()
  const query = useQuery({
    ...sharedReadPolicy, queryKey: chinaSampleNoticesKey(actor), enabled: active,
    queryFn: ({ signal }) => listChinaSampleNotices(signal),
    staleTime: state => state.state.data?.available === false ? Infinity : sharedReadPolicy.staleTime,
    refetchInterval: state => state.state.data?.available === false ? false : readPollInterval(30_000, active && coordinator)(state),
    refetchIntervalInBackground: coordinator && background,
  })
  const available = query.data?.available === true
  useEffect(() => {
    if (!active || !actor || !coordinator || !available) return
    const db = getSupabase()
    let timer: ReturnType<typeof setTimeout> | undefined
    let disposed = false
    const refresh = () => {
      if (disposed) return
      clearTimeout(timer)
      timer = setTimeout(() => { void cache.invalidateQueries({ queryKey: chinaSampleNoticesKey(actor) }) }, 150)
    }
    const channel = db.channel(`china-sample-notices:${actor}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'china_sample_work_notices', filter: `recipient_id=eq.${actor}` }, refresh)
      .subscribe(status => {
        if (disposed) return
        diagnosticRealtime('notification', 'china_sample_notice_channel', status)
        if (status === 'SUBSCRIBED') refresh()
      })
    return () => {
      disposed = true
      clearTimeout(timer)
      void db.removeChannel(channel).catch(error => startWorkflow('notification', 'china_sample_notice_unsubscribe').fail(error))
    }
  }, [actor, active, available, cache, coordinator])

  return { rows: active ? query.data?.rows : undefined, available: active && available,
    checking: active && query.isPending, ready: !active || !query.isPending, error: active ? query.error : null, refetch: query.refetch }
}

/** The caller sets displayed once the matching version (or the handoff message) is visible. */
export function useReadChinaSampleNotice(notice: ChinaSampleNotice | undefined, displayed: boolean) {
  const actor = useChinaNoticeActor()
  const visible = useNotificationDetailVisibility()
  const cache = useQueryClient()
  const [retryCount, setRetryCount] = useState(0)
  const [failedAttempt, setFailedAttempt] = useState<string | null>(null)
  const attempted = useRef('')
  const unreadId = notice?.readAt === null ? notice.id : undefined
  const attemptKey = actor && unreadId ? `${actor}:${unreadId}:${retryCount}` : ''

  useEffect(() => {
    if (!actor || !unreadId || !attemptKey || !displayed || !visible || attempted.current === attemptKey) return
    const queryKey = chinaSampleNoticesKey(actor)
    // Verify the row belongs to this actor's latest query. A drawer can outlive an account change.
    if (!cache.getQueryData<ChinaSampleNotices>(queryKey)?.rows.some(row => row.id === unreadId && row.readAt === null
      && (row.current || row.event === 'reassigned_away'))) return
    attempted.current = attemptKey
    void diagnosticQuery('notification', 'read_china_sample_notice', getSupabase().rpc('read_china_sample_notice', { p_id: unreadId }))
      .then(async () => {
        await cache.invalidateQueries({ queryKey })
      }, () => { if (attempted.current === attemptKey) setFailedAttempt(attemptKey) })
  }, [actor, attemptKey, cache, displayed, unreadId, visible])

  return { error: Boolean(attemptKey && attemptKey === failedAttempt), retry: () => setRetryCount(count => count + 1) }
}

import { useContext, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { PreviewContext } from '@/lib/company/developer-preview-context'
import { desktopBackgroundEnabled } from '@/lib/inbox/desktop-notifications'
import { createNotificationRefresh } from '@/lib/query/notification-refresh'
import { getSupabase } from '@/lib/supabase/client'
import { diagnosticRealtime, startWorkflow } from '@/lib/diagnostics/workflow-trace'
import { meetingNoticeContextKey } from './use-meeting-notice-context'

/** 앱 상단에서 한 번 구독한다. 이벤트는 원본 조회 신호로만 사용한다. */
export function useMeetingRealtime(enabled: boolean, personId?: string, companyId?: string) {
  const cache = useQueryClient()
  const isPreviewSelected = Boolean(useContext(PreviewContext)?.selected)
  const previewSelected = useRef(isPreviewSelected)
  previewSelected.current = isPreviewSelected
  const [connected, setConnected] = useState(false)
  useEffect(() => {
    setConnected(false)
    if (!enabled || !personId || !companyId) return
    const client = getSupabase()
    let disposed = false, subscribed = false
    const refresh = createNotificationRefresh(cache, () => !previewSelected.current && desktopBackgroundEnabled(personId))
    const seriesKey = ['company-meetings', personId, companyId]
    const request = (reason: 'initial' | 'change') => {
      refresh.request(meetingNoticeContextKey(personId, companyId), reason, true)
      refresh.request(seriesKey, reason)
    }
    const changed = () => request('change')
    const channel = client.channel(`meeting-notices:${personId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'meeting_host_notices', filter: `recipient_id=eq.${personId}` }, changed)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'meeting_invitations', filter: `company_id=eq.${companyId}` }, changed)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'meeting_round_notices', filter: `recipient_id=eq.${personId}` }, changed)
      .on('system', { event: '*' }, payload => {
        if (!disposed && payload.extension === 'postgres_changes' && payload.status === 'error') {
          setConnected(false)
          diagnosticRealtime('meeting','notice_channel','CHANNEL_ERROR')
        }
      })
      .subscribe(status => {
        if (disposed) return
        diagnosticRealtime('meeting','notice_channel',status)
        if (status === 'SUBSCRIBED') {
          setConnected(true)
          request(subscribed ? 'change' : 'initial')
          subscribed = true
        }
        else if (['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'].includes(status)) {
          setConnected(false)
        }
      })
    // The global reminder refetches the shared notice context when the tab regains focus.
    const visible = () => {
      if (document.visibilityState === 'visible') refresh.request(seriesKey, 'resume')
    }
    document.addEventListener('visibilitychange', visible)
    return () => {
      disposed = true
      refresh.dispose()
      document.removeEventListener('visibilitychange', visible)
      void client.removeChannel(channel).catch(error => startWorkflow('meeting','unsubscribe').fail(error))
    }
  }, [enabled, personId, companyId, cache])
  return connected
}

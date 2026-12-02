import { useEffect } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { listCompanyMeetings } from '@/lib/supabase/meetings'
import { listMyScheduleMeetings, myScheduleMeetingKey } from '@/lib/supabase/my-schedule-meetings'
import { emptyList } from '@/lib/utils'
import { sharedReadPolicy, readPollInterval } from '@/lib/query/shared-read-policy'
import type { MyScheduleMeeting } from './my-schedule-meetings'

export function useMyScheduleMeetings(userId: string | undefined, companyId: string | undefined, enabled: boolean, active: boolean, month: string) {
  const cache = useQueryClient()
  const ready = enabled && Boolean(userId && companyId) && /^\d{4}-(0[1-9]|1[0-2])$/.test(month)
  const query = useQuery({
    queryKey: myScheduleMeetingKey(userId, companyId, month),
    queryFn: ({ signal }) => {
      if (!ready || !userId || !companyId) return emptyList<MyScheduleMeeting>()
      return listMyScheduleMeetings(userId, month, () => cache.fetchQuery({
        ...sharedReadPolicy,
        queryKey: ['company-meetings', userId, companyId],
        queryFn: listCompanyMeetings,
      }), signal)
    },
    ...sharedReadPolicy,
    enabled: ready && active,
    refetchInterval: readPollInterval(15_000, ready && active),
  })
  useEffect(() => {
    if (query.error) console.warn('[my-schedule] 내 회의 일정 조회 실패', { month, error: query.error })
  }, [month, query.error])
  return { events: ready ? query.data ?? emptyList<MyScheduleMeeting>() : emptyList<MyScheduleMeeting>(),
    error: query.error, loading: ready && query.isPending, refresh: query.refetch }
}

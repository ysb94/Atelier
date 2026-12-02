import { myScheduleMeetings, type MyScheduleMeeting } from '@/features/settings/my-schedule-meetings'
import type { MeetingSeries } from '@/features/meetings/meeting-schedule'
import { getSupabase } from './client'
import { diagnosticQuery } from './diagnostic-query'

type ScheduleRow = Omit<MyScheduleMeeting, 'href'> & { seriesId: string }
const rpcName = 'list_my_schedule_meetings'
const recheckInterval = 5 * 60_000
let checkSchemaAfter = 0

export function myScheduleMeetingKey(userId: string | undefined, companyId: string | undefined, month: string) {
  // Keep the same prefix used by meeting mutations and Realtime invalidation.
  return ['company-meetings', userId, companyId, 'my-schedule', month] as const
}

export async function listMyScheduleMeetings(
  userId: string,
  month: string,
  loadFullList: () => Promise<MeetingSeries[]>,
  signal: AbortSignal,
): Promise<MyScheduleMeeting[]> {
  if (Date.now() >= checkSchemaAfter) {
    try {
      const request = getSupabase().rpc(rpcName, { p_month: month + '-01' }).abortSignal(signal)
      const rows = await diagnosticQuery<ScheduleRow[]>('meeting', rpcName, request)
      return rows.map(({ seriesId, ...row }) => {
        const params = new URLSearchParams({ part: 'meetings', meeting: seriesId, round: row.id })
        return { ...row, title: row.title.trim() || '제목 없는 회의', href: `/settings/profile?${params}` }
      }).sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start)
        || a.title.localeCompare(b.title, 'ko') || a.id.localeCompare(b.id))
    } catch (error) {
      const cause = error instanceof Error ? error.cause as { code?: string; message?: string } | undefined : undefined
      if (!cause?.message?.includes(rpcName) || (cause.code !== 'PGRST202' && cause.code !== '42883')) throw error
      checkSchemaAfter = Date.now() + recheckInterval
    }
  }
  signal.throwIfAborted()
  const series = await loadFullList()
  signal.throwIfAborted()
  return myScheduleMeetings(series, userId, month)
}

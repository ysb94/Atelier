import { useEffect, useMemo } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '@/lib/supabase/auth'
import { useBasicWorkAccess } from '@/lib/supabase/basic-work-access'
import { canAccessOperationsSupport } from '@/lib/company/capabilities'
import { emptyList } from '@/lib/utils'
import { useWorkspaceTabActivity } from '@/components/layout/workspace-tab-activity'
import { listAttendanceStartSettings, saveAttendanceStartSettings, type SaveAttendanceStart } from '@/lib/supabase/attendance-start-settings'
import { attendanceStartIndex, type AttendanceStartSetting } from './attendance-start-settings'
import { hasPermission } from '@/lib/company/permissions'
import { usePagePreview } from '@/lib/company/page-preview-context'
import { canManageDepartmentAttendance } from '@/lib/company/attendance-assignment'

export function useAttendanceStartSettings(options?: { assigned?: boolean; departmentIds?: readonly string[] }) {
  const { profile, session } = useAuth()
  const preview = usePagePreview()
  const { access } = useBasicWorkAccess()
  const basicOperations = access?.domains.includes('operations') === true
  const assigned = options?.assigned === true
  const allowed = basicOperations || canAccessOperationsSupport(profile) || (assigned && profile?.status === 'active')
  const canEdit = assigned ? profile?.status === 'active' && Boolean(options?.departmentIds?.length) : basicOperations || hasPermission(profile, 'attendance.manage')
  const active = useWorkspaceTabActivity()
  const client = useQueryClient()
  const query = useQuery({ queryKey: ['attendance-start-settings',session?.user.id,allowed], queryFn: listAttendanceStartSettings,
    enabled: allowed, refetchInterval: allowed && active ? 30_000 : false })
  useEffect(() => { if(query.error) console.warn('[attendance-start] 출근시간 불러오기 실패',query.error) }, [query.error])
  const settings = allowed ? query.data ?? emptyList<AttendanceStartSetting>() : emptyList<AttendanceStartSetting>()
  const index = useMemo(() => attendanceStartIndex(settings), [settings])
  const save = useMutation({ mutationFn: (input: SaveAttendanceStart) => {
    if (assigned && !input.employeeId) throw new Error('직원별로 출근시간을 저장해 주세요.')
    const permitted = assigned
      ? canManageDepartmentAttendance(preview?.realProfile ?? profile, options?.departmentIds ?? [], input.departmentId, true)
      : basicOperations || canManageDepartmentAttendance(preview?.realProfile ?? profile, [], input.departmentId)
    if (!permitted) throw new Error('이 부서의 출근시간 설정 권한이 필요합니다.')
    return saveAttendanceStartSettings(input)
  }, onSuccess: () => Promise.all([client.invalidateQueries({queryKey:['attendance-start-settings']}),client.invalidateQueries({queryKey:['attendance-start-reminders']})]) })
  return { settings, index, save, allowed, canEdit, loading: allowed && query.isPending, error: query.error,
    initialError: allowed && query.isLoadingError ? query.error : null, refresh: () => query.refetch() }
}

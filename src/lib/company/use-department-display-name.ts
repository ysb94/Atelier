import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useAuth } from '@/lib/supabase/auth'
import { listDepartments, type Profile } from '@/lib/supabase/profiles'
import { createDepartmentDisplayNameResolver, profileDepartmentLabel, unresolvedDepartmentName } from './department-organization'

const fallback = createDepartmentDisplayNameResolver()

export function departmentDirectoryQuery(
  activeOnly: boolean,
  profile: Pick<Profile, 'id' | 'companyId'> | null,
  sessionUserId: string | undefined,
) {
  const userId = profile?.id === sessionUserId ? sessionUserId : undefined
  const companyId = userId ? profile?.companyId ?? undefined : undefined
  return {
    queryKey: ['departments', activeOnly ? 'active' : 'all', userId, companyId] as const,
    queryFn: () => companyId ? listDepartments(activeOnly, companyId) : Promise.resolve([]),
    enabled: Boolean(userId && companyId),
  }
}

export function useDepartmentDisplayNameResolver(enabled: boolean) {
  const { profile, session } = useAuth()
  const directory = departmentDirectoryQuery(true, profile, session?.user.id)
  const departments = useQuery({
    ...directory,
    select: createDepartmentDisplayNameResolver,
    enabled: directory.enabled && enabled,
  })
  return useMemo(() => {
    if (!directory.enabled) return fallback
    const resolve = departments.data ?? fallback
    const departmentId = profile?.departmentId
    if (!departmentId) return resolve
    const cachedLabel = resolve(departmentId)
    const ownLabel = cachedLabel && cachedLabel !== unresolvedDepartmentName && cachedLabel !== departmentId
      ? cachedLabel : profileDepartmentLabel(profile, unresolvedDepartmentName)
    const ownId = departmentId.toLowerCase()
    const ownName = profile?.departmentName?.trim()
    return (department: string | null | undefined) => {
      const name = department?.trim()
      return name && (name.toLowerCase() === ownId || name === ownName) ? ownLabel : resolve(department)
    }
  }, [departments.data, directory.enabled, profile])
}

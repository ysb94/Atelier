import { useQuery } from '@tanstack/react-query'
import { listDepartments } from '@/lib/supabase/profiles'
import { createDepartmentDisplayNameResolver } from './department-organization'

const fallback = createDepartmentDisplayNameResolver()

export function useDepartmentDisplayNameResolver(enabled: boolean) {
  const departments = useQuery({
    queryKey: ['departments', 'active'],
    queryFn: () => listDepartments(true),
    select: createDepartmentDisplayNameResolver,
    enabled,
  })
  return departments.data ?? fallback
}

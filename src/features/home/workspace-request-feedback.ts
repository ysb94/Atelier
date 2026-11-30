import { useEffect, useState } from 'react'
import { diagnosticError } from '@/lib/diagnostics/workflow-trace'

// A poll can return an empty cache to pending. Keep one failure per visible
// read attempt so dismissing it stays effective while the poll tries again.
export function useQuietReadFailure(scope: string, error: unknown, recovered: boolean) {
  const [failure, setFailure] = useState<{ scope: string; error: unknown } | null>(null)
  useEffect(() => {
    setFailure(current => {
      if (recovered) return null
      if (current?.scope === scope) return current
      return error ? { scope, error } : null
    })
  }, [error, recovered, scope])
  return failure?.scope === scope ? failure.error : error
}

export function workspaceWriteError(error: unknown, fallback: string, check: string) {
  const { category } = diagnosticError(error)
  if (category === 'network' || category === 'timeout' || category === 'connection_pool_timeout' || category === 'database_connection') {
    return `처리 결과를 확인하지 못했습니다. 다시 시도하기 전에 ${check}`
  }
  if (category === 'business_rule' || category === 'schedule_conflict' || category === 'leave_balance' ||
    category === 'schema_missing' || category === 'preview_restricted' || category === 'workday_basis_missing') return false
  return fallback
}

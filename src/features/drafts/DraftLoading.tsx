import { createContext, useCallback, useContext, useEffect, useId, useState, type ReactNode } from 'react'
import { WorkspaceLoadingIndicator } from '@/components/layout/WorkspaceFeedback'

type LoadingTask = { message: string; action: boolean }
type SetTask = (id: string, task?: LoadingTask) => void
const LoadingContext = createContext<SetTask | null>(null)

export function useDraftLoading(message: string | false | undefined, action = false) {
  const setTask = useContext(LoadingContext)
  const id = useId()
  useEffect(() => {
    if (!setTask || !message) return
    setTask(id, { message, action })
    return () => setTask(id)
  }, [setTask, id, message, action])
}

export function DraftLoadingProvider({ children }: { children: ReactNode }) {
  const [tasks, setTasks] = useState(() => new Map<string, LoadingTask>())
  const setTask = useCallback<SetTask>((id, task) => {
    setTasks(current => {
      const next = new Map(current)
      if (task) next.set(id, task)
      else next.delete(id)
      return next
    })
  }, [])
  const pending = [...tasks.values()]
  const current = pending.filter(task => task.action).at(-1) ?? pending.at(-1)
  return <LoadingContext.Provider value={setTask}>
    {children}
    <WorkspaceLoadingIndicator message={current?.message} />
  </LoadingContext.Provider>
}

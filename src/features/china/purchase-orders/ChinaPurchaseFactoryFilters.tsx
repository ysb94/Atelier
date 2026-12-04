import { Button } from '@/components/ui/button'

export function ChinaPurchaseFactoryFilters({ factories, activeId, onChange }: {
  factories: readonly { id: string; name: string }[]
  activeId?: string
  onChange: (id: string) => void
}) {
  if (!factories.length) return null

  return <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="생산공장 필터">
    <Button type="button" size="sm" variant={activeId ? 'outline' : 'default'}
      aria-pressed={!activeId} onClick={() => onChange('')}>전체 공장</Button>
    {factories.map(factory => <Button key={factory.id} type="button" size="sm"
      variant={activeId === factory.id ? 'default' : 'outline'}
      aria-pressed={activeId === factory.id} onClick={() => onChange(factory.id)}>{factory.name}</Button>)}
  </div>
}

import { PageHeader } from '@/components/layout/PageHeader'
import { Card, CardContent } from '@/components/ui/card'

export function SabangnetTestPage() {
  return (
    <>
      <PageHeader title="사방넷TEST" eyebrow={false} />
      <Card>
        <CardContent className="p-5 text-sm text-muted-foreground">
          테스트 준비 중입니다.
        </CardContent>
      </Card>
    </>
  )
}

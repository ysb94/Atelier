import { useEffect, useId, useState } from 'react'
import { useParams } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { hasPermission } from '@/lib/company/permissions'
import { useRenderWatch } from '@/lib/diagnostics'
import type { ChatRoom } from '@/lib/inbox/types'
import { useAuth } from '@/lib/supabase/auth'
import { emptyList } from '@/lib/utils'
import { ChatRoomInfoView } from './ChatRoomInfoView'
import { ChatThread } from './ChatThread'
import { useChatRealtime } from './use-chat-realtime'
import { useChatRooms } from './use-chat'
import { useChatSending } from './use-chat-sending'
import { DeveloperPreviewBar, DeveloperPreviewPage, DeveloperPreviewProvider } from '@/components/layout/DeveloperPreview'
import { usePagePreview } from '@/lib/company/page-preview-context'
import { useBrowserTabIdentity } from '@/components/layout/browser-identity-context'
import { WorkspaceQueryFeedback } from '@/components/layout/WorkspaceFeedback'
import { browserUnreadCount } from '@/lib/workspace/browser-title'

export function ChatWindowPage() {
  return <DeveloperPreviewProvider><div className="flex h-full min-h-0 flex-col"><DeveloperPreviewBar scope="chat" /><DeveloperPreviewPage><ChatWindowContent /></DeveloperPreviewPage></div></DeveloperPreviewProvider>
}

function ChatWindowContent() {
  useRenderWatch('ChatWindowPage')
  const preview = usePagePreview()
  const { roomId = '' } = useParams()
  const titleId = useId()
  const { profile, session } = useAuth()
  const enabled = profile?.status === 'active'
  useChatRealtime(enabled)
  const roomsQuery = useChatRooms(enabled)
  const rooms = roomsQuery.data ?? emptyList<ChatRoom>()
  const room = rooms.find((item) => item.id === roomId) ?? null
  const userId = profile?.id ?? ''
  const sending = useChatSending(userId)
  const [info, setInfo] = useState(false)
  const uploading = sending.uploads.some((item) => item.roomId === roomId && !item.error)

  useBrowserTabIdentity(
    session?.user.id === profile?.id && !preview?.active ? profile?.id : undefined,
    browserUnreadCount([], rooms),
    room ? `${room.title} · 채팅` : '채팅',
  )

  useEffect(() => {
    if (!uploading) return
    function onBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [uploading])

  const roomsError =
    roomsQuery.error instanceof Error
      ? roomsQuery.error.message
      : roomsQuery.error
        ? '채팅방을 불러오지 못했습니다.'
        : null

  if (!profile) return null

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-card">
      {enabled && !room && <WorkspaceQueryFeedback queries={[roomsQuery]} loadingMessage="채팅방을 불러오는 중입니다." errorMessage="채팅방을 불러오지 못했습니다." />}
      {roomsQuery.isLoading ? (
        <p className="px-4 py-10 text-center text-sm text-muted-foreground">
          대화를 불러오는 중입니다.
        </p>
      ) : roomsError ? (
        <p className="px-4 py-10 text-center text-sm text-danger">{roomsError}</p>
      ) : !room ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <p className="text-sm text-muted-foreground">
            이 채팅방에 참여하고 있지 않습니다.
          </p>
          <Button type="button" size="sm" variant="outline" onClick={() => window.close()}>
            창 닫기
          </Button>
        </div>
      ) : info ? (
        <ChatRoomInfoView
          room={room}
          titleId={titleId}
          onBack={() => setInfo(false)}
          onLeft={() => window.close()}
        />
      ) : (
        <>
          {sending.actionError ? (
            <p className="shrink-0 px-3 pt-2 text-xs text-danger">{sending.actionError}</p>
          ) : null}
          <ChatThread
            room={room}
            roomId={room.id}
            title={room.title}
            userId={userId}
            myName={profile.displayName?.trim() || '나'}
            isManager={preview?.facts?.chatRole ? preview.facts.chatRole !== 'employee' : hasPermission(profile, 'chat.moderate', 'chat_room', room.id)}
            outgoing={sending.outgoing}
            titleId={titleId}
            onOpenInfo={() => setInfo(true)}
            onSend={(body, replyTo) => sending.send(room.id, body, replyTo)}
            onFiles={(files) => sending.sendFiles(room.id, files)}
            uploads={sending.uploads.filter((item) => item.roomId === room.id)}
            onRetry={sending.retry}
            onDelete={(messageId) => void sending.remove(room.id, messageId)}
            onAck={sending.ack}
            sendFeedback={sending.sendFeedback}
          />
        </>
      )}
    </div>
  )
}

import { WorkspaceFeedback } from '@/components/layout/WorkspaceFeedback'
import { DepartmentWorkBoard } from './DepartmentWorkBoard'
import { WorkRequestCancellation } from './WorkRequestCancellation'
import { useWorkRequests } from './use-work-requests'
import { useFeedbackRead } from './use-feedback-read'
import {
  Fragment,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type ClipboardEvent,
  type CSSProperties,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import {
  Link,
  Navigate,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router-dom'
import {
  AlertCircle,
  ArrowLeft,
  BriefcaseBusiness,
  CheckCircle2,
  ClipboardPlus,
  Clock3,
  Download,
  Eye,
  Inbox,
  Paperclip,
  Pencil,
  Pin,
  Plus,
  Send,
  Trash2,
  Users,
  X,
} from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { useWorkspaceTabActivity } from '@/components/layout/workspace-tab-activity'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Input, Select } from '@/components/ui/input'
import { useWorkRequestSettings } from '@/lib/supabase/work-request-settings'
import { changeVisualWorkFinalApproval } from '@/lib/supabase/work-requests'
import { startWorkflow } from '@/lib/diagnostics/workflow-trace'
import { DEFAULT_VISUAL_CATEGORIES, type VisualCategory, type VisualRequestValues } from './visual-request-config'
import { WorkRequestCategoryAssignments } from './WorkRequestCategoryAssignments'
import { VisualWorkRequestDrawer } from './VisualWorkRequestDrawer'
import { openVisualAttachmentPreview } from './VisualAttachmentPreview'
import { VisualWorkStatusPill } from './VisualWorkStatusPill'
import { visualWorkStatusesForRequest } from './visual-work-status'
import { VisualWorkflowNotificationList } from '@/features/settings/MyHomeNotificationList'
import { useReadVisualWorkflowNotices } from './use-visual-workflow-notices'
import { VisualFinalApprovalPanel } from './VisualFinalApprovalPanel'
import { visualFinalApprover, visualFinalPending, workRequestStatusMeta, type VisualFinalAction } from './visual-final-approval'
import { downloadVisualWorkFile, replaceVisualWorkDate, visualWorkDate, visualWorkDetail } from './visual-work-detail'
import { useAuth } from '@/lib/supabase/auth'
import { useDepartmentDisplayNameResolver } from '@/lib/company/use-department-display-name'
import { listBrandDirectory } from '@/lib/supabase/profiles'
import { useRenderWatch } from '@/lib/diagnostics'
import { cn, emptyList } from '@/lib/utils'
import {
  departmentDisplayName,
  isWorkRequestDepartmentMember,
  isWorkRequestOwner,
  resolveWorkRequestViewRole,
  WORK_REQUEST_CONFIG,
  type WorkRequestOwner,
} from './work-request-form-config'
import { WorkRequestAcceptDialog } from './WorkRequestAcceptDialog'
import { WorkRequestCompletedPanel } from './WorkRequestCompletedPanel'
import { WorkRequestChat } from './WorkRequestChat'
import { WorkRequestScratchTodos } from './WorkRequestScratchTodos'
import { WorkRequestTeamBoard } from './WorkRequestTeamBoard'
import {
  setVisualSection,
  splitVisualSections,
  visualSectionId,
  visualSectionTitle,
  type VisualSectionId,
} from './visual-request-sections'
import { VisualQuestionAnswer, type VisualAnswerEditorOptions } from './VisualQuestionAnswer'
import { replaceVisualQuestionMedia, splitVisualQuestionContent } from './visual-question-content'
import {
  compareRequestsByDeadline,
  dateFromToday,
  deadlineLabel,
  currentWorkElapsedMs,
  flushWorkTime,
  formatCompactDate,
  formatDate,
  formatDateTime,
  formatSlashDate,
  formatWorkDuration,
  requestPlannedRange,
  startWorkTime,
  workTimeKey,
} from './work-request-schedule'
import {
  DEFAULT_IMAGE_WIDTH_PERCENT,
  IMAGE_BASE_WIDTH_PX,
  LOCAL_CURRENT_DEPARTMENT,
  PRIORITY_META,
  REQUESTER_CHAT_ROOM,
  hasRequestBody,
  isClosedStatus,
  canEditWorkRequestContent,
  isCompletionPending,
  nextCompletionStatus,
  needsLeadCompletionReview,
  brandLabelForRequest,
  isBrandUndecided,
  personLabel,
  visibleChatRooms,
  type ContentBlock,
  type FileContentBlock,
  type FormErrors,
  type FormValues,
  type ImageContentBlock,
  type ImageWrap,
  type ReferenceFile,
  type RequestStatus,
  type TextContentBlock,
  type WorkListSection,
  type WorkRequestMessage,
  type WorkRequestRecord,
} from './work-request-types'
import {
  dropWorkRequestDraft,
  isWorkRequestDraftDirty,
  resolveWorkRequestView,
  shouldListenWorkRequestEscape,
  switchWorkRequestDraft,
  workRequestDraftKey,
  workRequestNavigation,
  workRequestRecoverySearch,
  workRequestScreenKey,
  type WorkRequestAccess,
  type WorkRequestNavAction,
} from './work-request-navigation'

function makeBlockId(): string {
  return `blk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}

function emptyTextBlock(text = ''): TextContentBlock {
  return { id: makeBlockId(), type: 'text', text }
}

function createEmptyValues(): FormValues {
  return {
    title: '',
    requester: '',
    requesterPosition: '',
    dueDate: '',
    referenceFiles: [],
    blocks: [emptyTextBlock()],
  }
}

function formatFileSize(size: number): string {
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`
  return `${(size / (1024 * 1024)).toFixed(1)} MB`
}

function fileFormatLabel(file: File): string {
  const ext = file.name.includes('.')
    ? file.name.split('.').pop()?.toUpperCase()
    : ''
  if (ext && ext !== file.name.toUpperCase()) return ext
  if (file.type.includes('pdf')) return 'PDF'
  if (file.type.startsWith('video/')) return 'VIDEO'
  if (file.type.startsWith('audio/')) return 'AUDIO'
  if (file.type.includes('zip') || file.type.includes('compressed')) return 'ZIP'
  return 'FILE'
}

function isImageFile(file: File): boolean {
  if (file.type.startsWith('image/')) return true
  return /\.(avif|bmp|gif|jpe?g|png|svg|webp)$/i.test(file.name)
}

function sameStoredFile(left: File, right: File) {
  return (
    left.name === right.name &&
    left.size === right.size &&
    left.lastModified === right.lastModified
  )
}

function blockHasFile(blocks: ContentBlock[], file: File) {
  return blocks.some(
    (block) => block.type !== 'text' && sameStoredFile(block.file, file),
  )
}

function ImagePreview({
  file,
  className,
  style,
  onError,
}: {
  file: File
  className?: string
  style?: CSSProperties
  onError?: () => void
}) {
  const [url, setUrl] = useState<string | null>(null)

  useEffect(() => {
    const next = URL.createObjectURL(file)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [file])

  if (!url) {
    return (
      <div className="flex h-40 items-center justify-center bg-muted text-xs text-muted-foreground">
        이미지를 불러오는 중...
      </div>
    )
  }

  return (
    <img
      src={url}
      alt={file.name}
      draggable={false}
      className={className}
      style={style}
      onError={onError}
      onDragStart={(event) => {
        event.preventDefault()
        event.stopPropagation()
      }}
    />
  )
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

type WrapLayout = 'around' | 'stack'

function wrapLayoutOf(wrap: ImageWrap): WrapLayout {
  return wrap === 'none' ? 'stack' : 'around'
}

function ImageWrapIcon({
  variant,
  active,
}: {
  variant: WrapLayout
  active?: boolean
}) {
  const line = active ? '#6b7280' : '#9ca3af'
  const image = '#3b82f6'
  return (
    <svg viewBox="0 0 32 32" className="size-8" aria-hidden>
      <rect
        x="0.75"
        y="0.75"
        width="30.5"
        height="30.5"
        rx="5"
        fill={active ? '#eef0f3' : '#ffffff'}
        stroke={active ? '#c5c9d0' : '#d4d7de'}
      />
      {variant === 'around' ? (
        <>
          <rect x="4" y="4.5" width="24" height="1.6" rx="0.6" fill={line} />
          <rect x="4" y="7.6" width="24" height="1.6" rx="0.6" fill={line} />
          <rect x="4" y="12" width="6.5" height="1.6" rx="0.6" fill={line} />
          <rect x="4" y="15.2" width="6.5" height="1.6" rx="0.6" fill={line} />
          <rect x="4" y="18.4" width="6.5" height="1.6" rx="0.6" fill={line} />
          <rect x="21.5" y="12" width="6.5" height="1.6" rx="0.6" fill={line} />
          <rect x="21.5" y="15.2" width="6.5" height="1.6" rx="0.6" fill={line} />
          <rect x="21.5" y="18.4" width="6.5" height="1.6" rx="0.6" fill={line} />
          <rect x="4" y="22.8" width="24" height="1.6" rx="0.6" fill={line} />
          <rect x="4" y="25.9" width="24" height="1.6" rx="0.6" fill={line} />
          <rect x="12" y="11.2" width="8" height="8.4" rx="1.4" fill={image} />
        </>
      ) : (
        <>
          <rect x="4" y="4.5" width="24" height="1.6" rx="0.6" fill={line} />
          <rect x="4" y="7.6" width="24" height="1.6" rx="0.6" fill={line} />
          <rect x="12" y="11.2" width="8" height="8.4" rx="1.4" fill={image} />
          <rect x="4" y="22.8" width="24" height="1.6" rx="0.6" fill={line} />
          <rect x="4" y="25.9" width="24" height="1.6" rx="0.6" fill={line} />
        </>
      )}
    </svg>
  )
}

function normalizeEditableText(text: string) {
  return text.replace(/\r\n/g, '\n').replace(/\u00a0/g, ' ').replace(/^\n$/, '')
}

function caretFromPoint(clientX: number, clientY: number) {
  const doc = document as Document & {
    caretRangeFromPoint?: (x: number, y: number) => Range | null
    caretPositionFromPoint?: (
      x: number,
      y: number,
    ) => { offsetNode: Node; offset: number } | null
  }
  if (typeof doc.caretRangeFromPoint === 'function') {
    const range = doc.caretRangeFromPoint(clientX, clientY)
    if (!range) return null
    return { node: range.startContainer, offset: range.startOffset }
  }
  const position = doc.caretPositionFromPoint?.(clientX, clientY)
  if (!position) return null
  return { node: position.offsetNode, offset: position.offset }
}

function textOffsetInElement(element: HTMLElement, node: Node, offset: number) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  let index = 0
  let current = walker.nextNode()
  while (current) {
    const length = current.textContent?.length ?? 0
    if (current === node) return index + offset
    index += length
    current = walker.nextNode()
  }
  if (node === element) return Math.min(offset, index)
  return index
}

function isCaretAtStart(element: HTMLElement) {
  const selection = window.getSelection()
  if (!selection || selection.rangeCount === 0 || !selection.isCollapsed) return false
  if (!element.contains(selection.anchorNode)) return false
  const range = selection.getRangeAt(0)
  const before = range.cloneRange()
  before.selectNodeContents(element)
  before.setEnd(range.startContainer, range.startOffset)
  return before.toString().length === 0
}

function getEditableSelectionOffsets(element: HTMLElement) {
  const selection = window.getSelection()
  const length = normalizeEditableText(element.innerText).length
  if (!selection || selection.rangeCount === 0 || !element.contains(selection.anchorNode)) {
    return { start: length, end: length }
  }
  const range = selection.getRangeAt(0)
  const start = textOffsetInElement(element, range.startContainer, range.startOffset)
  const end = textOffsetInElement(element, range.endContainer, range.endOffset)
  return { start: Math.min(start, end), end: Math.max(start, end) }
}

type FlowPart = {
  type: 'flow'
  text: TextContentBlock
  images: ImageContentBlock[]
}

type FilePart = {
  type: 'file'
  file: FileContentBlock
}

type BodyPart = FlowPart | FilePart

function joinPlainText(left: string, right: string) {
  if (!left) return right
  if (!right) return left
  return `${left}\n${right}`
}

function splitBodyParts(blocks: ContentBlock[], editableTail?: TextContentBlock): BodyPart[] {
  const parts: BodyPart[] = []
  let pendingText: TextContentBlock | undefined
  let pendingImages: ImageContentBlock[] = []

  const flushFlow = () => {
    if (!pendingText && pendingImages.length === 0) return
    parts.push({
      type: 'flow',
      text: pendingText ?? emptyTextBlock(),
      images: pendingImages.map((image) => ({
        ...image,
        offsetY: image.offsetY ?? 0,
      })),
    })
    pendingText = undefined
    pendingImages = []
  }

  for (const block of blocks) {
    if (block.type === 'file') {
      flushFlow()
      parts.push({ type: 'file', file: block })
      continue
    }
    if (block.type === 'text') {
      pendingText = pendingText
        ? {
            id: pendingText.id,
            type: 'text',
            text: joinPlainText(pendingText.text, block.text),
            ...(!block.text && pendingText.previewHtml !== undefined ? { previewHtml: pendingText.previewHtml } : {}),
          }
        : { ...block }
      continue
    }
    pendingImages.push(block)
  }
  flushFlow()
  if (parts.length === 0 || (editableTail && parts.at(-1)?.type === 'file')) {
    parts.push({ type: 'flow', text: editableTail ?? emptyTextBlock(), images: [] })
  }
  return parts
}

function partsToBlocks(parts: BodyPart[]): ContentBlock[] {
  const next: ContentBlock[] = []
  for (const part of parts) {
    if (part.type === 'file') {
      next.push(part.file)
      continue
    }
    next.push(part.text)
    next.push(...part.images)
  }
  if (next.length === 0 || next[next.length - 1]?.type !== 'text') {
    next.push(emptyTextBlock())
  }
  return next
}

function imageDisplayHeight(image: ImageContentBlock, measured?: number) {
  if (measured && measured > 0) return measured
  if (image.heightPx != null) return image.heightPx
  return 160
}

function imageColumn(image: ImageContentBlock): 'left' | 'right' | 'full' {
  if ((image.wrap ?? 'none') === 'none') return 'full'
  return image.wrap === 'right' ? 'right' : 'left'
}

function flowImageSpacers(
  images: ImageContentBlock[],
  heights: Record<string, number>,
) {
  const columnEnd = { left: 0, right: 0, full: 0 }
  return [...images]
    .sort((left, right) => (left.offsetY ?? 0) - (right.offsetY ?? 0))
    .map((image) => {
      const column = imageColumn(image)
      const blocked =
        column === 'full'
          ? Math.max(columnEnd.left, columnEnd.right, columnEnd.full)
          : Math.max(columnEnd[column], columnEnd.full)
      const offsetY = Math.max(0, image.offsetY ?? 0)
      const spacer = Math.max(0, offsetY - blocked)
      const startY = blocked + spacer
      const height = imageDisplayHeight(image, heights[image.id])
      if (column === 'full') {
        columnEnd.left = startY + height
        columnEnd.right = startY + height
        columnEnd.full = startY + height
      } else {
        columnEnd[column] = startY + height
      }
      return { image, column, spacer }
    })
}

function createImageBlocks(files: File[], offsetY: number): ImageContentBlock[] {
  return files.filter(isImageFile).map((file) => ({
    id: makeBlockId(),
    type: 'image' as const,
    file,
    caption: '',
    widthPercent: DEFAULT_IMAGE_WIDTH_PERCENT,
    offsetY,
    wrap: 'none' as const,
  }))
}

function appendFilesToBlocks(
  blocks: ContentBlock[],
  files: File[],
  endOffsetY: number,
): ContentBlock[] {
  // 파일 선택은 본문 맨 끝이다. 고른 순서를 유지하고, 마지막 글 뒤에 붙인다.
  // 일반 파일 뒤의 빈 텍스트는 partsToBlocks가 이어서 쓸 칸으로 남긴다.
  if (files.length === 0) return blocks

  const next: BodyPart[] = splitBodyParts(blocks).map((part) =>
    part.type === 'file' ? part : { ...part, images: [...part.images] },
  )

  let tail: FlowPart | undefined
  const lastPart = next[next.length - 1]
  if (
    next.length > 1 &&
    lastPart?.type === 'flow' &&
    lastPart.text.text.length === 0 &&
    lastPart.images.length === 0
  ) {
    tail = lastPart
    next.pop()
  }

  const anchor = next[next.length - 1]
  let pendingFiles: File[] = []
  const appended: BodyPart[] = []

  const flushPending = () => {
    if (pendingFiles.length === 0) return
    const batch = pendingFiles
    pendingFiles = []
    const flowAnchor = appended.length === 0 && anchor?.type === 'flow' ? anchor : undefined
    const placeAtTop =
      flowAnchor != null &&
      flowAnchor.text.text.length === 0 &&
      flowAnchor.images.length === 0
    const images = createImageBlocks(
      batch,
      placeAtTop ? 0 : flowAnchor ? Math.max(0, endOffsetY) : 0,
    )
    if (images.length !== batch.length) {
      console.warn('[work-request] 일부 이미지 파일을 요청 내용에 넣지 못했습니다.', {
        fileNames: batch.map((file) => file.name),
        created: images.length,
      })
    }
    if (images.length === 0) return
    if (flowAnchor) {
      flowAnchor.images = [...flowAnchor.images, ...images]
      return
    }
    appended.push({ type: 'flow', text: emptyTextBlock(), images })
  }

  for (const file of files) {
    if (isImageFile(file)) {
      pendingFiles.push(file)
      continue
    }
    flushPending()
    appended.push({
      type: 'file',
      file: { id: makeBlockId(), type: 'file', file },
    })
  }
  flushPending()

  const anchorIsEmpty =
    anchor?.type === 'flow' &&
    anchor.text.text.length === 0 &&
    anchor.images.length === 0
  if (anchorIsEmpty && appended.length > 0 && next[next.length - 1] === anchor) {
    next.pop()
    next.push(...appended, anchor)
  } else {
    next.push(...appended)
    if (tail) next.push(tail)
  }

  return partsToBlocks(next)
}

type ResizeHandle = 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'e' | 'w'

const IMAGE_RESIZE_HANDLES: {
  id: ResizeHandle
  label: string
  position: string
  cursor: string
  kind: 'corner' | 'ns' | 'ew'
}[] = [
  {
    id: 'nw',
    label: '왼쪽 위, 비율 유지',
    position: 'left-0 top-0 -translate-x-1/2 -translate-y-1/2',
    cursor: 'cursor-nwse-resize',
    kind: 'corner',
  },
  {
    id: 'ne',
    label: '오른쪽 위, 비율 유지',
    position: 'right-0 top-0 translate-x-1/2 -translate-y-1/2',
    cursor: 'cursor-nesw-resize',
    kind: 'corner',
  },
  {
    id: 'sw',
    label: '왼쪽 아래, 비율 유지',
    position: 'bottom-0 left-0 -translate-x-1/2 translate-y-1/2',
    cursor: 'cursor-nesw-resize',
    kind: 'corner',
  },
  {
    id: 'se',
    label: '오른쪽 아래, 비율 유지',
    position: 'bottom-0 right-0 translate-x-1/2 translate-y-1/2',
    cursor: 'cursor-nwse-resize',
    kind: 'corner',
  },
  {
    id: 'n',
    label: '높이만 조절',
    position: 'left-1/2 top-0 -translate-x-1/2 -translate-y-1/2',
    cursor: 'cursor-ns-resize',
    kind: 'ns',
  },
  {
    id: 's',
    label: '높이만 조절',
    position: 'bottom-0 left-1/2 -translate-x-1/2 translate-y-1/2',
    cursor: 'cursor-ns-resize',
    kind: 'ns',
  },
  {
    id: 'e',
    label: '너비만 조절',
    position: 'right-0 top-1/2 translate-x-1/2 -translate-y-1/2',
    cursor: 'cursor-ew-resize',
    kind: 'ew',
  },
  {
    id: 'w',
    label: '너비만 조절',
    position: 'left-0 top-1/2 -translate-x-1/2 -translate-y-1/2',
    cursor: 'cursor-ew-resize',
    kind: 'ew',
  },
]

const MIN_IMAGE_WIDTH = 15
const MIN_IMAGE_HEIGHT = 40
const MAX_IMAGE_HEIGHT = 2400

function imageWidthPx(widthPercent: number): number {
  return (IMAGE_BASE_WIDTH_PX * widthPercent) / 100
}

function pxToImageWidthPercent(px: number): number {
  return (px * 100) / IMAGE_BASE_WIDTH_PX
}

function ResizableImage({
  file,
  widthPercent,
  heightPx,
  wrap = 'none',
  fillParent,
  onSizeChange,
  onWrapChange,
  onMoveStart,
  onHeightChange,
  isMoving,
  onRemove,
  downloadable = false,
  removeLabel = '이미지 삭제',
}: {
  file: File
  widthPercent: number
  heightPx?: number
  wrap?: ImageWrap
  fillParent?: boolean
  onSizeChange?: (size: { widthPercent: number; heightPx?: number }) => void
  onWrapChange?: (wrap: ImageWrap) => void
  onMoveStart?: (event: PointerEvent<HTMLDivElement>) => void
  onHeightChange?: (height: number) => void
  isMoving?: boolean
  onRemove?: () => void
  downloadable?: boolean
  removeLabel?: string
}) {
  const boxRef = useRef<HTMLDivElement>(null)
  const drag = useRef<{
    handle: ResizeHandle
    startX: number
    startY: number
    startWidth: number
    startHeight: number
    maxWidth: number
    lockHeight: boolean
  } | null>(null)
  const [failed, setFailed] = useState(false)
  const wrapped = wrap !== 'none'
  const width = Math.max(
    MIN_IMAGE_WIDTH,
    widthPercent || (wrapped ? 40 : DEFAULT_IMAGE_WIDTH_PERCENT),
  )
  const lockedHeight = heightPx != null ? clamp(heightPx, MIN_IMAGE_HEIGHT, MAX_IMAGE_HEIGHT) : undefined

  useEffect(() => {
    const box = boxRef.current
    if (!box || !onHeightChange) return
    const notify = () => onHeightChange(Math.round(box.getBoundingClientRect().height))
    notify()
    const observer = new ResizeObserver(notify)
    observer.observe(box)
    return () => observer.disconnect()
  }, [onHeightChange, lockedHeight, width, failed])

  function handleImageError() {
    console.warn('[work-request] 브라우저가 표시하지 못한 이미지를 일반 파일로 표시합니다.', {
      fileName: file.name,
      format: fileFormatLabel(file),
      mimeType: file.type || '(없음)',
    })
    setFailed(true)
  }

  function applyResize(event: PointerEvent<HTMLButtonElement>) {
    const current = drag.current
    if (!current || !onSizeChange) return

    const dx = event.clientX - current.startX
    const dy = event.clientY - current.startY
    const signX = current.handle.includes('e') ? 1 : current.handle.includes('w') ? -1 : 0
    const signY = current.handle.includes('s') ? 1 : current.handle.includes('n') ? -1 : 0
    const isCorner = current.handle === 'nw' || current.handle === 'ne' || current.handle === 'sw' || current.handle === 'se'

    if (isCorner) {
      const scaleX = (current.startWidth + signX * pxToImageWidthPercent(dx)) / current.startWidth
      const scaleY = (current.startHeight + signY * dy) / current.startHeight
      const rawScale = Math.abs(dx) >= Math.abs(dy) ? scaleX : scaleY
      let minScale = MIN_IMAGE_WIDTH / current.startWidth
      let maxScale = current.maxWidth / current.startWidth
      if (current.lockHeight) {
        minScale = Math.max(minScale, MIN_IMAGE_HEIGHT / current.startHeight)
        maxScale = Math.min(maxScale, MAX_IMAGE_HEIGHT / current.startHeight)
      }
      // 너비·높이 한도를 모두 반영한 배율 하나로 두 치수를 계산해 비율을 유지한다.
      const scale = Math.min(Math.max(rawScale, minScale), maxScale)
      const nextWidth = Math.min(
        Math.round(current.startWidth * scale),
        Math.max(MIN_IMAGE_WIDTH, Math.floor(current.maxWidth)),
      )
      if (current.lockHeight) {
        onSizeChange({
          widthPercent: nextWidth,
          heightPx: Math.round(current.startHeight * (nextWidth / current.startWidth)),
        })
        return
      }
      onSizeChange({ widthPercent: nextWidth })
      return
    }

    if (current.handle === 'e' || current.handle === 'w') {
      onSizeChange({
        widthPercent: Math.round(
          clamp(
            current.startWidth + signX * pxToImageWidthPercent(dx),
            MIN_IMAGE_WIDTH,
            current.maxWidth,
          ),
        ),
        heightPx: Math.round(current.startHeight),
      })
      return
    }

    onSizeChange({
      widthPercent: Math.round(current.startWidth),
      heightPx: Math.round(clamp(current.startHeight + signY * dy, MIN_IMAGE_HEIGHT, MAX_IMAGE_HEIGHT)),
    })
  }

  function startResize(handle: ResizeHandle, event: PointerEvent<HTMLButtonElement>) {
    const box = boxRef.current
    if (!box || !onSizeChange) return
    event.preventDefault()
    event.stopPropagation()
    const boxRect = box.getBoundingClientRect()
    const frame = box.closest('[data-flow-frame]')
    const frameWidth = Math.max(frame?.getBoundingClientRect().width ?? boxRect.width, 1)
    const displayScale = Math.min(1, boxRect.width / imageWidthPx(width))
    drag.current = {
      handle,
      startX: event.clientX,
      startY: event.clientY,
      // 영역 폭(max-width 100%)에 눌려 작게 보이는 경우에도 보이는 크기에서 조절을 시작한다.
      startWidth: Math.max(MIN_IMAGE_WIDTH, pxToImageWidthPercent(boxRect.width)),
      startHeight: lockedHeight != null ? lockedHeight * displayScale : boxRect.height,
      maxWidth: Math.max(MIN_IMAGE_WIDTH, pxToImageWidthPercent(frameWidth)),
      lockHeight: lockedHeight != null,
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const layout = wrapLayoutOf(wrap)

  const image = <ImagePreview
    file={file}
    className={cn('block h-auto w-full rounded-md bg-muted/30', lockedHeight ? 'object-fill' : 'object-contain')}
    style={lockedHeight ? { aspectRatio: `${imageWidthPx(width)} / ${lockedHeight}` } : undefined}
    onError={handleImageError}
  />

  if (failed) {
    return (
      <div ref={boxRef} className="flow-root">
        <FileAttachmentCard file={file} onRemove={onRemove} downloadable={downloadable} />
      </div>
    )
  }

  return (
    <div
      ref={boxRef}
      className={cn(
        'group relative',
        onMoveStart && 'cursor-grab',
        isMoving && 'cursor-grabbing opacity-40',
      )}
      style={
        fillParent
          ? { width: '100%' }
          : { width: `${imageWidthPx(width)}px`, maxWidth: '100%' }
      }
      onPointerDown={(event) => {
        if (!onMoveStart) return
        if ((event.target as HTMLElement).closest('button')) return
        event.preventDefault()
        onMoveStart(event)
      }}
    >
        {downloadable ? <VisualAttachmentTrigger file={file} className="block w-full rounded-md text-left">{image}</VisualAttachmentTrigger> : image}
        {downloadable && <Button type="button" variant="outline" size="icon"
          aria-label={`${file.name} 다운로드`} title={`${file.name} 다운로드`}
          className="absolute right-2 top-2 size-9 bg-card/95 text-muted-foreground shadow-none"
          onClick={() => downloadVisualWorkFile(file, file.name)}>
          <Download className="size-4" />
        </Button>}
        {onSizeChange || onWrapChange ? (
          <>
            <div className="pointer-events-none absolute inset-0 rounded-md ring-1 ring-border/70 ring-inset" />
            <span className="absolute left-2 top-2 rounded bg-black/55 px-1.5 py-0.5 text-[10px] text-white opacity-0 group-hover:opacity-100">
              {width}%
              {lockedHeight ? ` · ${lockedHeight}px` : ''}
            </span>
            {onWrapChange ? (
              <div className="absolute left-2 top-8 flex gap-1 opacity-0 group-hover:opacity-100">
                <button
                  type="button"
                  title="글이 이미지 옆을 감싸게"
                  aria-label="글이 이미지 옆을 감싸게"
                  className="rounded-md shadow-sm"
                  onClick={() => onWrapChange(wrap === 'right' ? 'right' : 'left')}
                >
                  <ImageWrapIcon variant="around" active={layout === 'around'} />
                </button>
                <button
                  type="button"
                  title="이미지를 위아래로만 배치"
                  aria-label="이미지를 위아래로만 배치"
                  className="rounded-md shadow-sm"
                  onClick={() => onWrapChange('none')}
                >
                  <ImageWrapIcon variant="stack" active={layout === 'stack'} />
                </button>
              </div>
            ) : null}
            {onSizeChange
              ? IMAGE_RESIZE_HANDLES.map((handle) => (
                  <button
                    key={handle.id}
                    type="button"
                    aria-label={handle.label}
                    className={cn(
                      'absolute z-10 flex items-center justify-center p-1',
                      handle.position,
                      handle.cursor,
                    )}
                    onPointerDown={(event) => startResize(handle.id, event)}
                    onPointerMove={applyResize}
                    onPointerUp={() => {
                      drag.current = null
                    }}
                    onPointerCancel={() => {
                      drag.current = null
                    }}
                  >
                    <span
                      className={cn(
                        'border border-white bg-primary shadow-sm',
                        handle.kind === 'corner' && 'size-1.5 rounded-[1px]',
                        handle.kind === 'ns' && 'h-0.5 w-3.5 rounded-full',
                        handle.kind === 'ew' && 'h-3.5 w-0.5 rounded-full',
                      )}
                    />
                  </button>
                ))
              : null}
          </>
        ) : null}
        {onRemove ? (
          <Button
            type="button"
            variant="secondary"
            size="icon"
            className="absolute right-2 top-2 opacity-0 shadow-sm group-hover:opacity-100"
            aria-label={removeLabel}
            onClick={onRemove}
          >
            <Trash2 className="size-4" />
          </Button>
        ) : null}
    </div>
  )
}

function VisualAttachmentTrigger({ file, children, className }: { file: File; children: ReactNode; className: string }) {
  const [error, setError] = useState(false)
  return <>
    <button type="button" className={className} aria-label={`${file.name} 미리보기`} onClick={() => {
      setError(false)
      void openVisualAttachmentPreview(file, () => file).catch(() => setError(true))
    }}>{children}</button>
    {error && <p role="alert" className="text-xs text-danger">미리보기를 열지 못했습니다.</p>}
  </>
}

function FileAttachmentCard({
  file,
  onRemove,
  downloadable = false,
}: {
  file: File
  onRemove?: () => void
  downloadable?: boolean
}) {
  if (downloadable) return (
    <div className="grid min-h-12 min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-md border border-border bg-background/70 px-2 py-1">
      <VisualAttachmentTrigger file={file} className="min-w-0 wrap-anywhere rounded px-2 py-2 text-left text-sm hover:bg-muted">{file.name}</VisualAttachmentTrigger>
      <Button type="button" size="icon" variant="ghost" aria-label={`${file.name} 다운로드`}
        onClick={() => downloadVisualWorkFile(file, file.name)}><Download className="size-5 text-muted-foreground" /></Button>
    </div>
  )
  const format = fileFormatLabel(file)

  return (
    <div className="my-3 flex max-w-md items-center gap-3 rounded-lg border border-border bg-muted/30 px-3 py-3">
      <div className="flex size-11 shrink-0 items-center justify-center rounded-md bg-background text-[10px] font-semibold tracking-wide text-muted-foreground">
        {format}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{file.name}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {format} · {formatFileSize(file.size)}
        </p>
      </div>
      {onRemove ? (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={`${file.name} 제거`}
          onClick={onRemove}
        >
          <Trash2 className="size-4" />
        </Button>
      ) : null}
    </div>
  )
}

function ReferenceFilesField({
  files,
  contentBlocks,
  onChange,
  onAddFiles,
}: {
  files: ReferenceFile[]
  contentBlocks: ContentBlock[]
  onChange: (files: ReferenceFile[]) => void
  onAddFiles: (files: File[]) => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const hasVisibleReference = files.some((item) => !blockHasFile(contentBlocks, item.file))

  function addFiles(list: FileList | File[] | null) {
    if (!list) return
    const incoming = Array.from(list)
    if (incoming.length === 0) return
    // 기존 참고 파일과 같다는 이유만으로 건너뛰지 않는다. 다시 고르면 요청 내용 끝에 붙인다.
    // next는 이번 선택 안의 중복만 기억하고, 이미 본문에 있는 파일은 아래에서 뺀다.
    const next: ReferenceFile[] = []
    const added: File[] = []
    for (const file of incoming) {
      const exists =
        next.some(
          ({ file: item }) =>
            item.name === file.name &&
            item.size === file.size &&
            item.lastModified === file.lastModified,
        ) || blockHasFile(contentBlocks, file)
      if (!exists) {
        next.push({ id: makeBlockId(), file, widthPercent: DEFAULT_IMAGE_WIDTH_PERCENT })
        added.push(file)
      }
    }
    if (added.length === 0) return
    onAddFiles(added)
  }

  return (
    <div className="space-y-2">
      {hasVisibleReference ? (
        <div data-flow-frame className="space-y-2">
          {files.map((item) => {
            if (blockHasFile(contentBlocks, item.file)) return null
            const remove = () => onChange(files.filter((file) => file.id !== item.id))
            return isImageFile(item.file) ? (
              <ResizableImage
                key={item.id}
                file={item.file}
                widthPercent={item.widthPercent}
                heightPx={item.heightPx}
                onSizeChange={(size) =>
                  onChange(
                    files.map((file) =>
                      file.id === item.id
                        ? { ...file, widthPercent: size.widthPercent, heightPx: size.heightPx }
                        : file,
                    ),
                  )
                }
                onRemove={remove}
                removeLabel={`${item.file.name} 제거`}
              />
            ) : (
              <FileAttachmentCard key={item.id} file={item.file} onRemove={remove} />
            )
          })}
        </div>
      ) : null}
      <span className="block text-sm font-medium">참고 파일 추가</span>
      <div
        className="rounded-lg border border-dashed border-border bg-muted/20 px-4 py-6 text-center"
        onDragOver={(event) => {
          event.preventDefault()
          event.stopPropagation()
        }}
        onDrop={(event) => {
          event.preventDefault()
          event.stopPropagation()
          addFiles(event.dataTransfer.files)
        }}
      >
        <Paperclip className="mx-auto size-5 text-muted-foreground" />
        <p className="mt-2 text-sm text-muted-foreground">
          파일을 끌어다 놓거나 버튼을 눌러 첨부하세요.
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mt-3"
          onClick={() => inputRef.current?.click()}
        >
          파일 선택
        </Button>
        <input
          ref={inputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(event) => {
            addFiles(event.target.files)
            event.target.value = ''
          }}
        />
      </div>
    </div>
  )
}

type EditableTextOptions = {
  label: string
  descriptionId?: string
  required?: boolean
  singleLine?: boolean
}

function AutoGrowEditable({
  textId,
  value,
  previewHtml,
  richPreview,
  placeholder,
  className,
  textOptions,
  onChange,
  onPasteFiles,
  onBackspaceEmpty,
}: {
  textId: string
  value: string
  previewHtml?: string
  richPreview?: boolean
  placeholder?: string
  className?: string
  textOptions?: EditableTextOptions
  onChange: (text: string, previewHtml?: string) => void
  onPasteFiles?: (event: ClipboardEvent<HTMLDivElement>) => void
  onBackspaceEmpty?: (event: KeyboardEvent<HTMLDivElement>) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const questionAnswer = textOptions?.required !== undefined

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const focused = document.activeElement === el
    if (focused && !questionAnswer) return
    if (richPreview && previewHtml !== undefined) {
      // Only the local preview editor supplies this markup. Paste accepts plain text.
      if (el.innerHTML !== previewHtml) el.innerHTML = previewHtml
      return
    }
    if (normalizeEditableText(el.innerText) !== value) {
      el.textContent = value
      if (focused) {
        const range = document.createRange()
        range.selectNodeContents(el)
        range.collapse(false)
        const selection = window.getSelection()
        selection?.removeAllRanges()
        selection?.addRange(range)
      }
    }
  }, [value, previewHtml, richPreview, questionAnswer])

  return (
    <div
      ref={ref}
      data-text-id={textId}
      role="textbox"
      aria-label={textOptions?.label}
      aria-describedby={textOptions?.descriptionId}
      aria-required={textOptions?.required}
      aria-multiline={!textOptions?.singleLine}
      contentEditable
      suppressContentEditableWarning
      data-placeholder={placeholder}
      className={cn(
        'min-h-7 w-full text-sm leading-7 outline-none empty:before:text-muted-foreground empty:before:content-[attr(data-placeholder)]',
        questionAnswer && 'rounded-sm focus-visible:ring-1 focus-visible:ring-ring/25',
        className,
      )}
      onInput={(event) => {
        const el = event.currentTarget
        onChange(normalizeEditableText(el.innerText), richPreview ? el.innerHTML : undefined)
      }}
      onPaste={(event) => {
        if (event.clipboardData.files.length > 0) {
          onPasteFiles?.(event)
          return
        }
        event.preventDefault()
        const text = event.clipboardData.getData('text/plain')
        document.execCommand('insertText', false, textOptions?.singleLine ? text.replace(/[\r\n]+/g, ' ') : text)
      }}
      onKeyDown={(event) => {
        if (questionAnswer && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
          event.preventDefault()
          const selection = window.getSelection()
          if (selection) {
            const range = document.createRange()
            range.selectNodeContents(event.currentTarget)
            selection.removeAllRanges()
            selection.addRange(range)
          }
          return
        }
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
          event.preventDefault()
          if (!textOptions?.singleLine) document.execCommand('insertText', false, '\n')
          return
        }
        if (
          event.key === 'Backspace' &&
          !value &&
          isCaretAtStart(event.currentTarget)
        ) {
          onBackspaceEmpty?.(event)
        }
      }}
    />
  )
}

type ImageDropTarget = {
  flowIndex: number
  offsetY: number
  textOffset: number
  xRatio: number
  lineTop: number
  lineLeft: number
  lineWidth: number
}

function applyImageWrapSize(image: ImageContentBlock, wrap: ImageWrap): ImageContentBlock {
  const tooWideToWrap = imageWidthPx(image.widthPercent) > imageWidthPx(70)
  const nextWidth = wrap !== 'none' && tooWideToWrap ? 40 : image.widthPercent
  const nextHeight =
    image.heightPx != null && nextWidth !== image.widthPercent
      ? Math.round(image.heightPx * (nextWidth / image.widthPercent))
      : image.heightPx
  return {
    ...image,
    wrap,
    widthPercent: nextWidth,
    heightPx: nextHeight,
  }
}

function BodyFlow({
  flowIndex,
  text,
  images,
  placeholder,
  textOptions,
  readOnly,
  visualDetail,
  movingId,
  heights,
  onTextChange,
  richPreview,
  onImageSize,
  onImageWrap,
  onImageHeight,
  onImageRemove,
  onMoveStart,
  onPasteFiles,
  onBackspaceEmpty,
}: {
  flowIndex: number
  text: TextContentBlock
  images: ImageContentBlock[]
  placeholder?: string
  textOptions?: EditableTextOptions
  readOnly?: boolean
  visualDetail?: boolean
  movingId?: string
  heights: Record<string, number>
  onTextChange?: (text: string, previewHtml?: string) => void
  richPreview?: boolean
  onImageSize?: (id: string, size: { widthPercent: number; heightPx?: number }) => void
  onImageWrap?: (id: string, wrap: ImageWrap) => void
  onImageHeight?: (id: string, height: number) => void
  onImageRemove?: (id: string) => void
  onMoveStart?: (id: string, event: PointerEvent<HTMLDivElement>) => void
  onPasteFiles?: (event: ClipboardEvent<HTMLDivElement>) => void
  onBackspaceEmpty?: (event: KeyboardEvent<HTMLDivElement>) => void
}) {
  const [measuredHeights, setMeasuredHeights] = useState<Record<string, number>>({})
  const placed = flowImageSpacers(images, { ...measuredHeights, ...heights })

  return (
    <div data-flow-frame data-flow-index={flowIndex} className="flow-root min-h-7">
      {placed.map(({ image, column, spacer }) => {
        const around = column !== 'full'
        const width = Math.max(
          MIN_IMAGE_WIDTH,
          image.widthPercent || (around ? 40 : DEFAULT_IMAGE_WIDTH_PERCENT),
        )
        return (
          <Fragment key={image.id}>
            <div
              aria-hidden
              className={cn('w-0', column === 'right' ? 'float-right' : 'float-left')}
              style={{ height: spacer }}
            />
            <div
              className={cn(
                'mb-2',
                column === 'right' ? 'float-right clear-right' : 'float-left clear-left',
                column === 'left' && 'mr-4',
                column === 'right' && 'ml-4',
                column === 'full' && 'w-full',
              )}
              style={
                around
                  ? { width: `${imageWidthPx(width)}px`, maxWidth: 'calc(100% - 1rem)' }
                  : undefined
              }
            >
              <ResizableImage
                file={image.file}
                downloadable={visualDetail}
                widthPercent={width}
                heightPx={image.heightPx}
                wrap={image.wrap ?? 'none'}
                fillParent={around}
                isMoving={movingId === image.id}
                onSizeChange={
                  onImageSize ? (size) => onImageSize(image.id, size) : undefined
                }
                onWrapChange={
                  onImageWrap ? (wrap) => onImageWrap(image.id, wrap) : undefined
                }
                onHeightChange={(height) => {
                  setMeasuredHeights((current) =>
                    current[image.id] === height
                      ? current
                      : { ...current, [image.id]: height },
                  )
                  onImageHeight?.(image.id, height)
                }}
                onMoveStart={
                  onMoveStart ? (event) => onMoveStart(image.id, event) : undefined
                }
                onRemove={onImageRemove ? () => onImageRemove(image.id) : undefined}
              />
            </div>
          </Fragment>
        )
      })}
      {readOnly ? (
        richPreview && text.previewHtml !== undefined ? (
          <div className="whitespace-pre-wrap text-sm leading-7" dangerouslySetInnerHTML={{ __html: text.previewHtml }} />
        ) : text.text.trim() ? (
          <p className={cn('whitespace-pre-wrap leading-7', visualDetail ? 'wrap-anywhere text-[15px]' : 'text-sm')}>{text.text}</p>
        ) : null
      ) : (
        <AutoGrowEditable
          textId={text.id}
          value={text.text}
          previewHtml={text.previewHtml}
          richPreview={richPreview}
          placeholder={placeholder}
          textOptions={textOptions}
          onChange={(value, html) => onTextChange?.(value, html)}
          onPasteFiles={onPasteFiles}
          onBackspaceEmpty={onBackspaceEmpty}
        />
      )}
    </div>
  )
}

export function RequestBodyPreview({ blocks, richPreview, visualDetail }: { blocks: ContentBlock[]; richPreview?: boolean; visualDetail?: boolean }) {
  return (
    <div className="space-y-5">
      {splitBodyParts(blocks).map((part, index) => {
        if (part.type === 'file') return <FileAttachmentCard key={part.file.id} file={part.file.file} downloadable={visualDetail} />
        if (visualDetail && !part.text.text.trim() && !part.images.length) return null
        return <BodyFlow key={part.text.id} flowIndex={index} text={part.text} images={part.images}
          readOnly visualDetail={visualDetail} richPreview={richPreview} heights={{}} />
      })}
    </div>
  )
}

export function RequestBodyEditor({
  blocks,
  error,
  placeholder,
  onChange,
  appendFilesRef,
  visualTitle,
  guide,
  richPreview,
  leading,
  visualAnswer,
}: {
  blocks: ContentBlock[]
  error?: string
  placeholder: string
  onChange: (blocks: ContentBlock[]) => void
  appendFilesRef: { current: (files: File[]) => void }
  visualTitle?: string
  guide?: readonly string[]
  richPreview?: boolean
  leading?: ReactNode
  visualAnswer?: VisualAnswerEditorOptions
}) {
  const editorRef = useRef<HTMLDivElement>(null)
  const editableTail = useRef<TextContentBlock>(null)
  const visualFileRef = useRef<HTMLInputElement>(null)
  const blocksRef = useRef(blocks)
  const onChangeRef = useRef(onChange)
  const dropTargetRef = useRef<ImageDropTarget | null>(null)
  const movingRef = useRef<{
    id: string
    startX: number
    startY: number
    x: number
    y: number
    active: boolean
  } | null>(null)
  const [isDraggingFiles, setIsDraggingFiles] = useState(false)
  const [imageHeights, setImageHeights] = useState<Record<string, number>>({})
  const [moving, setMoving] = useState<{
    id: string
    startX: number
    startY: number
    x: number
    y: number
    active: boolean
  } | null>(null)
  const [dropTarget, setDropTarget] = useState<ImageDropTarget | null>(null)

  blocksRef.current = blocks
  onChangeRef.current = onChange
  dropTargetRef.current = dropTarget
  movingRef.current = moving
  appendFilesRef.current = (incoming) => {
    const editor = editorRef.current
    if (!editor) {
      console.warn('[work-request] 요청 내용 편집 영역을 찾지 못해 파일 위치를 측정하지 못했습니다.', {
        fileCount: incoming.length,
      })
    }
    const flows = editor?.querySelectorAll<HTMLElement>('[data-flow-index]')
    const lastFlow = flows && flows.length > 0 ? flows[flows.length - 1] : undefined
    const endOffsetY = lastFlow
      ? Math.max(0, Math.round(lastFlow.getBoundingClientRect().height))
      : 0
    const files = richPreview ? incoming.filter(isImageFile) : incoming
    if (files.length) onChangeRef.current(appendFilesToBlocks(blocksRef.current, files, endOffsetY))
  }

  const compactAnswer = visualAnswer?.singleLine
  const expandedVisualText = Boolean(visualTitle || (visualAnswer && !compactAnswer))
  if (expandedVisualText && !editableTail.current) editableTail.current = emptyTextBlock()
  const parts = currentParts()
  const onlyEmptyText =
    parts.length === 1 &&
    parts[0]?.type === 'flow' &&
    parts[0].images.length === 0 &&
    !parts[0].text.text

  function commit(nextParts: BodyPart[]) {
    onChange(partsToBlocks(nextParts))
  }

  function currentParts() {
    return splitBodyParts(blocksRef.current, expandedVisualText ? editableTail.current ?? undefined : undefined)
  }

  function focusBlankSpace(event: MouseEvent<HTMLDivElement>) {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
    const { currentTarget, target } = event
    if (!(target instanceof HTMLElement)) return
    const frame = target.closest<HTMLElement>('[data-flow-frame]')
    if (target !== currentTarget && target !== frame) return
    const selection = window.getSelection()
    if (selection?.toString()) return
    const editable = frame?.querySelector<HTMLElement>('[data-text-id]')
      ?? Array.from(currentTarget.querySelectorAll<HTMLElement>('[data-text-id]')).at(-1)
    if (!editable) return
    editable.focus({ preventScroll: true })
    const range = document.createRange()
    range.selectNodeContents(editable)
    range.collapse(false)
    selection?.removeAllRanges()
    selection?.addRange(range)
  }

  function updateFlowText(flowIndex: number, text: string, previewHtml?: string) {
    const next = currentParts()
    const part = next[flowIndex]
    if (!part || part.type !== 'flow') return
    next[flowIndex] = { ...part, text: { ...part.text, text, ...(richPreview ? { previewHtml } : {}) } }
    commit(next)
  }

  function updateFlowImages(
    flowIndex: number,
    mutate: (images: ImageContentBlock[]) => ImageContentBlock[],
  ) {
    const next = currentParts()
    const part = next[flowIndex]
    if (!part || part.type !== 'flow') return
    next[flowIndex] = { ...part, images: mutate(part.images) }
    commit(next)
  }

  function insertFilesAtFlow(
    flowIndex: number,
    files: File[],
    offsetY: number,
    textStart: number,
    textEnd: number,
  ) {
    if (files.length === 0) return
    const next = currentParts()
    const part = next[flowIndex]
    if (!part || part.type !== 'flow') return

    const images = createImageBlocks(files, offsetY)
    const attachments = (richPreview ? [] : files)
      .filter((file) => !isImageFile(file))
      .map((file) => ({
        id: makeBlockId(),
        type: 'file' as const,
        file,
      }))

    if (attachments.length === 0) {
      next[flowIndex] = { ...part, images: [...part.images, ...images] }
      commit(next)
      return
    }

    const before = part.text.text.slice(0, textStart)
    const after = part.text.text.slice(textEnd)
    const beforeImages = [...part.images, ...images].filter(
      (image) => (image.offsetY ?? 0) < offsetY,
    )
    const afterImages = [...part.images, ...images]
      .filter((image) => (image.offsetY ?? 0) >= offsetY)
      .map((image) => ({
        ...image,
        offsetY: Math.max(0, (image.offsetY ?? 0) - offsetY),
      }))

    next.splice(
      flowIndex,
      1,
      { type: 'flow', text: { ...part.text, text: before }, images: beforeImages },
      ...attachments.map((file) => ({ type: 'file' as const, file })),
      { type: 'flow', text: emptyTextBlock(after), images: afterImages },
    )
    commit(next)
  }

  function removeImage(id: string) {
    const next = currentParts().map((part) =>
      part.type === 'flow'
        ? { ...part, images: part.images.filter((image) => image.id !== id) }
        : part,
    )
    commit(next)
  }

  function removeFile(id: string) {
    commit(currentParts().filter((part) => part.type !== 'file' || part.file.id !== id))
  }

  function moveImageToTarget(imageId: string, target: ImageDropTarget) {
    const next = currentParts()
    let movingImage: ImageContentBlock | undefined
    for (const part of next) {
      if (part.type !== 'flow') continue
      const found = part.images.find((image) => image.id === imageId)
      if (!found) continue
      movingImage = found
      part.images = part.images.filter((image) => image.id !== imageId)
      break
    }
    const targetPart = next[target.flowIndex]
    if (!movingImage || !targetPart || targetPart.type !== 'flow') return

    const wrap =
      (movingImage.wrap ?? 'none') === 'none'
        ? 'none'
        : target.xRatio > 0.6
          ? 'right'
          : 'left'
    targetPart.images = [
      ...targetPart.images,
      applyImageWrapSize({ ...movingImage, offsetY: target.offsetY, wrap }, wrap),
    ]
    commit(next)
  }

  function offsetYFromPoint(flow: HTMLElement, clientX: number, clientY: number) {
    const rect = flow.getBoundingClientRect()
    const caret = caretFromPoint(clientX, clientY)
    if (caret && flow.contains(caret.node)) {
      const range = document.createRange()
      try {
        if (caret.node.nodeType === Node.TEXT_NODE) {
          range.setStart(
            caret.node,
            Math.min(caret.offset, caret.node.textContent?.length ?? 0),
          )
          range.collapse(true)
        } else {
          range.selectNodeContents(caret.node)
          range.collapse(true)
        }
        const caretRect = range.getBoundingClientRect()
        if (caretRect.top) return Math.max(0, Math.round(caretRect.top - rect.top))
      } catch {
        // fall through
      }
    }
    return Math.max(0, Math.round(clientY - rect.top))
  }

  function findDropTarget(clientX: number, clientY: number): ImageDropTarget | null {
    const editor = editorRef.current
    if (!editor) return null
    const flows = Array.from(editor.querySelectorAll<HTMLElement>('[data-flow-index]'))
    if (flows.length === 0) return null

    function toTarget(flow: HTMLElement, y: number): ImageDropTarget {
      const rect = flow.getBoundingClientRect()
      const editable = flow.querySelector<HTMLElement>('[data-text-id]')
      const caret = editable ? caretFromPoint(clientX, clientY) : null
      let textOffset = editable ? normalizeEditableText(editable.innerText).length : 0
      let lineTop = clamp(y, rect.top, rect.bottom)
      if (editable && caret && editable.contains(caret.node)) {
        textOffset = textOffsetInElement(editable, caret.node, caret.offset)
        const range = document.createRange()
        try {
          if (caret.node.nodeType === Node.TEXT_NODE) {
            range.setStart(
              caret.node,
              Math.min(caret.offset, caret.node.textContent?.length ?? 0),
            )
            range.collapse(true)
            const caretRect = range.getBoundingClientRect()
            if (caretRect.top) lineTop = caretRect.top
          }
        } catch {
          // keep lineTop
        }
      }
      return {
        flowIndex: Number(flow.dataset.flowIndex),
        offsetY: offsetYFromPoint(flow, clientX, y),
        textOffset,
        xRatio: (clientX - rect.left) / Math.max(rect.width, 1),
        lineTop,
        lineLeft: rect.left,
        lineWidth: rect.width,
      }
    }

    for (const flow of flows) {
      const rect = flow.getBoundingClientRect()
      if (
        clientY >= rect.top - 12 &&
        clientY <= rect.bottom + 12 &&
        clientX >= rect.left - 16 &&
        clientX <= rect.right + 16
      ) {
        return toTarget(flow, clientY)
      }
    }

    let best: ImageDropTarget | null = null
    let bestDist = Infinity
    for (const flow of flows) {
      const rect = flow.getBoundingClientRect()
      const dist = Math.min(Math.abs(clientY - rect.top), Math.abs(clientY - rect.bottom))
      if (dist < bestDist) {
        bestDist = dist
        best = toTarget(flow, clientY < rect.top ? rect.top : rect.bottom)
      }
    }
    return best
  }

  function handleFlowPaste(flowIndex: number, event: ClipboardEvent<HTMLDivElement>) {
    const pasted = Array.from(event.clipboardData.files)
    if (pasted.length === 0) return
    event.preventDefault()
    const { start, end } = getEditableSelectionOffsets(event.currentTarget)
    const flow = event.currentTarget.closest<HTMLElement>('[data-flow-frame]')
    const selectionRect = window.getSelection()?.rangeCount
      ? window.getSelection()?.getRangeAt(0).getBoundingClientRect()
      : null
    const offsetY =
      flow && selectionRect?.top
        ? Math.max(0, Math.round(selectionRect.top - flow.getBoundingClientRect().top))
        : 0
    insertFilesAtFlow(flowIndex, pasted, offsetY, start, end)
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    setIsDraggingFiles(false)
    if (movingRef.current?.active) return
    const files = Array.from(event.dataTransfer.files)
    if (files.length === 0) return
    const target =
      findDropTarget(event.clientX, event.clientY) ??
      ({
        flowIndex: Math.max(
          0,
          parts.map((part, index) => (part.type === 'flow' ? index : -1)).filter((index) => index >= 0).at(-1) ?? 0,
        ),
        offsetY: 0,
        textOffset: 0,
        xRatio: 0,
        lineTop: 0,
        lineLeft: 0,
        lineWidth: 0,
      } satisfies ImageDropTarget)
    const part = parts[target.flowIndex]
    const textOffset = !visualAnswer && part?.type === 'flow' ? part.text.text.length : target.textOffset
    insertFilesAtFlow(target.flowIndex, files, target.offsetY, textOffset, textOffset)
  }

  useEffect(() => {
    if (!moving) return

    function onPointerMove(event: globalThis.PointerEvent) {
      const current = movingRef.current
      if (!current) return
      const next = {
        ...current,
        x: event.clientX,
        y: event.clientY,
        active:
          current.active ||
          Math.hypot(event.clientX - current.startX, event.clientY - current.startY) > 6,
      }
      movingRef.current = next
      setMoving(next)
      if (next.active) {
        const target = findDropTarget(event.clientX, event.clientY)
        dropTargetRef.current = target
        setDropTarget(target)
      }
    }

    function onPointerUp() {
      const current = movingRef.current
      const target = dropTargetRef.current
      if (current?.active && target) {
        moveImageToTarget(current.id, target)
      }
      movingRef.current = null
      dropTargetRef.current = null
      setMoving(null)
      setDropTarget(null)
    }

    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onPointerUp)
    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerUp)
    }
  }, [moving?.id])

  const movingFile = moving
    ? blocks.find(
        (block): block is ImageContentBlock =>
          block.id === moving.id && block.type === 'image',
      )
    : undefined
  const fileLabel = visualAnswer?.label ?? visualTitle
  const mediaOnly = Boolean(visualAnswer?.control)
  const textOptions = visualAnswer ?? (visualTitle ? { label: leading ? `${visualTitle} 추가 내용` : `${visualTitle} 작성` } : undefined)

  return (
    <div role={visualTitle ? 'group' : undefined} aria-label={visualTitle}
      className={cn('space-y-2', visualTitle && 'rounded-xl border border-border bg-card p-5 shadow-sm sm:p-7',
      compactAnswer && 'relative min-h-8 space-y-0 pr-9')}>
      {visualAnswer ? visualAnswer.control : visualTitle ? <h2 className="text-sm font-semibold">{visualTitle}</h2> : (
      <span className="flex items-center gap-1 text-sm font-medium">
        요청 내용 <span className="text-danger">*</span>
      </span>
      )}
      {leading}
      {visualTitle && leading && <h3 className="border-t border-border pt-4 text-sm font-semibold">추가 내용</h3>}

      <div
        ref={editorRef}
        data-visual-writing-surface={expandedVisualText || undefined}
        className={cn(
          'relative min-h-72 rounded-md border border-border bg-card px-4 py-4',
          expandedVisualText && 'min-h-80 cursor-text border-0 px-0 sm:min-h-96',
          visualTitle && leading && 'min-h-[6.67rem] sm:min-h-32',
          visualAnswer && 'border-0 bg-transparent',
          compactAnswer && 'min-h-7 p-0',
          mediaOnly && 'min-h-0',
          isDraggingFiles && 'border-primary bg-primary/5',
          moving?.active && 'select-none',
          error && 'border-danger',
        )}
        onClick={expandedVisualText ? focusBlankSpace : undefined}
        onDragEnter={(event) => {
          event.preventDefault()
          if (!movingRef.current?.active && event.dataTransfer.types.includes('Files')) {
            setIsDraggingFiles(true)
          }
        }}
        onDragOver={(event) => {
          event.preventDefault()
          event.dataTransfer.dropEffect = movingRef.current?.active ? 'none' : 'copy'
        }}
        onDragLeave={() => setIsDraggingFiles(false)}
        onDrop={handleDrop}
      >
        {guide?.length ? <ul className="mb-3 list-inside list-disc text-xs leading-6 text-muted-foreground">{guide.map((item) => <li key={item}>{item} :</li>)}</ul> : null}
        {parts.map((part, index) => {
          if (part.type === 'file') {
            return (
              <FileAttachmentCard
                key={part.file.id}
                file={part.file.file}
                onRemove={() => removeFile(part.file.id)}
              />
            )
          }

          if (mediaOnly && part.images.length === 0) return null
          const previous = parts[index - 1]
          return (
            <BodyFlow
              key={part.text.id}
              flowIndex={index}
              text={part.text}
              images={part.images}
              readOnly={mediaOnly}
              textOptions={textOptions}
              placeholder={
                onlyEmptyText ? placeholder : '이어서 설명을 작성하세요.'
              }
              movingId={moving?.active ? moving.id : undefined}
              heights={imageHeights}
              richPreview={richPreview}
              onTextChange={(text, html) => updateFlowText(index, text, html)}
              onImageSize={(id, size) =>
                updateFlowImages(index, (images) =>
                  images.map((image) =>
                    image.id === id
                      ? { ...image, widthPercent: size.widthPercent, heightPx: size.heightPx }
                      : image,
                  ),
                )
              }
              onImageWrap={(id, wrap) =>
                updateFlowImages(index, (images) =>
                  images.map((image) =>
                    image.id === id ? applyImageWrapSize(image, wrap) : image,
                  ),
                )
              }
              onImageHeight={(id, height) => {
                setImageHeights((current) =>
                  current[id] === height ? current : { ...current, [id]: height },
                )
              }}
              onImageRemove={removeImage}
              onMoveStart={(id, event) => {
                event.preventDefault()
                const next = {
                  id,
                  startX: event.clientX,
                  startY: event.clientY,
                  x: event.clientX,
                  y: event.clientY,
                  active: false,
                }
                movingRef.current = next
                setMoving(next)
              }}
              onPasteFiles={(event) => handleFlowPaste(index, event)}
              onBackspaceEmpty={(event) => {
                if (previous?.type === 'file') {
                  event.preventDefault()
                  removeFile(previous.file.id)
                }
              }}
            />
          )
        })}
        {moving?.active && dropTarget ? (
          <div
            className="pointer-events-none fixed z-50 h-0.5 rounded-full bg-primary"
            style={{
              top: dropTarget.lineTop,
              left: dropTarget.lineLeft,
              width: dropTarget.lineWidth,
            }}
          />
        ) : null}
        {moving?.active && movingFile ? (
          <div
            className="pointer-events-none fixed z-50 w-36 overflow-hidden rounded-md border border-border bg-card opacity-80 shadow-lg"
            style={{ left: moving.x + 12, top: moving.y + 12 }}
          >
            <ImagePreview
              file={movingFile.file}
              className="block h-20 w-full object-cover"
            />
          </div>
        ) : null}
      </div>
      {fileLabel ? (
        <div className={cn('flex justify-end', compactAnswer && 'absolute right-0 top-0')}>
          <input ref={visualFileRef} type="file" multiple tabIndex={-1} className="sr-only" aria-label={`${fileLabel} 첨부 파일`} onChange={(event) => { appendFilesRef.current(Array.from(event.target.files ?? [])); event.target.value = '' }} />
          <Button type="button" variant="ghost" size={compactAnswer ? 'icon' : 'sm'}
            aria-label={visualAnswer ? `${fileLabel} 파일 추가` : undefined} title={visualAnswer ? `${fileLabel} 파일 추가` : undefined}
            onClick={() => visualFileRef.current?.click()}><Paperclip className="size-3.5" />{!compactAnswer && '파일 추가'}</Button>
        </div>
      ) : (
      <p className="text-xs text-muted-foreground">
        이미지를 끌어 줄 사이에 놓으면 그 높이에 고정됩니다. 위쪽 글이 늘어나도 이미지는
        밀리지 않고, 배치 아이콘에 따라 옆이나 아래로 글이 이어집니다.
      </p>
      )}
      {error ? <p className="text-xs text-danger">{error}</p> : null}
    </div>
  )
}

function VisualRequestSection({ title, blocks, onChange, guide, error, leading }: {
  title: string
  blocks: ContentBlock[]
  onChange: (blocks: ContentBlock[]) => void
  guide?: readonly string[]
  error?: string
  leading?: ReactNode
}) {
  const appendFilesRef = useRef<(files: File[]) => void>(() => {
    console.warn('[work-request] Visual 요청 편집기가 연결되지 않았습니다.', { title })
  })
  return <RequestBodyEditor blocks={blocks} onChange={onChange} placeholder="내용을 입력하세요." visualTitle={title} guide={guide} error={error} leading={leading} appendFilesRef={appendFilesRef} />
}

function RequestTitleAndDue({
  title,
  dueDate,
  titleError,
  dueError,
  titlePlaceholder,
  titleExample,
  onTitle,
  onDue,
}: {
  title: string
  dueDate: string
  titleError?: string
  dueError?: string
  titlePlaceholder: string
  titleExample: string
  onTitle: (value: string) => void
  onDue: (value: string) => void
}) {
  return (
    <>
      <label className="block space-y-1.5">
        <span className="flex items-center gap-1 text-sm font-medium">
          요청 제목 <span className="text-danger">*</span>
        </span>
        <Input
          id="work-request-title"
          value={title}
          placeholder={titlePlaceholder}
          aria-invalid={Boolean(titleError)}
          onChange={(event) => onTitle(event.target.value)}
          className={cn(titleError && 'border-danger focus-visible:ring-danger')}
        />
        <span className="block text-xs text-muted-foreground">제목 예시: {titleExample}</span>
        {titleError ? <span className="block text-xs text-danger">{titleError}</span> : null}
      </label>
      <label className="block space-y-1.5">
        <span className="flex items-center gap-1 text-sm font-medium">
          희망 마감일 <span className="text-danger">*</span>
        </span>
        <Input
          type="date"
          value={dueDate}
          aria-invalid={Boolean(dueError)}
          onChange={(event) => onDue(event.target.value)}
          className={cn(dueError && 'border-danger focus-visible:ring-danger')}
        />
        {dueError ? <span className="block text-xs text-danger">{dueError}</span> : null}
      </label>
    </>
  )
}

function VisualRequestFields({ blocks, onChange, brandPicker, beforeMain, error, requestKey, categories, categoriesRequired, categoryError, lockCategories = false, visualValues, onVisualChange }: {
  blocks: ContentBlock[]
  onChange: (blocks: ContentBlock[]) => void
  brandPicker: ReactNode
  beforeMain?: ReactNode
  error?: string
  requestKey: string
  categories: VisualCategory[]
  categoriesRequired: boolean
  categoryError?: string
  lockCategories?: boolean
  visualValues?: VisualRequestValues
  onVisualChange: (values: VisualRequestValues) => void
}) {
  const categoryErrorId = useId()
  const sections = splitVisualSections(blocks)
  for (const category of visualValues?.categories ?? []) {
    if (!sections.has(category.id)) sections.set(category.id, [])
  }
  const visibleCategories = categories.filter(category => category.enabled || sections.has(category.id))
  for (const [id] of sections) {
    if (id !== 'main' && !visibleCategories.some(category => category.id === id)) {
      const saved = visualValues?.categories.find(category => category.id === id)
      const fieldIds = new Set([...Object.keys(saved?.fieldLabels ?? {}), ...Object.keys(saved?.fields ?? {})])
      visibleCategories.push({ id, label: saved?.label ?? '이전 분류', enabled: false, assigneeId: '', fields: Array.from(fieldIds, key => ({ id: key, label: saved?.fieldLabels?.[key] ?? key, type: 'text', required: false, placeholder: '' })) })
    }
  }
  function metadata(selected: Map<VisualSectionId, ContentBlock[]>): VisualRequestValues {
    return { categories: visibleCategories.filter(category => selected.has(category.id)).map(category => ({ id: category.id, label: category.label, fields: visualValues?.categories.find(item => item.id === category.id)?.fields ?? {}, fieldLabels: Object.fromEntries(category.fields.map(field => [field.id, field.label])) })) }
  }
  function updateSection(id: VisualSectionId, next: ContentBlock[]) {
    onChange(setVisualSection(blocks, id, next, visibleCategories))
  }
  return (
    <div className="space-y-6">
      <div className="space-y-5 border-t border-border pt-6">
        {brandPicker}
        <fieldset aria-invalid={categoryError ? true : undefined} aria-describedby={categoryError ? categoryErrorId : undefined}
          className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-3">
          <legend className="float-left mr-5 py-0.5 text-xs text-muted-foreground">
            분류{categoriesRequired && <><span aria-hidden="true" className="ml-1 text-danger">*</span><span className="sr-only"> 필수</span></>}
          </legend>
          {visibleCategories.filter(category => !lockCategories || sections.has(category.id)).map((category) => (
            <label key={category.id} className="flex cursor-pointer items-center gap-1.5 text-xs">
              <input type="checkbox" className="size-3.5 accent-primary" disabled={lockCategories} checked={sections.has(category.id)} onChange={(event) => {
                const content = sections.get(category.id)
                const hasFields = Object.values(visualValues?.categories.find(item => item.id === category.id)?.fields ?? {}).some(value => value.trim())
                if (!event.target.checked && ((content && hasRequestBody(content)) || hasFields) && !window.confirm(`${category.label}에 입력한 내용과 첨부를 지울까요?`)) return
                const next = setVisualSection(blocks, category.id, event.target.checked ? [emptyTextBlock()] : null, visibleCategories)
                onChange(next)
                onVisualChange(metadata(splitVisualSections(next)))
              }} />
              {category.label}
            </label>
          ))}
          {categoryError && <p id={categoryErrorId} role="alert" className="w-full text-xs text-danger">{categoryError}</p>}
        </fieldset>
      </div>
      {beforeMain}
      <VisualRequestSection key={`${requestKey}:main`} title="메인 내용" blocks={sections.get('main') ?? []} onChange={(next) => updateSection('main', next)} error={error} />
      {visibleCategories.filter(category => sections.has(category.id)).map(category => {
        const section = sections.get(category.id)!
        const content = splitVisualQuestionContent(section, category.fields.map(field => field.id))
        const values = visualValues?.categories.find(item => item.id === category.id)?.fields
        return (
          <VisualRequestSection
            key={`${requestKey}:${category.id}`}
            title={visualSectionTitle(category)}
            blocks={content.body}
            onChange={next => updateSection(category.id, [...next, ...Array.from(content.answers.values()).flat()])}
            leading={category.fields.length ? <div className="space-y-5 py-3">
              {category.fields.map(field => {
                const media = content.answers.get(field.id)
                const value = values?.[field.id] ?? ''
                return <VisualQuestionAnswer key={field.id} field={field} categoryId={category.id}
                  value={value} media={media} BodyEditor={RequestBodyEditor}
                  onChange={answer => {
                    if (media?.length || answer.media.length) {
                      updateSection(category.id, replaceVisualQuestionMedia(section, field.id, answer.media))
                    }
                    if (answer.value !== value) {
                      const next = metadata(sections)
                      const target = next.categories.find(item => item.id === category.id)!
                      target.fields = { ...target.fields, [field.id]: answer.value }
                      onVisualChange(next)
                    }
                  }} />
              })}
            </div> : undefined}
          />
        )
      })}
    </div>
  )
}

type RequestFormErrors = FormErrors & { categories?: string }

type FormDraft = {
  values: FormValues
  formBrandId: string
  errors: RequestFormErrors
  hasEdited: boolean
  baseRevision?: number
}

function VisualInlineValue({ label, value, children, renderInput, disabled, save }: {
  label: string; value: string; children: ReactNode; disabled: boolean
  renderInput: (value: string, setValue: (value: string) => void) => ReactNode
  save: (value: string) => Promise<boolean>
}) {
  const [draft, setDraft] = useState<{ value: string; original: string } | null>(null)
  if (draft === null) return <button type="button" className="max-w-full cursor-pointer wrap-anywhere rounded px-1 hover:bg-muted hover:underline disabled:cursor-default"
    disabled={disabled} aria-label={`${label} 수정`} title={`${label} 수정`}
    onClick={() => setDraft({ value, original: value })}>{children}</button>
  return <div className="grid min-w-0 gap-1.5">
    {renderInput(draft.value, next => setDraft({ ...draft, value: next }))}
    {!disabled && draft.original !== value && <p role="alert" className="text-xs text-danger">최신 값에서 다시 수정해 주세요.</p>}
    <div className="flex flex-wrap justify-center gap-1">
      <Button type="button" size="sm" className="h-7 px-2 text-xs" disabled={disabled || !draft.value || draft.original !== value || draft.value === value}
        aria-label={`${label} 저장`} onClick={async () => { if (await save(draft.value)) setDraft(null) }}>저장</Button>
      <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={disabled}
        aria-label={`${label} 수정 취소`} onClick={() => setDraft(null)}>취소</Button>
    </div>
  </div>
}

function VisualInlineMain({ blocks, children, revision, disabled, save }: {
  blocks: ContentBlock[]; children: ReactNode; revision?: number; disabled: boolean
  save: (blocks: ContentBlock[], revision?: number) => Promise<boolean>
}) {
  const appendFilesRef = useRef<(files: File[]) => void>(() => {})
  const [draft, setDraft] = useState<{ blocks: ContentBlock[]; revision?: number } | null>(null)
  if (!draft) return <>
    <div className="flex justify-end"><Button type="button" size="sm" variant="outline" disabled={disabled}
      onClick={() => setDraft({ blocks, revision })}>메인 내용 수정</Button></div>
    <div className="cursor-text" onClick={event => {
      if (disabled || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || window.getSelection()?.toString()
        || (event.target instanceof Element && event.target.closest('a,button,input,select,textarea,summary'))) return
      setDraft({ blocks, revision })
    }}>{children}</div>
  </>
  const stale = draft.revision !== revision
  return <div className="space-y-3">
    <fieldset disabled={disabled || stale} className="min-w-0">
      <RequestBodyEditor blocks={draft.blocks} placeholder="메인 내용" richPreview
        appendFilesRef={appendFilesRef} onChange={blocks => setDraft({ ...draft, blocks })} />
    </fieldset>
    {stale && <p role="alert" className="text-sm text-danger">업무 내용이 바뀌었습니다. 최신 내용에서 다시 수정해 주세요.</p>}
    <div className="flex flex-wrap justify-end gap-2">
      <Button type="button" variant="outline" disabled={disabled} onClick={() => setDraft(null)}>수정 취소</Button>
      <Button type="button" disabled={disabled || stale || (hasRequestBody(blocks) && !hasRequestBody(draft.blocks))}
        onClick={async () => { if (await save(draft.blocks, draft.revision)) setDraft(null) }}>메인 내용 저장</Button>
    </div>
  </div>
}

export function WorkRequestForm({ owner, surface = 'department' }: {
  owner: WorkRequestOwner
  surface?: 'department' | 'personal' | 'notice'
}) {
  useRenderWatch(`WorkRequestForm:${owner}`)
  const config = WORK_REQUEST_CONFIG[owner]
  const { profile, ready, session } = useAuth()
  const selfId=profile?.id??''
  const personal = surface !== 'department'
  const noticeOnly = surface === 'notice'
  const ownDepartment = isWorkRequestDepartmentMember(profile, owner)
  const canCreate = !noticeOnly && profile?.status === 'active' && session?.user.id === selfId && (personal ? !ownDepartment : ownDepartment)
  const location = useLocation()
  const [searchParams] = useSearchParams()
  const detailId = searchParams.get('requestId')?.trim() || undefined
  const auxiliary = !personal && searchParams.get('aux') === '1'
  const internal = !personal && !detailId && searchParams.get('mode') === 'new'
  const visualSettings = useWorkRequestSettings(owner === 'design')
  const storage=useWorkRequests(owner, auxiliary ? undefined : detailId, !auxiliary && !detailId, visualSettings.data?.categoryWorkflowAvailable)
  const settingsRead = useFeedbackRead()
  const retrySettings = () => { void settingsRead.run(() => visualSettings.refetch()) }
  const [requestRead, setRequestRead] = useState({ pending: false, attempt: 0 })
  async function retryRequest() {
    setRequestRead(read => ({ pending: true, attempt: read.attempt + 1 }))
    try { await storage.retry() }
    finally { setRequestRead(read => ({ ...read, pending: false })) }
  }
  const visualCategories = visualSettings.data?.categories ?? DEFAULT_VISUAL_CATEGORIES
  const activeSupervisorIds = visualSettings.data?.activeSupervisorIds ?? emptyList<string>()
  const finalApprovalEnabled = owner === 'design' && Boolean(visualSettings.data?.supervisorIds?.length)
  const finalApprovalCheckPending = owner === 'design' && (visualSettings.isPending || visualSettings.isError)
  const {requests,setRequests,currentWorkByMember,setCurrentWorkByMember,workTimeByKey,setWorkTimeByKey,teamMembers}=storage
  const navigate = useNavigate()
  const tabActive = useWorkspaceTabActivity()
  const resolveDepartmentName = useDepartmentDisplayNameResolver(tabActive && profile?.status === 'active')
  const navigationActiveRef = useRef(false)
  useEffect(() => {
    navigationActiveRef.current = tabActive
    return () => { navigationActiveRef.current = false }
  }, [tabActive])
  const brandsQuery = useQuery({
    queryKey: ['brand-directory'],
    queryFn: listBrandDirectory,
  })
  const brands = brandsQuery.data ?? emptyList()
  const pageTopRef = useRef<HTMLDivElement>(null)
  const pendingRequestId=useRef<string|null>(null)
  const appendBodyFilesRef = useRef<(files: File[]) => void>(() => {
    console.warn('[work-request] 요청 내용에 파일을 넣지 못했습니다.', {
      reason: '편집기가 연결되지 않음',
    })
  })
  const [formDrafts, setFormDrafts] = useState<
    Readonly<Record<string, FormDraft>>
  >({})
  const [loadedScreen, setLoadedScreen] = useState<{
    screenKey: string
    draftKey: string | null
    baseBrandId: string
    baseRevision?: number
  }>({ screenKey: '', draftKey: null, baseBrandId: '' })
  const [brandFilter, setBrandFilter] = useState<'all' | 'undecided' | string>(
    () => (searchParams.get('brand') === 'undecided' ? 'undecided' : 'all'),
  )
  const [formBrandId, setFormBrandId] = useState('')
  const [listSection, setListSection] = useState<WorkListSection>('sent')
  const [completedFrom, setCompletedFrom] = useState(() => dateFromToday(-30))
  const [completedTo, setCompletedTo] = useState(() => dateFromToday(0))
  const [values, setValues] = useState<FormValues>(createEmptyValues)
  const [errors, setErrors] = useState<RequestFormErrors>({})
  const [hasEdited, setHasEdited] = useState(false)
  const [flashMessage, setFlashMessage] = useState<string | null>(null)
  const finalApproval = useMutation({
    mutationFn: async ({ request, action, value }: { request: WorkRequestRecord; action: VisualFinalAction; value?: string }) => {
      const trace = startWorkflow('app', `visual_work_final_${action}`)
      trace.step('validate_input')
      if (!request.revision || request.owner !== 'design') {
        trace.block('invalid_request')
        throw new Error('업무를 다시 불러온 뒤 처리해 주세요.')
      }
      try {
        await trace.run('save', context => changeVisualWorkFinalApproval(request, action, value ?? null, context))
      } catch (error) {
        trace.fail(error)
        void storage.retry()
        throw error
      }
      try {
        await trace.run('refresh_queries', storage.retry, { writeOutcome: 'committed' })
        trace.done({ writeOutcome: 'committed' })
      } catch (error) {
        trace.fail(error, { writeOutcome: 'committed' })
      }
    },
  })
  const [acceptRequestId, setAcceptRequestId] = useState<string | null>(null)
  const [reviewConfirmId, setReviewConfirmId] = useState<string | null>(null)
  const [workClock, setWorkClock] = useState(() => Date.now())

  const currentDepartment = departmentDisplayName(resolveDepartmentName(profile?.departmentName ?? profile?.departmentId) ?? '현재 부서')
  const viewRole = resolveWorkRequestViewRole(
    owner,
    profile?.departmentName,
    profile?.position,
    profile?.capabilities,
    profile ?? undefined,
  )
  const isDestinationMember = viewRole !== 'requester'
  const canManage = storage.canManage

  useEffect(() => {
    setListSection(canManage ? 'inbox' : isDestinationMember ? 'mine' : 'sent')
  }, [canManage, isDestinationMember, owner])

  useEffect(() => {
    const hasMounted = Object.values(workTimeByKey).some((log) => log.mountedAt)
    if (!hasMounted) return
    const timer = window.setInterval(() => setWorkClock(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [workTimeByKey])

  function navigationAccess(requestId: string): WorkRequestAccess | null {
    const request = requests.find((item) => item.id === requestId)
    if (!request || request.owner !== owner) return null
    const isIncoming = true
    const isSelfRequest =
      (request.requesterId === selfId)
    const assignedToSelf = request.assignee === selfId || request.collaborators.includes(selfId)
    if (noticeOnly && (!isSelfRequest || !request.visualCategoryWorkflow)) return null
    if (personal && !isSelfRequest && !assignedToSelf) return null
    const visible = isSelfRequest || (canManage
      ? isIncoming
      : isDestinationMember
        ? isIncoming && assignedToSelf
        : isSelfRequest)
    if (!personal && !visible && !request.departmentReadable) return null
    return {
      needsReviewStart: auxiliary && canManage && request.status === 'requested' && !request.visualCategoryWorkflow,
      editable: !noticeOnly && session?.user.id === selfId && canEditWorkRequestContent(request, selfId),
    }
  }

  const locationPathname = location.pathname
  const locationSearch = location.search
  const resolvedView = resolveWorkRequestView(locationSearch, {
    canCreate,
    accessOf: navigationAccess,
  })
  const view = resolvedView.view
  const detailRequestId = view.kind === 'detail' ? view.requestId : null
  const recoverySearch = personal && storage.loadError ? null : workRequestRecoverySearch(locationSearch, resolvedView, {
    active: tabActive && ready && !storage.loading && !storage.saving,
  })

  useEffect(() => {
    if (recoverySearch === null) return
    navigate(
      { pathname: locationPathname, search: recoverySearch },
      { replace: true },
    )
  }, [locationPathname, navigate, recoverySearch])

  useEffect(() => {
    if (
      !shouldListenWorkRequestEscape({
        tabActive,
        detailOpen: Boolean(detailRequestId),
        acceptOpen: Boolean(acceptRequestId),
        reviewConfirmOpen: Boolean(reviewConfirmId),
      })
    ) {
      return
    }
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key !== 'Escape') return
      if (reviewConfirmId) {
        setReviewConfirmId(null)
        return
      }
      setFlashMessage(null)
      setAcceptRequestId(null)
      if (!detailRequestId) return
      const next = workRequestNavigation(
        locationSearch,
        { kind: 'detail', requestId: detailRequestId },
        { type: 'closeDetail' },
      )
      navigate(
        { pathname: locationPathname, search: next.search },
        { replace: next.replace },
      )
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    acceptRequestId,
    detailRequestId,
    locationPathname,
    locationSearch,
    navigate,
    reviewConfirmId,
    tabActive,
  ])

  const editingRequest =
    view.kind === 'edit'
      ? requests.find((request) => request.id === view.requestId)
      : undefined
  const selectedRequest = detailRequestId
    ? requests.find((request) => request.id === detailRequestId)
    : undefined
  const selectedVisual = selectedRequest?.owner === 'design' ? visualWorkDetail(selectedRequest, visualCategories) : null
  const visualDetail = selectedVisual?.sections.length ? selectedVisual : null
  const legacyContentNotice = useReadVisualWorkflowNotices(selectedRequest?.id ?? '', '', selectedRequest?.revision,
    Boolean(selectedRequest?.owner === 'design' && !visualDetail), 'content')

  function initialFormDraft(request?: WorkRequestRecord): FormDraft {
    return {
      values: request
        ? { ...request.values }
        : {
            ...createEmptyValues(),
            requester: profile?.displayName ?? '',
            requesterPosition: profile?.position ?? '',
          },
      formBrandId: request?.brandId ?? '',
      errors: {},
      hasEdited: false,
      baseRevision: request?.revision,
    }
  }

  const screenKey = workRequestScreenKey(view)
  const draftKey = workRequestDraftKey(view)
  if (screenKey !== loadedScreen.screenKey) {
    // 단계가 바뀌는 렌더에서 바로 양식 상태를 맞춘다. effect로 미루면 이전 단계의
    // 입력이 한 프레임 보이거나 다른 요청 초안에 섞인다.
    const switched = switchWorkRequestDraft(formDrafts, {
      fromKey: loadedScreen.draftKey,
      toKey: draftKey,
      current: { values, formBrandId, errors, hasEdited, baseRevision: loadedScreen.baseRevision },
      dirty: isWorkRequestDraftDirty({
        hasEdited,
        brandId: formBrandId,
        baseBrandId: loadedScreen.baseBrandId,
      }),
      initial: () => initialFormDraft(editingRequest),
    })
    setLoadedScreen({
      screenKey,
      draftKey,
      baseBrandId: editingRequest?.brandId ?? '',
      baseRevision: switched.loaded?.baseRevision ?? editingRequest?.revision,
    })
    setFormDrafts(switched.drafts)
    setAcceptRequestId(null)
    setReviewConfirmId(null)
    if (switched.loaded) {
      setValues(switched.loaded.values)
      setFormBrandId(switched.loaded.formBrandId)
      setErrors(switched.loaded.errors)
      setHasEdited(switched.loaded.hasEdited)
    } else if (selectedRequest) {
      setFormBrandId(selectedRequest.brandId)
    }
  }

  function goToView(action: WorkRequestNavAction) {
    if (!tabActive) return
    if (!navigationActiveRef.current) return
    const next = workRequestNavigation(locationSearch, view, action)
    navigate(
      { pathname: locationPathname, search: next.search },
      { replace: next.replace },
    )
  }

  const acceptingRequest = acceptRequestId
    ? requests.find((request) => request.id === acceptRequestId)
    : undefined
  const reviewConfirmRequest = reviewConfirmId
    ? requests.find((request) => request.id === reviewConfirmId)
    : undefined

  function departmentLabel(value: string) {
    if (value === LOCAL_CURRENT_DEPARTMENT) return currentDepartment
    return departmentDisplayName(resolveDepartmentName(value) ?? value)
  }

  function memberLabel(value: string) {
    if (!value) return '미정'
    const member = teamMembers.find((item) => item.id === value)
    if (!member) return value
    return `${member.name}${member.isSelf ? ' (나)' : ''} · ${member.position}`
  }

  function requesterLabel(request: WorkRequestRecord) {
    const position =
      request.values.requesterPosition ||
      ((request.requesterId === selfId)
        ? profile?.position
        : '')
    return personLabel(request.values.requester, position)
  }

  function openForm(request?: WorkRequestRecord) {
    setFlashMessage(null)
    goToView(
      request
        ? { type: 'openEdit', requestId: request.id }
        : { type: 'openNew' },
    )
  }

  function updateValue<K extends keyof FormValues>(
    fieldId: K,
    value: FormValues[K],
  ) {
    setValues((current) => ({ ...current, [fieldId]: value }))
    setErrors((current) => {
      if (!current[fieldId]) return current
      const next = { ...current }
      delete next[fieldId]
      return next
    })
    setHasEdited(true)
  }

  function cancelEditing() {
    if (
      hasEdited &&
      !window.confirm('작성 중인 변경 내용을 지우고 돌아갈까요?')
    ) {
      return
    }
    setErrors({})
    setHasEdited(false)
    setLoadedScreen((current) => ({ ...current, draftKey: null }))
    setFormDrafts((current) => dropWorkRequestDraft(current, draftKey))
    goToView({ type: 'cancelForm' })
  }

  function validate(): RequestFormErrors {
    const nextErrors: RequestFormErrors = {}
    if (!values.title.trim()) nextErrors.title = '요청 제목을 입력하세요.'
    if (!values.dueDate) nextErrors.dueDate = '희망 마감일을 선택하세요.'
    const hasVisualFields = values.visualRequest?.categories.some(category => Object.values(category.fields).some(value => value.trim()))
    if (!hasRequestBody(owner === 'design' ? values.blocks.filter((block) => !visualSectionId(block)) : values.blocks) && !(owner === 'design' && hasVisualFields)) {
      nextErrors.blocks = '요청 내용을 입력하거나 이미지를 넣어 주세요.'
    }
    if (owner === 'design') {
      if (visualSettings.isPending || visualSettings.isError || !visualSettings.data?.available) {
        nextErrors.blocks = '분류 설정의 서버 연결을 확인한 뒤 다시 등록해 주세요.'
        return nextErrors
      }
      const sections = splitVisualSections(values.blocks)
      if (!editingRequest && !visualCategories.some(category => category.enabled && sections.has(category.id))) {
        nextErrors.categories = '분류를 하나 이상 선택해 주세요.'
      }
      for (const category of visualCategories.filter(item => sections.has(item.id))) {
        const answers = values.visualRequest?.categories.find(item => item.id === category.id)?.fields ?? {}
        const fields = editingRequest?.categoryAssignments?.find(item => item.categoryId === category.id)?.formFields ?? category.fields
        if (fields.some(field => field.required && !answers[field.id]?.trim())) nextErrors.blocks = `${category.label}의 필수 입력 항목을 확인해 주세요.`
        else if (fields.some(field => (answers[field.id]?.length ?? 0) > 10000)) nextErrors.blocks = `${category.label}의 답변은 항목별로 10000자까지 작성할 수 있습니다.`
      }
    }
    return nextErrors
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if(storage.saving)return
    const nextErrors = validate()
    setErrors(nextErrors)
    pageTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    if (Object.keys(nextErrors).length > 0) return

    const now = new Date().toISOString()
    if (editingRequest) {
      if (editingRequest.revision !== loadedScreen.baseRevision) {
        setErrors({ blocks: '다른 변경이 먼저 저장되었습니다. 입력한 내용을 확인한 뒤 상세를 다시 열어 주세요.' })
        return
      }
      setRequests((current) =>
        current.map((request) =>
          request.id === editingRequest.id
            ? {
                ...request,
                values: { ...values },
                brandId: request.status === 'requested' ? request.brandId || formBrandId : request.brandId,
                updatedAt: now,
              }
            : request,
        ),
      )
      if(!await storage.waitForSaves())return
      setFlashMessage('요청 내용을 수정했습니다.')
      setFormDrafts((current) => dropWorkRequestDraft(current, draftKey))
      goToView({ type: 'saved', requestId: editingRequest.id })
    } else {
      const id = pendingRequestId.current??crypto.randomUUID()
      pendingRequestId.current=id
      setRequests((current) => [
        {
          id,
          requesterId:selfId,
          kind: internal ? 'internal' : 'request',
          owner,
          brandId: formBrandId,
          brandDecidedAt: formBrandId ? now : '',
          brandDecidedBy: formBrandId ? selfId : '',
          values: { ...values },
          requesterDepartment:
            profile?.departmentName?.trim() || LOCAL_CURRENT_DEPARTMENT,
          status: 'requested',
          managerPriority: '',
          assignee: '',
          assignedBy: '',
          assignedAt: '',
          collaborators: [],
          confirmedDueDate: '',
          plannedStart: '',
          plannedEnd: '',
          messages: [],
          createdAt: now,
          updatedAt: now,
          completedAt: '',
          completionRequestedAt: '',
          completionRejectCount: 0,
        },
        ...current.filter(item=>item.id!==id),
      ])
      if(!await storage.waitForSaves())return
      pendingRequestId.current=null
      setFlashMessage('작업 요청을 등록했습니다.')
      setFormDrafts((current) => dropWorkRequestDraft(current, draftKey))
      goToView({ type: 'saved', requestId: id })
    }
    setHasEdited(false)
    setLoadedScreen((current) => ({ ...current, draftKey: null }))
  }

  function deleteRequest(request: WorkRequestRecord) {
    if (request.owner === 'design' || request.status !== 'requested') return
    if (!window.confirm(`"${request.values.title}" 요청을 삭제할까요?`)) {
      return
    }
    setRequests((current) => current.filter((item) => item.id !== request.id))
    setFlashMessage('작업 요청을 삭제했습니다.')
    setFormDrafts((current) =>
      dropWorkRequestDraft(
        current,
        workRequestDraftKey({ kind: 'edit', requestId: request.id }),
      ),
    )
    goToView({ type: 'deleted' })
  }

  function updateRequest(
    requestId: string,
    patch: Partial<WorkRequestRecord>,
  ) {
    const now = new Date().toISOString()
    setRequests((current) =>
      current.map((request) =>
        request.id === requestId
          ? {
              ...request,
              ...patch,
              assignedAt:
                patch.assignedAt ||
                request.assignedAt ||
                (patch.assignee && patch.assignee !== request.assignee
                  ? now
                  : ''),
              completedAt:
                patch.completedAt ||
                (patch.status === 'completed'
                  ? request.completedAt || now
                  : request.completedAt),
              updatedAt: now,
            }
          : request,
      ),
    )
    if (
      (patch.status === 'completed' ||
        patch.status === 'cancelled' ||
        patch.status === 'rejected' ||
        isCompletionPending(patch.status ?? 'requested')) &&
      currentWorkByMember[selfId] === requestId
    ) {
      const clock = Date.now()
      setCurrentWorkByMember((current) => {
        const next = { ...current }
        delete next[selfId]
        return next
      })
      setWorkTimeByKey((current) =>
        flushWorkTime(current, selfId, requestId, clock),
      )
      setWorkClock(clock)
    }
  }

  function canWriteChat(request: WorkRequestRecord) {
    const isSelfRequest = (request.requesterId === selfId)
    if (isSelfRequest) return true
    if (canManage && request.owner === owner) return true
    return (
      request.assignee === selfId ||
      request.collaborators.includes(selfId)
    )
  }

  function addMessage(requestId: string, body: string, roomId: string) {
    const text = body.trim()
    if (!text) return
    const message: WorkRequestMessage = {
      id: crypto.randomUUID(),
      roomId,
      authorId: selfId,
      authorName: profile?.displayName?.trim() || '나',
      authorPosition: profile?.position ?? '',
      body: text,
      createdAt: new Date().toISOString(),
    }
    setRequests((current) =>
      current.map((request) => {
        if (request.id !== requestId) return request
        const nextStatus =
          canManage &&
          request.owner === owner &&
          request.status === 'requested'
            ? 'reviewing'
            : request.status
        return {
          ...request,
          status: nextStatus,
          messages: [...request.messages, message],
          updatedAt: message.createdAt,
        }
      }),
    )
    if (canManage) {
      const target = requests.find((item) => item.id === requestId)
      if (target?.status === 'requested') {
        setFlashMessage('첫 메시지로 검토를 시작했습니다.')
      }
    }
  }

  function acceptRequest(
    request: WorkRequestRecord,
    decision: {
      managerPriority: WorkRequestRecord['managerPriority']
      confirmedDueDate: string
      collaborators: string[]
    },
  ) {
    updateRequest(request.id, {
      status: 'accepted',
      assignee: '',
      assignedBy: '',
      managerPriority: decision.managerPriority,
      confirmedDueDate: decision.confirmedDueDate,
      collaborators: decision.collaborators,
      plannedStart: '',
      plannedEnd: '',
    })
    setAcceptRequestId(null)
    setFlashMessage('요청을 수락했습니다. 일정표에서 담당자를 배정하세요.')
    setListSection('team')
  }

  function rejectRequest(request: WorkRequestRecord) {
    const reason = window.prompt(
      '반려 사유를 입력하세요. 조율 대화에 남습니다.',
    )
    if (reason == null) return
    const text = reason.trim() || '요청을 반려했습니다.'
    const message: WorkRequestMessage = {
      id: crypto.randomUUID(),
      roomId: REQUESTER_CHAT_ROOM,
      authorId: selfId,
      authorName: profile?.displayName?.trim() || '나',
      authorPosition: profile?.position ?? '',
      body: text,
      createdAt: new Date().toISOString(),
    }
    updateRequest(request.id, {
      status: 'rejected',
      messages: [...request.messages, message],
    })
    setFlashMessage('요청을 반려했습니다.')
  }

  async function runFinalApproval(request: WorkRequestRecord, action: VisualFinalAction, value?: string) {
    if (storage.saving || finalApproval.isPending || finalApprovalCheckPending) return false
    setFlashMessage(null)
    try {
      await finalApproval.mutateAsync({ request, action, value })
    } catch {
      // The mutation error is shown in the request detail.
      return false
    }
    setFlashMessage({
      assign: '총괄 관리자를 배정했습니다.', submit: '총괄 관리자에게 최종 승인을 요청했습니다.',
      approve: '최종 승인하여 업무를 완료했습니다.', return: '반려 사유를 저장하고 업무를 진행 중으로 돌렸습니다.',
    }[action])
    return true
  }

  function requestCompletion(request: WorkRequestRecord) {
    if (request.visualCategoryWorkflow || finalApprovalCheckPending || finalApproval.isPending) return
    const result=window.prompt('완료 결과를 입력하세요.',request.completionResult??'')
    if(result===null)return
    const ownInternal = request.kind === 'internal' && request.requesterId === selfId && request.assignee === selfId
    if (ownInternal && finalApprovalEnabled) {
      void runFinalApproval(request, 'submit', result.trim())
      return
    }
    updateRequest(request.id, {
      completionResult:result.trim(),
      status: ownInternal ? 'completed' : nextCompletionStatus(request),
      completionRequestedAt: new Date().toISOString(),
    })
    setFlashMessage(
      ownInternal ? '업무를 완료했습니다.' : needsLeadCompletionReview(request)
        ? '완료를 요청했습니다. 업무 관리 담당자 확인을 기다립니다.'
        : '완료를 요청했습니다. 요청자 확인을 기다립니다.',
    )
  }

  function acceptCompletion(request: WorkRequestRecord) {
    updateRequest(request.id, { status: 'completionConfirm' })
    setFlashMessage('완료를 수락했습니다. 요청자 확인을 기다립니다.')
  }

  function rejectCompletion(
    request: WorkRequestRecord,
    roomId: string,
  ) {
    const reason = window.prompt(
      '반려 사유를 입력하세요. 작업 수준이 부족하면 다시 진행하게 됩니다.',
    )
    if (reason == null) return
    const text = reason.trim() || '완료 요청을 반려했습니다.'
    const message: WorkRequestMessage = {
      id: crypto.randomUUID(),
      roomId,
      authorId: selfId,
      authorName: profile?.displayName?.trim() || '나',
      authorPosition: profile?.position ?? '',
      body: text,
      createdAt: new Date().toISOString(),
    }
    updateRequest(request.id, {
      status: 'inProgress',
      completionRejectCount: request.completionRejectCount + 1,
      messages: [...request.messages, message],
    })
    setFlashMessage('완료 요청을 반려했습니다. 다시 진행합니다.')
  }

  function confirmCompletion(request: WorkRequestRecord) {
    if (finalApprovalCheckPending || visualFinalPending(request)) return
    if (finalApprovalEnabled) {
      void runFinalApproval(request, 'submit')
      return
    }
    updateRequest(request.id, { status: 'completed' })
    setFlashMessage('결과를 확인했습니다. 완료되었습니다.')
  }

  function matchesBrandFilter(request: WorkRequestRecord) {
    if (brandFilter === 'all') return true
    if (brandFilter === 'undecided') return isBrandUndecided(request)
    return request.brandId === brandFilter
  }

  const destinationRequests = requests.filter(
    (request) => request.owner === owner && matchesBrandFilter(request),
  )
  const incomingRequests = owner === 'design' ? destinationRequests.filter(request => request.status !== 'cancelled') : destinationRequests
  const deletedRequests = owner === 'design' ? destinationRequests.filter(request => request.status === 'cancelled') : []
  const sentRequests = incomingRequests.filter((request) =>
    (request.requesterId === selfId),
  )
  const unreviewedRequests = incomingRequests
    .filter((request) => request.status === 'requested')
    .sort(compareRequestsByDeadline)
  const reviewingRequests = incomingRequests
    .filter((request) => request.status === 'reviewing')
    .sort(compareRequestsByDeadline)
  const completionReviewRequests = incomingRequests
    .filter((request) => request.status === 'completionReview')
    .sort(compareRequestsByDeadline)
  const managerQueue = [
    ...unreviewedRequests,
    ...reviewingRequests,
    ...completionReviewRequests,
  ]
  const unassignedTeamRequests = incomingRequests
    .filter((request) => request.status === 'accepted' && !request.assignee)
    .sort(compareRequestsByDeadline)
  const activeTeamRequests = incomingRequests.filter(
    (request) => !isClosedStatus(request.status) && Boolean(request.assignee),
  )
  const myTasks = incomingRequests.filter(
    (request) =>
      request.assignee === selfId ||
      request.collaborators.includes(selfId),
  )
  const myActiveTasks = myTasks.filter(
    (request) => !isClosedStatus(request.status),
  )
  const completedRequests = (
    canManage
      ? incomingRequests
      : isDestinationMember
        ? myTasks
        : sentRequests
  ).filter((request) => request.status === 'completed')
  const managerDueSoon = activeTeamRequests.filter((request) => {
    const dueDate = request.confirmedDueDate || request.values.dueDate
    const variant = deadlineLabel(dueDate).variant
    return variant === 'danger' || variant === 'warning'
  }).length
  const myDueSoon = myActiveTasks.filter((request) => {
    const dueDate = request.confirmedDueDate || request.values.dueDate
    const variant = deadlineLabel(dueDate).variant
    return variant === 'danger' || variant === 'warning'
  }).length
  const myTodoTasks = myActiveTasks.filter(
    (request) => !isCompletionPending(request.status),
  )
  const myCompletionPendingTasks = myActiveTasks.filter((request) =>
    isCompletionPending(request.status),
  )

  const listSections: {
    id: WorkListSection
    label: string
    count?: number
  }[] = canManage
    ? [
        { id: 'inbox', label: '접수 대기', count: managerQueue.length },
        {
          id: 'team',
          label: '팀 업무',
          count: activeTeamRequests.length + unassignedTeamRequests.length,
        },
        { id: 'mine', label: '내 업무', count: myActiveTasks.length },
        { id: 'completed', label: '완료', count: completedRequests.length },
      ]
    : isDestinationMember
      ? [
          { id: 'mine', label: '내 업무', count: myActiveTasks.length },
          { id: 'completed', label: '완료', count: completedRequests.length },
        ]
      : [{ id: 'sent', label: '보낸 요청', count: sentRequests.length }]

  if (!listSections.some(item=>item.id==='sent')) listSections.push({id:'sent',label:'보낸 요청',count:sentRequests.length})
  if (owner === 'design') listSections.push({ id: 'deleted', label: '삭제 이력', count: deletedRequests.length })
  const allowedSection: WorkListSection = owner === 'design' && listSection === 'deleted' ? 'deleted' : listSection==='sent' ? 'sent' : canManage
    ? listSection === 'team' ||
      listSection === 'mine' ||
      listSection === 'completed'
      ? listSection
      : 'inbox'
    : isDestinationMember
      ? listSection === 'completed'
        ? 'completed'
        : 'mine'
      : 'sent'

  function openRequest(request: WorkRequestRecord) {
    if (
      canManage &&
      request.owner === owner &&
      request.status === 'requested'
    ) {
      setReviewConfirmId(request.id)
      return
    }
    setFlashMessage(null)
    goToView({ type: 'openDetail', requestId: request.id })
  }

  function workDurationMs(memberId: string, requestId: string) {
    return currentWorkElapsedMs(
      workTimeByKey[workTimeKey(memberId, requestId)],
      workClock,
    )
  }

  function workDurationLabel(memberId: string, requestId: string) {
    return formatWorkDuration(workDurationMs(memberId, requestId))
  }

  function mountCurrentWork(requestId: string) {
    const now = Date.now()
    const previous = currentWorkByMember[selfId]
    setCurrentWorkByMember((current) => ({
      ...current,
      [selfId]: requestId,
    }))
    setWorkTimeByKey((current) => {
      let next = current
      if (previous && previous !== requestId) {
        next = flushWorkTime(next, selfId, previous, now)
      }
      return startWorkTime(next, selfId, requestId, now)
    })
    setWorkClock(now)
    setFlashMessage('지금 하는 업무로 장착했습니다. 업무 관리 담당자 화면에 바로 보입니다.')
  }

  function unmountCurrentWork() {
    const now = Date.now()
    const previous = currentWorkByMember[selfId]
    setCurrentWorkByMember((current) => {
      const next = { ...current }
      delete next[selfId]
      return next
    })
    if (previous) {
      setWorkTimeByKey((current) =>
        flushWorkTime(current, selfId, previous, now),
      )
    }
    setWorkClock(now)
    setFlashMessage('지금 하는 업무에서 뺐습니다.')
  }

  function startReview(request: WorkRequestRecord) {
    updateRequest(request.id, { status: 'reviewing' })
    setReviewConfirmId(null)
    setFlashMessage(null)
    goToView({ type: 'openDetail', requestId: request.id })
  }

  function closeRequest() {
    setFlashMessage(null)
    goToView({ type: 'closeDetail' })
  }

  function renderEmptyState(title: string, description: string) {
    return (
      <Card>
        <CardContent className="flex min-h-64 flex-col items-center justify-center text-center">
          <div className="flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
            <ClipboardPlus className="size-6" />
          </div>
          <p className="mt-4 font-semibold">{title}</p>
          <p className="mt-1 max-w-md text-sm text-muted-foreground">
            {description}
          </p>
        </CardContent>
      </Card>
    )
  }

  function renderRequestRow(
    request: WorkRequestRecord,
    context: 'queue' | 'mine' | 'sent' | 'completed',
  ) {
    const status = workRequestStatusMeta(request)
    const dueDate = request.confirmedDueDate || request.values.dueDate
    const deadline = deadlineLabel(dueDate)
    const isPrimaryAssignee = request.assignee === selfId
    const isMounted = currentWorkByMember[selfId] === request.id
    const completionPending = isCompletionPending(request.status)
    const legacyWork = !request.visualCategoryWorkflow
    const canStartWork =
      legacyWork && isPrimaryAssignee && request.status === 'accepted'
    const canResumeWork =
      legacyWork && isPrimaryAssignee && request.status === 'waiting'
    const canRequestCompletion =
      legacyWork && isPrimaryAssignee && request.status === 'inProgress'
    const workActionLabel = canStartWork
      ? '업무 시작'
      : canResumeWork
        ? '다시 진행'
        : '완료 요청'
    const isSelfRequest =
      (request.requesterId === selfId)

    return (
      <Card
        key={request.id}
        className={cn(detailRequestId === request.id && 'ring-2 ring-primary', request.owner === 'design' && 'cursor-pointer hover:bg-muted/30 focus-within:bg-muted/30')}
        onClick={request.owner === 'design' ? event => {
          if (event.defaultPrevented || window.getSelection()?.toString() || (event.target instanceof Element
            && event.target.closest('a,button,input,select,textarea,summary'))) return
          openRequest(request)
        } : undefined}
      >
        <CardContent className="p-5">
          <div className={cn(
            'grid gap-4 xl:items-center',
            context === 'mine' || context === 'queue'
              ? 'xl:grid-cols-[minmax(0,1fr)_auto_auto]'
              : 'xl:grid-cols-[minmax(0,1fr)_28.5rem_14rem]',
          )}>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                {request.owner === 'design' && !['cancelled', 'rejected'].includes(request.status)
                  ? visualWorkStatusesForRequest(request.status, Object.values(request.visualCategoryWorkflow?.categories ?? {}))
                    .map(status => <VisualWorkStatusPill key={status} status={status} />)
                  : <Badge variant={status.variant}>{request.owner === 'design' && request.status === 'cancelled' ? '삭제' : status.label}</Badge>}
                <Badge variant={isBrandUndecided(request) ? 'warning' : 'muted'}>
                  {brandLabelForRequest(request, brands)}
                </Badge>
                {request.managerPriority ? (
                  <Badge
                    variant={PRIORITY_META[request.managerPriority].variant}
                  >
                    {PRIORITY_META[request.managerPriority].label}
                  </Badge>
                ) : null}
                <Badge variant={deadline.variant}>{deadline.label}</Badge>
                {request.collaborators.includes(selfId) &&
                !isPrimaryAssignee ? (
                  <Badge variant="muted">협업 참여</Badge>
                ) : null}
                {currentWorkByMember[selfId] === request.id ? (
                  <Badge variant="default">지금 하는 중</Badge>
                ) : null}
              </div>
              <h3 className="mt-2 truncate text-base font-semibold">
                {request.values.title}
              </h3>
              <p className="mt-1 truncate text-sm text-muted-foreground">
                {context === 'sent'
                  ? <>
                      {departmentLabel(request.requesterDepartment)}
                      {' · '}
                      {new Intl.DateTimeFormat('ko-KR', { year: 'numeric', month: 'long', day: 'numeric' }).format(new Date(request.createdAt))}
                    </>
                  : <>
                      {departmentLabel(request.requesterDepartment)} · 요청자{' '}
                      {requesterLabel(request)} · {formatDateTime(request.createdAt)}
                    </>}
              </p>
            </div>

            <div className={cn(
              'grid w-full gap-x-4 text-sm',
              context === 'queue'
                ? 'grid-cols-[5.5rem_4.5rem]'
                : 'grid-cols-[5.5rem_minmax(0,10rem)_minmax(0,1fr)] xl:w-[28.5rem] xl:grid-cols-[5.5rem_10rem_11rem]',
            )}>
              {context === 'queue' ? (
                <>
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground">요청 희망일</p>
                    <p className="mt-1 truncate font-medium tabular-nums">
                      {formatSlashDate(request.values.dueDate)}
                    </p>
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground">대화</p>
                    <p className="mt-1 truncate font-medium tabular-nums">
                      {request.messages.length}건
                    </p>
                  </div>
                </>
              ) : (
                <>
                  <div className="min-w-0">
                    <p className="whitespace-nowrap text-xs text-muted-foreground">확정 마감</p>
                    <p className="mt-1 truncate font-medium tabular-nums" title={formatSlashDate(dueDate)}>
                      {formatSlashDate(dueDate)}
                    </p>
                  </div>
                  <div className="min-w-0">
                    <p className="whitespace-nowrap text-xs text-muted-foreground">
                      {context === 'mine' ? '작업 예정' : '주 담당자'}
                    </p>
                    <p
                      className="mt-1 truncate font-medium"
                      title={context === 'mine'
                        ? request.plannedStart
                          ? `${formatSlashDate(requestPlannedRange(request).start)}~${formatSlashDate(requestPlannedRange(request).end)}`
                          : '미정'
                        : memberLabel(request.assignee)}
                    >
                      {context === 'mine'
                        ? request.plannedStart
                          ? `${formatSlashDate(requestPlannedRange(request).start)}~${formatSlashDate(requestPlannedRange(request).end)}`
                          : '미정'
                        : memberLabel(request.assignee)}
                    </p>
                  </div>
                  <div className="min-w-0">
                    <p className="whitespace-nowrap text-xs text-muted-foreground">
                      {context === 'mine' ? '주 담당자' : '협업자'}
                    </p>
                    <p
                      className="mt-1 truncate font-medium"
                      title={context === 'mine'
                        ? memberLabel(request.assignee)
                        : request.collaborators.length > 0
                          ? request.collaborators.map(memberLabel).join(', ')
                          : '없음'}
                    >
                      {context === 'mine'
                        ? memberLabel(request.assignee)
                        : request.collaborators.length > 0
                          ? request.collaborators.map(memberLabel).join(', ')
                          : '없음'}
                    </p>
                  </div>
                </>
              )}
            </div>

            <div
              className={
                context === 'mine'
                  ? 'grid w-[20.75rem] shrink-0 grid-cols-[4.5rem_4.5rem_5.75rem_4.5rem] gap-2'
                  : 'flex flex-wrap gap-2 [&_button]:shrink-0 [&_button]:whitespace-nowrap xl:flex-nowrap xl:justify-end'
              }
            >
              {context === 'mine' ? (
                <>
                  <Button
                    type="button"
                    size="sm"
                    className="w-full px-0"
                    disabled={isMounted || completionPending}
                    title={
                      completionPending
                        ? '완료 확인 중에는 장착할 수 없습니다'
                        : isMounted
                          ? '이미 장착한 업무입니다'
                          : '이 업무를 지금 하는 일로 장착'
                    }
                    onClick={() => mountCurrentWork(request.id)}
                  >
                    장착
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="w-full px-0"
                    disabled={!isMounted || completionPending}
                    title={
                      completionPending
                        ? '완료 확인 중에는 뺄 수 없습니다'
                        : isMounted
                          ? '지금 하는 일에서 빼기'
                          : '장착한 업무가 아닙니다'
                    }
                    onClick={unmountCurrentWork}
                  >
                    빼기
                  </Button>
                  <Button
                    type="button"
                    variant={canRequestCompletion ? 'secondary' : 'default'}
                    size="sm"
                    className="w-full px-0"
                    disabled={(!canStartWork && !canResumeWork && !canRequestCompletion) ||
                      (canRequestCompletion && (finalApprovalCheckPending || finalApproval.isPending))}
                    title={
                      canStartWork
                        ? '이 업무를 시작합니다'
                        : canResumeWork
                          ? '보류한 업무를 다시 진행합니다'
                          : canRequestCompletion
                            ? '완료를 요청합니다'
                            : completionPending
                              ? '이미 완료 확인 중입니다'
                              : '진행 중인 주 담당 업무만 완료 요청할 수 있습니다'
                    }
                    onClick={() => {
                      if (canStartWork || canResumeWork) {
                        updateRequest(request.id, { status: 'inProgress' })
                        return
                      }
                      if (canRequestCompletion) requestCompletion(request)
                    }}
                  >
                    {workActionLabel}
                  </Button>
                </>
              ) : null}

              {context === 'queue' &&
              canManage &&
              request.status === 'completionReview' ? (
                <>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => acceptCompletion(request)}
                  >
                    완료 수락
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      rejectCompletion(request, request.assignee)
                    }
                  >
                    반려
                  </Button>
                </>
              ) : null}
              {context === 'sent' &&
              isSelfRequest &&
              request.status === 'completionConfirm' && !visualFinalPending(request) ? (
                <>
                  <Button
                    type="button"
                    size="sm"
                    disabled={finalApprovalCheckPending || finalApproval.isPending}
                    onClick={() => confirmCompletion(request)}
                  >
                    결과 확인
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      rejectCompletion(request, REQUESTER_CHAT_ROOM)
                    }
                  >
                    반려
                  </Button>
                </>
              ) : null}

              <Button
                type="button"
                variant="outline"
                size="sm"
                className={context === 'mine' ? 'w-full px-0' : undefined}
                onClick={() => openRequest(request)}
              >
                {context === 'mine' ? null : <Eye className="size-3.5" />}
                상세
              </Button>
              {context === 'sent' &&
              isSelfRequest &&
              request.status === 'requested' ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  title="요청 수정"
                  onClick={() => openForm(request)}
                >
                  <Pencil className="size-4" />
                </Button>
              ) : null}
            </div>
          </div>
        </CardContent>
      </Card>
    )
  }

  const showRequestRead = Boolean(detailId || auxiliary || view.kind === 'new' || view.kind === 'edit')
  const needsVisualSettings = owner === 'design' && showRequestRead
  const finalFailure = finalApproval.isError && finalApproval.variables?.request.id === detailId &&
    finalApproval.error.message !== '업무를 다시 불러온 뒤 처리해 주세요.'
  const writeFailed = storage.saveError || finalFailure
  const settingsFailed = needsVisualSettings && !settingsRead.pending &&
    (visualSettings.isLoadingError || (visualSettings.isError && settingsRead.failedAt === visualSettings.errorUpdatedAt))
  const requestFailed = showRequestRead && !requestRead.pending && storage.initialLoadError
  const requestFeedback = <WorkspaceFeedback
    loading={storage.saving || finalApproval.isPending ? '업무를 저장하는 중입니다.' :
      ((showRequestRead && (storage.loading || requestRead.pending)) || (needsVisualSettings && (visualSettings.isLoading || settingsRead.pending))) && '업무 정보를 불러오는 중입니다.'}
    error={writeFailed ? '업무 처리 결과를 확인하지 못했습니다. 다시 처리하기 전에 최신 업무 기록에서 반영 여부를 확인해 주세요.' :
      settingsFailed ? '작업 요청 설정을 불러오지 못했습니다. 다시 조회해 주세요.' :
      requestFailed && '업무 정보를 불러오지 못했습니다. 다시 조회해 주세요.'}
    errorKey={finalFailure ? finalApproval.submittedAt : settingsFailed ? settingsRead.attempt : `${detailId ?? owner}:${requestRead.attempt}`}
    onRetry={settingsFailed && !writeFailed ? retrySettings : detailId || auxiliary ? () => { void retryRequest() } : undefined}
  />

  if (!auxiliary && (view.kind === 'list' || view.kind === 'detail')) return <>
    {requestFeedback}
    {!personal && owner === 'design' && visualSettings.data?.categoryWorkflowAvailable && <VisualWorkflowNotificationList />}
    {!personal && <DepartmentWorkBoard owner={owner} activeSupervisorIds={activeSupervisorIds}
      finalApprovalEnabled={finalApprovalEnabled} directoryMembers={storage.directoryMembers} visualCategories={visualCategories} feedbackEnabled={!detailId} />}
    {personal && storage.loading && <p role="status" className="p-4 text-sm text-muted-foreground">요청 상세를 불러오는 중...</p>}
    {storage.error && <div role="alert" className="flex flex-wrap items-center gap-2 p-4 text-danger">
      {storage.error}
      <Button type="button" variant="outline" size="sm" onClick={() => void retryRequest()}>다시 조회</Button>
      {personal && <Button type="button" variant="outline" size="sm" onClick={() => goToView({ type: 'closeDetail' })}>목록으로 돌아가기</Button>}
    </div>}
    {renderDetailPanel()}
    {acceptingRequest && <WorkRequestAcceptDialog request={acceptingRequest} selfId={selfId} teamMembers={teamMembers} onClose={() => setAcceptRequestId(null)} onConfirm={decision => acceptRequest(acceptingRequest, decision)} />}
  </>

  if (storage.loading) return <>{requestFeedback}<p role="status" className="p-4 text-sm text-muted-foreground">업무와 권한을 불러오는 중...</p></>
  if (storage.loadError) return <>{requestFeedback}<Card><CardContent className="p-5"><p role="alert" className="text-sm text-danger">{storage.error}</p><Button className="mt-3" onClick={() => void retryRequest()}>다시 조회</Button></CardContent></Card></>
  if (view.kind === 'list' || view.kind === 'detail') {
    const managerStats = [
      {
        label: '신규·검토',
        value: incomingRequests.filter(
          (request) =>
            request.status === 'requested' || request.status === 'reviewing',
        ).length,
        description: '접수 판단 필요',
      },
      {
        label: '미배정',
        value: incomingRequests.filter(
          (request) => request.status === 'accepted' && !request.assignee,
        ).length,
        description: '담당자 지정 필요',
      },
      {
        label: '진행 중',
        value: incomingRequests.filter(
          (request) => request.status === 'inProgress',
        ).length,
        description: '팀에서 처리 중',
      },
      {
        label: '마감 주의',
        value: managerDueSoon,
        description: '3일 이내 또는 초과',
      },
    ]
    const employeeStats = [
      {
        label: '지금 하는 업무',
        value: myActiveTasks.some(
          (request) => request.id === currentWorkByMember[selfId],
        )
          ? 1
          : 0,
        description: '오늘 장착한 업무',
      },
      {
        label: '내 진행 업무',
        value: myActiveTasks.filter(
          (request) => request.status !== 'waiting',
        ).length,
        description: '주 담당·협업 포함',
      },
      {
        label: '보류',
        value: myActiveTasks.filter(
          (request) => request.status === 'waiting',
        ).length,
        description: '확인 또는 자료 대기',
      },
      {
        label: '마감 주의',
        value: myDueSoon,
        description: '3일 이내 또는 초과',
      },
    ]
    const stats = canManage
      ? managerStats
      : isDestinationMember
        ? employeeStats
        : []

    return (
      <div ref={pageTopRef}>
        {requestFeedback}
        {storage.error?<p role="alert" className="mb-3 rounded-xl border border-danger/30 bg-card p-3 text-sm text-danger">{storage.error}<button type="button" className="ml-2 underline" onClick={()=>void storage.retry()}>다시 조회</button></p>:null}
        {storage.saving?<p role="status" className="mb-3 text-sm text-muted-foreground">서버에 저장 중...</p>:null}
        {!internal && !storage.managerAvailable?<p role="status" className="mb-3 rounded-xl border border-border bg-card p-3 text-sm text-muted-foreground">이 부서의 업무 관리 담당자 지정이 필요합니다. 요청은 대기 상태로 저장되며 자동 수락되지 않습니다.</p>:null}
        <PageHeader
          title={
            canManage
              ? `${config.teamName} 업무 관리`
              : isDestinationMember
                ? `내 ${config.teamName} 업무`
                : `${config.teamName} 작업 요청`
          }
          description={
            canManage
              ? `여러 부서에서 ${config.teamName}으로 들어온 요청을 접수하고 담당자를 배정합니다.`
              : isDestinationMember
                ? `주 담당자 또는 협업자로 배정된 ${config.teamName} 업무만 확인합니다.`
                : `${currentDepartment}에서 ${config.teamName}으로 보낸 요청과 진행 상태를 확인합니다.`
          }
          actions={
            <>
              <Badge variant={canManage ? 'default' : 'muted'}>
                {canManage
                  ? '업무 관리 담당자 화면'
                  : isDestinationMember
                    ? '배정받은 직원 화면'
                    : `${currentDepartment} 요청자 화면`}
              </Badge>
              {canCreate && (
                <Button type="button" onClick={() => openForm()}>
                  <Plus className="size-4" />
                  업무 등록
                </Button>
              )}
            </>
          }
        />

        <div className="mb-5 rounded-lg border border-border bg-muted/30 px-4 py-3 text-sm">
          <span className="font-medium">
            현재 {currentDepartment} 소속과 지정된 권한을 기준으로{' '}
            {canManage
              ? `${config.teamName} 업무 관리 담당자의 접수·배정 화면`
              : isDestinationMember
                ? `${config.teamName} 배정 업무를 확인하는 개인 업무 화면`
                : `${config.teamName}으로 요청하는 화면`}
            을 표시하고 있습니다.
          </span>
          <span className="ml-2 text-muted-foreground">
            접수·배정 화면은 직책·직급이 아니라 지정된 업무 관리 권한에 따라 표시됩니다.
            배정받은 직원은 자신의 업무를 확인합니다. 다른 부서에 요청하려면
            그 부서의 작업 요청으로 이동하세요.
          </span>
        </div>

        {flashMessage && !storage.saving && !storage.error ? (
          <div className="mb-5 flex items-start gap-3 rounded-lg border border-success/30 bg-success/10 px-4 py-3 text-sm text-success">
            <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
            <span>{flashMessage}</span>
          </div>
        ) : null}
        {finalApproval.error && !detailRequestId && <p role="alert" className="mb-5 text-sm text-danger">{finalApproval.error.message}</p>}

        {stats.length > 0 ? (
          <div
            className={cn(
              'mb-5 grid gap-3',
              canManage ? 'sm:grid-cols-2 xl:grid-cols-4' : 'sm:grid-cols-2 xl:grid-cols-4',
            )}
          >
            {stats.map((stat) => (
              <Card key={stat.label}>
                <CardContent className="p-4">
                  <p className="text-xs font-medium text-muted-foreground">
                    {stat.label}
                  </p>
                  <p className="mt-1 text-2xl font-semibold">{stat.value}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {stat.description}
                  </p>
                </CardContent>
              </Card>
            ))}
          </div>
        ) : null}

        <div className="mb-3 flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant={brandFilter === 'all' ? 'secondary' : 'outline'}
            onClick={() => setBrandFilter('all')}
          >
            전체
          </Button>
          <Button
            type="button"
            size="sm"
            variant={brandFilter === 'undecided' ? 'secondary' : 'outline'}
            onClick={() => setBrandFilter('undecided')}
          >
            브랜드 미정
          </Button>
          {brands.map((brand) => (
            <Button
              key={brand.id}
              type="button"
              size="sm"
              variant={brandFilter === brand.id ? 'secondary' : 'outline'}
              onClick={() => setBrandFilter(brand.id)}
            >
              {brand.name}
            </Button>
          ))}
        </div>

        <div className="mb-5 flex flex-wrap gap-2 border-b border-border pb-3">
          {listSections.map((section) => (
            <Button
              key={section.id}
              type="button"
              size="sm"
              variant={allowedSection === section.id ? 'secondary' : 'ghost'}
              onClick={() => setListSection(section.id)}
            >
              {section.id === 'inbox' ? <Inbox className="size-3.5" /> : null}
              {section.id === 'team' ? <Users className="size-3.5" /> : null}
              {section.id === 'mine' ? (
                <BriefcaseBusiness className="size-3.5" />
              ) : null}
              {section.id === 'sent' ? <Send className="size-3.5" /> : null}
              {section.id === 'completed' ? (
                <CheckCircle2 className="size-3.5" />
              ) : null}
              {section.label}
              {section.count != null ? (
                <span className="rounded-full bg-background px-1.5 py-0.5 text-[10px] text-muted-foreground">
                  {section.count}
                </span>
              ) : null}
            </Button>
          ))}
        </div>

        {allowedSection === 'inbox' ? (
            <div className="space-y-8">
              <section className="space-y-3">
                <div className="flex flex-wrap items-end justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-semibold">아직 확인 안 함</h3>
                      <Badge variant="outline">{unreviewedRequests.length}건</Badge>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      아직 열어보지 않은 새 요청입니다. 상세를 열면 검토 중으로
                      넘어갑니다.
                    </p>
                  </div>
                </div>
                {unreviewedRequests.length > 0 ? (
                  <div className="space-y-3">
                    {unreviewedRequests.map((request) =>
                      renderRequestRow(request, 'queue'),
                    )}
                  </div>
                ) : (
                  <p className="rounded-lg border border-dashed border-border px-4 py-6 text-sm text-muted-foreground">
                    아직 확인하지 않은 요청이 없습니다.
                  </p>
                )}
              </section>

              <section className="space-y-3 border-t border-border pt-6">
                <div className="flex flex-wrap items-end justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-semibold">검토 중</h3>
                      <Badge variant="warning">{reviewingRequests.length}건</Badge>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      대화를 시작한 요청입니다. 조율이 끝나면 수락하거나
                      반려하세요.
                    </p>
                  </div>
                </div>
                {reviewingRequests.length > 0 ? (
                  <div className="space-y-3">
                    {reviewingRequests.map((request) =>
                      renderRequestRow(request, 'queue'),
                    )}
                  </div>
                ) : (
                  <p className="rounded-lg border border-dashed border-border px-4 py-6 text-sm text-muted-foreground">
                    검토 중인 요청이 없습니다.
                  </p>
                )}
              </section>

              <section className="space-y-3 border-t border-border pt-6">
                <div className="flex flex-wrap items-end justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-semibold">완료 확인</h3>
                      <Badge variant="warning">
                        {completionReviewRequests.length}건
                      </Badge>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      배정받은 직원이 완료를 요청한 업무입니다. 수락하면 요청자가
                      결과를 확인합니다.
                    </p>
                  </div>
                </div>
                {completionReviewRequests.length > 0 ? (
                  <div className="space-y-3">
                    {completionReviewRequests.map((request) =>
                      renderRequestRow(request, 'queue'),
                    )}
                  </div>
                ) : (
                  <p className="rounded-lg border border-dashed border-border px-4 py-6 text-sm text-muted-foreground">
                    완료 확인을 기다리는 업무가 없습니다.
                  </p>
                )}
              </section>
            </div>
        ) : null}

        {allowedSection === 'team' ? (
          <WorkRequestTeamBoard
            unassigned={unassignedTeamRequests}
            assigned={activeTeamRequests}
            teamMembers={teamMembers}
            selfId={selfId}
            departmentLabel={departmentLabel}
            requesterLabel={requesterLabel}
            memberLabel={memberLabel}
            onOpen={openRequest}
            currentWorkByMember={currentWorkByMember}
            workDurationByMember={Object.fromEntries(
              Object.entries(currentWorkByMember).map(([memberId, requestId]) => [
                memberId,
                workDurationLabel(memberId, requestId),
              ]),
            )}
            onAssign={(requestId, patch) => {
              updateRequest(requestId, patch)
              setFlashMessage('작업 예정과 담당자를 반영했습니다.')
            }}
          />
        ) : null}

        {allowedSection === 'mine' ? (
          myActiveTasks.length > 0 || canManage ? (
            <div className="space-y-6">
              {myActiveTasks.length > 0 ? (
                (() => {
                  const mounted = myTodoTasks.find(
                    (request) =>
                      request.id === currentWorkByMember[selfId],
                  )
                  return (
                    <section className="rounded-xl border border-primary/30 bg-primary/5 p-4">
                      <div className="mb-3 flex items-center gap-2">
                        <Pin className="size-4 text-primary" />
                        <h3 className="font-semibold">지금 하는 업무</h3>
                      </div>
                      <p className="mb-4 text-xs text-muted-foreground">
                        여기에 장착한 업무가 오늘 하고 있는 일입니다. 다른 업무로
                        바꾸려면 아래 목록에서 갈아 끼우면 됩니다. 팀 현황에도
                        그대로 보입니다.
                      </p>
                      {mounted ? (
                        <div className="rounded-lg border border-primary/40 bg-card p-4">
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="min-w-0">
                              <Badge variant="default">장착 중</Badge>
                              <p className="mt-2 font-semibold">
                                {mounted.values.title}
                              </p>
                              <p className="mt-1 text-sm text-muted-foreground">
                                작업 예정{' '}
                                {mounted.plannedStart
                                  ? `${formatCompactDate(requestPlannedRange(mounted).start)} → ${formatCompactDate(requestPlannedRange(mounted).end)}`
                                  : '미정'}
                              </p>
                            </div>
                            <div className="flex shrink-0 flex-wrap gap-2">
                              {mounted.assignee === selfId &&
                              mounted.status === 'inProgress' ? (
                                <Button
                                  type="button"
                                  variant="secondary"
                                  size="sm"
                                  onClick={() => requestCompletion(mounted)}
                                >
                                  완료 요청
                                </Button>
                              ) : null}
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={unmountCurrentWork}
                              >
                                빼기
                              </Button>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <p className="rounded-lg border border-dashed border-primary/30 bg-card px-4 py-8 text-center text-sm text-muted-foreground">
                          아직 장착한 업무가 없습니다. 아래 목록에서 장착하세요.
                        </p>
                      )}
                    </section>
                  )
                })()
              ) : null}
              <div
                className={
                  canManage
                    ? 'grid items-start gap-4 lg:grid-cols-[18rem_minmax(0,1fr)]'
                    : undefined
                }
              >
                {canManage ? (
                  <WorkRequestScratchTodos
                    owner={owner}
                    profileId={profile?.id}
                  />
                ) : null}
                <section className="space-y-3">
                  <div className="flex items-center gap-2">
                    <h3 className="font-semibold">할 일</h3>
                    <Badge variant="muted">{myTodoTasks.length}건</Badge>
                  </div>
                  {myTodoTasks.length > 0 ? (
                    <div className="space-y-3">
                      {myTodoTasks.map((request) =>
                        renderRequestRow(request, 'mine'),
                      )}
                    </div>
                  ) : (
                    <p className="rounded-lg border border-dashed border-border px-4 py-6 text-sm text-muted-foreground">
                      {canManage
                        ? '배정된 요청이 없으면 왼쪽 간단 할 일에 적어두면 됩니다.'
                        : '지금 할 일이 없습니다.'}
                    </p>
                  )}
                </section>
              </div>
              {myActiveTasks.length > 0 ? (
                <section className="space-y-3 border-t border-border pt-6">
                  <div className="flex items-center gap-2">
                    <h3 className="font-semibold">완료 요청 대기</h3>
                    <Badge variant="warning">
                      {myCompletionPendingTasks.length}건
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    완료를 요청한 뒤 업무 관리 담당자 또는 요청자 확인을 기다리는 업무입니다.
                  </p>
                  {myCompletionPendingTasks.length > 0 ? (
                    <div className="space-y-3">
                      {myCompletionPendingTasks.map((request) =>
                        renderRequestRow(request, 'mine'),
                      )}
                    </div>
                  ) : (
                    <p className="rounded-lg border border-dashed border-border px-4 py-6 text-sm text-muted-foreground">
                      완료 확인을 기다리는 업무가 없습니다.
                    </p>
                  )}
                </section>
              ) : null}
            </div>
          ) : (
            renderEmptyState(
              '현재 배정된 업무가 없습니다.',
              '업무 관리 담당자가 주 담당자 또는 협업자로 배정한 업무만 여기에 표시됩니다.',
            )
          )
        ) : null}

        {allowedSection === 'sent' ? (
          sentRequests.length > 0 ? (
            <div className="space-y-3">
              {sentRequests.map((request) =>
                renderRequestRow(request, 'sent'),
              )}
            </div>
          ) : (
            renderEmptyState(
              '보낸 요청이 없습니다.',
              `${currentDepartment}에서 ${config.teamName}으로 보낸 요청이 여기에 표시됩니다.`,
            )
          )
        ) : null}

        {allowedSection === 'deleted' && (deletedRequests.length ? <div className="space-y-3">{deletedRequests.map(request => renderRequestRow(request, 'sent'))}</div>
          : renderEmptyState('삭제 이력이 없습니다.', '삭제된 업무는 이 목록에서 다시 확인할 수 있습니다.'))}

        {allowedSection === 'completed' ? (
          <WorkRequestCompletedPanel
            canManage={canManage}
            requests={completedRequests}
            teamMembers={teamMembers}
            from={completedFrom}
            to={completedTo}
            onFromChange={setCompletedFrom}
            onToChange={setCompletedTo}
            workDurationLabel={workDurationLabel}
            workDurationMs={workDurationMs}
            departmentLabel={departmentLabel}
            requesterLabel={requesterLabel}
            onOpen={openRequest}
          />
        ) : null}

        <p className="mt-4 text-xs text-muted-foreground">
          요청과 진행 상황은 서버에 저장됩니다. 본인 요청과 배정된 업무만 표시됩니다.
        </p>
        {renderDetailPanel()}
        {acceptingRequest ? (
          <WorkRequestAcceptDialog
            request={acceptingRequest}
            selfId={selfId}
            teamMembers={teamMembers}
            onClose={() => setAcceptRequestId(null)}
            onConfirm={(decision) => acceptRequest(acceptingRequest, decision)}
          />
        ) : null}
        {reviewConfirmRequest ? (
          <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
            <button
              type="button"
              aria-label="닫기"
              className="absolute inset-0 bg-black/40"
              onClick={() => setReviewConfirmId(null)}
            />
            <div
              role="dialog"
              aria-modal="true"
              className="relative z-10 w-full max-w-md rounded-xl border border-border bg-card p-5 shadow-2xl"
            >
              <h2 className="text-base font-semibold">검토를 시작할까요?</h2>
              <p className="mt-2 text-sm text-muted-foreground">
                해당 요청건이 검토 중으로 넘어갑니다.
              </p>
              <div className="mt-5 flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setReviewConfirmId(null)}
                >
                  취소
                </Button>
                <Button
                  type="button"
                  onClick={() => startReview(reviewConfirmRequest)}
                >
                  상세 열기
                </Button>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    )
  }

  function renderDetailPanel() {
    if (!selectedRequest) return null
    const categoryWorkflow = selectedRequest.visualCategoryWorkflow
    const status = workRequestStatusMeta(selectedRequest)
    const dueDate =
      selectedRequest.confirmedDueDate || selectedRequest.values.dueDate
    const deadline = deadlineLabel(dueDate)
    const selectedConfig = WORK_REQUEST_CONFIG[selectedRequest.owner]
    const isSelfRequest =
      (selectedRequest.requesterId === selfId)
    const canManageSelected =
      canManage && selectedRequest.owner === owner && !(categoryWorkflow && personal && isSelfRequest)
    const isPrimaryAssignee = selectedRequest.assignee === selfId
    const isCollaborator =
      selectedRequest.collaborators.includes(selfId)
    const awaitingFinalApproval = visualFinalPending(selectedRequest)
    const showFinalApproval = selectedRequest.owner === 'design' && (Boolean(categoryWorkflow || selectedRequest.visualFinalApproval) ||
      (finalApprovalEnabled && !isClosedStatus(selectedRequest.status)))
    const discussionSupervisor = visualFinalApprover(categoryWorkflow ?? selectedRequest.visualFinalApproval, activeSupervisorIds)
    const isDiscussionSupervisor = activeSupervisorIds.includes(selfId) && (!discussionSupervisor || discussionSupervisor === selfId)
    const memberName = (id: string) => storage.directoryMembers.find(person => person.id === id)?.displayName?.trim() || '기존 직원'
    const canEdit = !noticeOnly && session?.user.id === selfId && canEditWorkRequestContent(selectedRequest, selfId)
    const canEditInternal = !noticeOnly && session?.user.id === selfId && isSelfRequest && Boolean(categoryWorkflow)
      && selectedRequest.kind === 'internal' && ['inProgress', 'waiting', 'completionConfirm'].includes(selectedRequest.status)
    const editableDetails = !noticeOnly && profile?.status === 'active' && session?.user.id === selfId && !isClosedStatus(selectedRequest.status)
    const canEditOwnFields = canEdit && selectedRequest.status === 'requested' || canEditInternal
    const chatRooms = visibleChatRooms(selectedRequest, {
      canManage: canManageSelected,
      isRequester: isSelfRequest,
      selfId: selfId,
      teamMembers,
      teamName: selectedConfig.teamName,
      requesterDepartmentLabel: departmentLabel(
        selectedRequest.requesterDepartment,
      ),
    })
    const initialCategory = searchParams.get('visualTab')

    async function saveVisualEdit(patch: Partial<WorkRequestRecord>) {
      if (!selectedRequest || !editableDetails || storage.saving) return false
      updateRequest(selectedRequest.id, patch)
      return storage.waitForSaves()
    }

    const headerActions = (
      <>
            {canEdit && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => openForm(selectedRequest)}
                >
                  <Pencil className="size-4" />
                  수정
                </Button>
            )}
            {selectedRequest.owner !== 'design' && isSelfRequest && selectedRequest.status === 'requested' && !noticeOnly && (
                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  onClick={() => deleteRequest(selectedRequest)}
                >
                  <Trash2 className="size-4" />
                  삭제
                </Button>
            )}
            {canManageSelected && (!categoryWorkflow || selectedRequest.kind !== 'internal') &&
            (selectedRequest.status === 'requested' ||
              selectedRequest.status === 'reviewing') ? (
              <>
                {!categoryWorkflow && <Button
                  type="button"
                  size="sm"
                  onClick={() => setAcceptRequestId(selectedRequest.id)}
                >
                  수락
                </Button>}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => rejectRequest(selectedRequest)}
                >
                  반려
                </Button>
              </>
            ) : null}
            {!categoryWorkflow && canManageSelected &&
            selectedRequest.status === 'completionReview' ? (
              <>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => acceptCompletion(selectedRequest)}
                >
                  완료 수락
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    rejectCompletion(selectedRequest, selectedRequest.assignee)
                  }
                >
                  반려
                </Button>
              </>
            ) : null}
            {!categoryWorkflow && isSelfRequest && selectedRequest.status === 'completionConfirm' && !awaitingFinalApproval ? (
              <>
                <Button
                  type="button"
                  size="sm"
                  disabled={finalApprovalCheckPending || finalApproval.isPending}
                  onClick={() => confirmCompletion(selectedRequest)}
                >
                  결과 확인
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    rejectCompletion(selectedRequest, REQUESTER_CHAT_ROOM)
                  }
                >
                  반려
                </Button>
              </>
            ) : null}
            <WorkRequestCancellation request={selectedRequest} canManage={canManageSelected} disabled={storage.saving} visualDelete={selectedRequest.owner === 'design'} />
      </>
    )

    const legacyHeader = (
      <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">
            {selectedRequest.id} · {departmentLabel(selectedRequest.requesterDepartment)} {requesterLabel(selectedRequest)} → {selectedConfig.teamName}
          </p>
          <h2 className="mt-1 truncate text-lg font-semibold">{selectedRequest.values.title}</h2>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {headerActions}
          <Button type="button" variant="outline" size="icon" aria-label="상세 닫기" onClick={closeRequest}>
            <X className="size-4" />
          </Button>
        </div>
      </div>
    )

    const notice = <>
      {!visualDetail && legacyContentNotice.error && <div className="flex items-center gap-2" role="alert">
        <span className="text-sm text-danger">수정 알림 읽음 상태를 저장하지 못했습니다.</span>
        <Button type="button" size="sm" variant="outline" onClick={legacyContentNotice.retry}>다시 시도</Button>
      </div>}
      {owner === 'design' && visualSettings.isError && <div className="flex flex-wrap items-center gap-2 text-sm text-danger">
        <p role="alert">총괄 관리자 설정을 불러오지 못했습니다.</p>
        <Button type="button" variant="outline" size="sm" onClick={retrySettings}>설정 다시 조회</Button>
      </div>}
      {flashMessage && (
          <div className="flex items-start gap-3 rounded-lg border border-success/30 bg-success/10 px-4 py-3 text-sm text-success">
            <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
            <span>{flashMessage}</span>
          </div>
      )}
      {showFinalApproval && !categoryWorkflow && <VisualFinalApprovalPanel key={`${selfId}:${selectedRequest.id}`} request={selectedRequest}
        activeSupervisorIds={activeSupervisorIds} viewerId={selfId} canManage={canManageSelected}
        busy={storage.saving || finalApproval.isPending || finalApprovalCheckPending}
        error={finalApproval.variables?.request.id === selectedRequest.id ? finalApproval.error?.message : undefined}
        memberName={memberName} onAction={(action, value) => runFinalApproval(selectedRequest, action, value)} />}
    </>

    const references = selectedRequest.values.referenceFiles.filter(
      item => !blockHasFile(selectedRequest.values.blocks, item.file),
    )
    const referenceCards = references.length ? (
      <div>
        {!visualDetail && <p className="text-xs text-muted-foreground">참고 파일</p>}
        <div className={cn('space-y-2', !visualDetail && 'mt-2')}>
          {references.map(item => isImageFile(item.file)
            ? <ResizableImage key={item.id} file={item.file} downloadable={Boolean(visualDetail)} widthPercent={item.widthPercent} heightPx={item.heightPx} />
            : <FileAttachmentCard key={item.id} file={item.file} downloadable={Boolean(visualDetail)} />)}
        </div>
      </div>
    ) : null

    const workConversation = (!visualDetail || selectedRequest.messages.some(message => chatRooms.some(room => room.id === message.roomId))) && <WorkRequestChat
      className={visualDetail ? 'h-80' : 'h-[32rem]'}
      requestId={selectedRequest.id}
      rooms={chatRooms}
      messages={selectedRequest.messages}
      selfId={selfId}
      canWrite={!visualDetail && canWriteChat(selectedRequest)}
      onSend={(body, roomId) => addMessage(selectedRequest.id, body, roomId)}
    />

    const management = (
        <div className="space-y-6">
          <div className="space-y-6">
            <Card>
              <CardHeader>
                <div className="flex flex-wrap gap-2">
                  <Badge variant={status.variant}>{status.label}</Badge>
                  <Badge
                    variant={
                      isBrandUndecided(selectedRequest) ? 'warning' : 'muted'
                    }
                  >
                    {brandLabelForRequest(selectedRequest, brands)}
                  </Badge>
                  {selectedRequest.managerPriority ? (
                    <Badge
                      variant={
                        PRIORITY_META[selectedRequest.managerPriority].variant
                      }
                    >
                      {PRIORITY_META[selectedRequest.managerPriority].label}{' '}
                      우선순위
                    </Badge>
                  ) : (
                    <Badge variant="muted">우선순위 검토 전</Badge>
                  )}
                </div>
              </CardHeader>
              <CardContent className="space-y-5">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <p className="text-xs text-muted-foreground">브랜드</p>
                    {isBrandUndecided(selectedRequest) ? (
                      <div className="mt-1 space-y-2">
                        <p className="text-sm font-medium">브랜드 미정</p>
                        <p className="text-xs text-muted-foreground">
                          브랜드가 정해지기 전에는 상품·기획안을 만들지 않습니다.
                        </p>
                        {canManageSelected ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <Select
                              value={formBrandId}
                              onChange={(e) => setFormBrandId(e.target.value)}
                            >
                              <option value="">브랜드 선택</option>
                              {brands.map((brand) => (
                                <option key={brand.id} value={brand.id}>
                                  {brand.name}
                                </option>
                              ))}
                            </Select>
                            <Button
                              type="button"
                              size="sm"
                              disabled={!formBrandId}
                              onClick={() => {
                                const selected = brands.find(
                                  (brand) => brand.id === formBrandId,
                                )
                                if (!selected) return
                                updateRequest(selectedRequest.id, {
                                  brandId: selected.id,
                                  brandDecidedAt: new Date().toISOString(),
                                  brandDecidedBy: selfId,
                                })
                                setFlashMessage(
                                  `${selected.name} 브랜드로 확정했습니다.`,
                                )
                              }}
                            >
                              브랜드 확정
                            </Button>
                          </div>
                        ) : null}
                      </div>
                    ) : (
                      <div className="mt-1 space-y-2">
                        <p className="text-sm font-medium">
                          {brandLabelForRequest(selectedRequest, brands)}
                        </p>
                        {brands.find((brand) => brand.id === selectedRequest.brandId) ? (
                          <Link
                            to={`/products?brands=${encodeURIComponent(brands.find((brand) => brand.id === selectedRequest.brandId)?.slug ?? '')}`}
                            className="text-xs text-primary hover:underline"
                          >
                            브랜드 상품 보기
                          </Link>
                        ) : null}
                        <p className="text-xs text-muted-foreground">
                          연결된 데이터가 생긴 뒤에는 브랜드를 직접 바꾸지 않고
                          잘못된 데이터를 중지한 뒤 올바른 브랜드에 새로 만듭니다.
                        </p>
                      </div>
                    )}
                  </div>
                  <div className="sm:col-span-2">
                    <p className="text-xs text-muted-foreground">부서 요청자</p>
                    <p className="mt-1 text-sm font-medium">
                      {departmentLabel(selectedRequest.requesterDepartment)} ·{' '}
                      {requesterLabel(selectedRequest)}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">요청 희망일</p>
                    <p className="mt-1 text-sm font-medium">
                      {formatDate(selectedRequest.values.dueDate)}
                    </p>
                    {!selectedRequest.confirmedDueDate ? (
                      <div className="mt-1.5 flex items-center gap-1.5">
                        <Badge variant={deadline.variant}>
                          {deadline.label}
                        </Badge>
                      </div>
                    ) : null}
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">확정 마감일</p>
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      <p className="text-sm font-medium">
                        {formatDate(selectedRequest.confirmedDueDate)}
                      </p>
                      {selectedRequest.confirmedDueDate ? (
                        <Badge variant={deadline.variant}>{deadline.label}</Badge>
                      ) : null}
                    </div>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">담당자</p>
                    <p className="mt-1 text-sm font-medium">
                      {memberLabel(selectedRequest.assignee)}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">작업 예정</p>
                    <p className="mt-1 text-sm font-medium">
                      {selectedRequest.plannedStart
                        ? `${formatDate(requestPlannedRange(selectedRequest).start)} → ${formatDate(requestPlannedRange(selectedRequest).end)}`
                        : '미배정'}
                    </p>
                  </div>
                  {canManageSelected ? (
                  <div>
                    <p className="text-xs text-muted-foreground">실질 작업</p>
                    <p className="mt-1 text-sm font-medium tabular-nums">
                      {[
                        selectedRequest.assignee,
                        ...selectedRequest.collaborators,
                      ]
                        .filter(Boolean)
                        .filter((id, index, list) => list.indexOf(id) === index)
                        .map((memberId) => {
                          const duration = workDurationLabel(
                            memberId,
                            selectedRequest.id,
                          )
                          const doing =
                            currentWorkByMember[memberId] === selectedRequest.id
                          return `${memberLabel(memberId)} ${duration}${doing ? ' · 지금 하는 중' : ''}`
                        })
                        .join(' / ') || '기록 없음'}
                    </p>
                  </div>
                  ) : null}
                </div>
                {selectedRequest.collaborators.length > 0 ? (
                  <div>
                    <p className="text-xs text-muted-foreground">협업자</p>
                    <p className="mt-1 text-sm font-medium">
                      {selectedRequest.collaborators
                        .map(memberLabel)
                        .join(', ')}
                    </p>
                  </div>
                ) : null}
                {!visualDetail && <div className="space-y-5">
                  {splitBodyParts(selectedRequest.values.blocks).map((part, index) => {
                    if (part.type === 'file') {
                      return (
                        <FileAttachmentCard
                          key={part.file.id}
                          file={part.file.file}
                        />
                      )
                    }
                    return (
                      <BodyFlow
                        key={part.text.id}
                        flowIndex={index}
                        text={part.text}
                        images={part.images}
                        readOnly
                        heights={{}}
                      />
                    )
                  })}
                </div>}
                {!visualDetail && referenceCards}
              </CardContent>
            </Card>
          </div>

          <div className="space-y-6">
            {canManageSelected &&
              selectedRequest.status === 'accepted' &&
              !selectedRequest.assignee ? (
              <Card>
                <CardHeader>
                  <CardTitle>미배정</CardTitle>
                  <CardDescription>
                    팀 업무 일정표에서 구성원 행으로 끌어다 놓으면 담당자와 작업
                    예정 기간이 정해집니다.
                  </CardDescription>
                </CardHeader>
              </Card>
            ) : (isPrimaryAssignee || isCollaborator) &&
              selectedRequest.owner === owner ? (
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <BriefcaseBusiness className="size-4" />
                    내 업무 처리
                  </CardTitle>
                  <CardDescription>
                    {isPrimaryAssignee
                      ? '주 담당자로 배정된 업무입니다. 진행 상태를 직접 변경할 수 있습니다.'
                      : '협업자로 참여 중인 업무입니다. 주 담당자가 전체 상태를 관리합니다.'}
                  </CardDescription>
                </CardHeader>
                {isPrimaryAssignee ? (
                  <CardContent className="space-y-3">
                    {isCompletionPending(selectedRequest.status) ? (
                      <p className="text-sm text-muted-foreground">
                        {awaitingFinalApproval ? '총괄 관리자 승인을 기다립니다.' : selectedRequest.status === 'completionReview'
                          ? '완료를 요청했습니다. 업무 관리 담당자 확인을 기다립니다.'
                          : '업무 관리 담당자 확인이 끝났습니다. 요청자 확인을 기다립니다.'}
                      </p>
                    ) : (
                      <>
                        <label className="block space-y-1.5">
                          <span className="text-sm font-medium">진행 상태</span>
                          <Select
                            className="w-full"
                            value={selectedRequest.status}
                            onChange={(event) =>
                              updateRequest(selectedRequest.id, {
                                status: event.target.value as RequestStatus,
                              })
                            }
                          >
                            <option value="accepted">시작 전</option>
                            <option value="inProgress">진행 중</option>
                            <option value="waiting">보류</option>
                          </Select>
                        </label>
                        {selectedRequest.status === 'inProgress' ? (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={finalApprovalCheckPending || finalApproval.isPending}
                            onClick={() => requestCompletion(selectedRequest)}
                          >
                            {selectedRequest.kind === 'internal' && isSelfRequest ? (finalApprovalEnabled ? '최종 승인 요청' : '업무 완료') : '완료 요청'}
                          </Button>
                        ) : null}
                        <p className="text-xs text-muted-foreground">
                          {finalApprovalEnabled ? '총괄 관리자가 최종 승인하면 완료됩니다.' : selectedRequest.kind === 'internal' && isSelfRequest ? '본인이 등록하고 담당하는 자체 업무는 직접 완료합니다.' : '완료 요청 후 기존 업무 검수와 요청자 확인을 거쳐 완료됩니다.'}
                        </p>
                      </>
                    )}
                  </CardContent>
                ) : null}
              </Card>
            ) : !canManageSelected ? (
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Clock3 className="size-4" />
                    부서 검토
                  </CardTitle>
                  <CardDescription>
                    {selectedConfig.teamName} 업무 관리 담당자가 대화로 검토한 뒤
                    수락하고 일정표에서 배정합니다.
                  </CardDescription>
                </CardHeader>
              </Card>
            ) : null}

            {selectedRequest.completionResult?<Card><CardContent className="p-4"><h3 className="font-medium">완료 결과</h3><p className="mt-2 whitespace-pre-wrap text-sm">{selectedRequest.completionResult}</p></CardContent></Card>:null}
            {!visualDetail && selectedRequest.values.visualRequest?.categories.some(category => Object.values(category.fields).some(Boolean)) ? <Card><CardContent className="space-y-4 p-5">{selectedRequest.values.visualRequest.categories.map(category => <section key={category.id}><h3 className="text-sm font-semibold">{category.label}</h3><dl className="mt-2 space-y-2 text-sm">{Object.entries(category.fields).filter(([, value]) => value).map(([id, value]) => <div key={id}><dt className="text-xs text-muted-foreground">{category.fieldLabels?.[id] ?? id}</dt><dd className="whitespace-pre-wrap break-words">{value}</dd></div>)}</dl></section>)}</CardContent></Card> : null}
            {!visualDetail && <WorkRequestCategoryAssignments key={`${selfId}:${selectedRequest.id}`} request={selectedRequest} members={teamMembers} canManage={canManageSelected} busy={storage.saving} />}
            {!visualDetail && workConversation}

          </div>
        </div>
    )

    return (
      <div className="fixed inset-0 z-50">
        <button
          type="button"
          aria-label="상세 닫기"
          className="absolute inset-0 bg-black/20"
          onClick={closeRequest}
        />
        {visualDetail ? <VisualWorkRequestDrawer
          key={`${selfId}:${selectedRequest.id}:${initialCategory ?? ''}`}
          requestId={selectedRequest.id}
          requestRevision={selectedRequest.revision}
          title={selectedRequest.values.title}
          detail={visualDetail}
          initialCategory={initialCategory}
          viewerId={selfId}
          canManage={canManageSelected}
          isRequester={isSelfRequest}
          requesterView={personal && isSelfRequest}
          isDiscussionSupervisor={isDiscussionSupervisor}
          summary={{
            requesterDepartment: departmentLabel(selectedRequest.requesterDepartment),
            requesterName: selectedRequest.values.requester?.trim() || '미입력',
            requesterPosition: selectedRequest.values.requesterPosition?.trim()
              || storage.directoryMembers.find(person => person.id === selectedRequest.requesterId)?.position?.trim()
              || storage.directoryMembers.find(person => person.id === selectedRequest.requesterId)?.jobGrade?.trim()
              || '',
            status: selectedRequest.status,
            requestedAt: selectedRequest.createdAt,
            dueDate,
            brand: brandLabelForRequest(selectedRequest, brands),
          }}
          onClose={closeRequest}
          headerActions={headerActions}
          notice={notice}
          mainReferences={referenceCards}
          renderMain={editableDetails && (canEdit || canEditInternal) ? children => <VisualInlineMain
            blocks={splitVisualSections(selectedRequest.values.blocks).get('main') ?? []}
            revision={selectedRequest.revision} disabled={storage.saving} save={async (blocks, revision) => {
              if (selectedRequest.revision !== revision) return false
              const firstCategory = selectedRequest.values.blocks.findIndex(block => Boolean(visualSectionId(block)))
              return saveVisualEdit({ values: { ...selectedRequest.values,
                blocks: firstCategory < 0 ? blocks : [...blocks, ...selectedRequest.values.blocks.slice(firstCategory)],
              } })
            }}>{children}</VisualInlineMain> : undefined}
          renderDueDate={editableDetails && (canManageSelected || canEditOwnFields) ? children => <VisualInlineValue
            label="마감 날짜" value={visualWorkDate(dueDate)?.isoDate ?? ''} disabled={storage.saving}
            renderInput={(value, setValue) => <Input aria-label="마감 날짜" className="min-w-0 px-1.5 text-xs" type="date" value={value}
              disabled={storage.saving} onChange={event => setValue(event.target.value)} />}
            save={value => {
              const date = replaceVisualWorkDate(dueDate, value)
              return saveVisualEdit(canManageSelected ? { confirmedDueDate: date } : { values: { ...selectedRequest.values, dueDate: date } })
            }}>{children}</VisualInlineValue> : undefined}
          renderBrand={editableDetails && (canEditOwnFields || (canManageSelected && isBrandUndecided(selectedRequest))) && brands.length > 0
            ? children => <VisualInlineValue label="브랜드" value={selectedRequest.brandId} disabled={storage.saving}
              renderInput={(value, setValue) => <Select aria-label="브랜드" className="min-w-0 text-xs" value={value} disabled={storage.saving}
                onChange={event => setValue(event.target.value)}><option value="">브랜드 선택</option>
                {brands.map(brand => <option key={brand.id} value={brand.id}>{brand.name}</option>)}
              </Select>}
              save={brandId => brands.some(brand => brand.id === brandId) ? saveVisualEdit({ brandId }) : Promise.resolve(false)}>{children}</VisualInlineValue> : undefined}
          management={categoryWorkflow ? undefined : management}
          workflow={categoryWorkflow ? { data: categoryWorkflow, request: selectedRequest, supervisors: activeSupervisorIds, members: teamMembers } : undefined}
          legacyConversation={workConversation}
          memberName={memberName}
          renderBody={blocks => <RequestBodyPreview blocks={blocks} visualDetail />}
          renderAssignment={categoryId => <WorkRequestCategoryAssignments
            request={selectedRequest} members={teamMembers} canManage={canManageSelected}
            busy={storage.saving} categoryId={categoryId}
          />}
        /> : (
          <aside className="absolute inset-y-0 right-0 flex w-full max-w-xl flex-col border-l border-border bg-card shadow-2xl">
            {legacyHeader}
            <div className="min-h-0 flex-1 space-y-6 overflow-y-auto p-5">{notice}{management}</div>
          </aside>
        )}
      </div>
    )
  }

  return (
    <div ref={pageTopRef}>
        {requestFeedback}
        {storage.error?<p role="alert" className="mb-3 rounded-xl border border-danger/30 bg-card p-3 text-sm text-danger">{storage.error}<button type="button" className="ml-2 underline" onClick={()=>void storage.retry()}>다시 조회</button></p>:null}
        {storage.saving?<p role="status" className="mb-3 text-sm text-muted-foreground">서버에 저장 중...</p>:null}
        {!internal && (!personal || detailId) && !storage.managerAvailable?<p role="status" className="mb-3 rounded-xl border border-border bg-card p-3 text-sm text-muted-foreground">이 부서의 업무 관리 담당자 지정이 필요합니다. 요청은 대기 상태로 저장되며 자동 수락되지 않습니다.</p>:null}
      <form onSubmit={handleSubmit} noValidate>
        <PageHeader
          title={
            editingRequest
              ? `${config.teamName} 작업 요청 수정`
              : owner === 'design' ? internal ? 'Visual Team 업무 등록' : 'Visual Team 작업 요청' : `${config.teamName} ${internal ? '업무' : '작업 요청'} 등록`
          }
          description={owner === 'design' ? editingRequest && editingRequest.status !== 'requested' ? undefined : '작업 분류를 선택하시면 입력 창이 뜹니다. (다중 선택 가능)' : config.description}
          actions={
            <Button type="button" variant="outline" onClick={cancelEditing}>
              <ArrowLeft className="size-4" />
              돌아가기
            </Button>
          }
        />

        {owner === 'design' && (visualSettings.isPending || visualSettings.error || !visualSettings.data?.available) ? (
          <div role={visualSettings.error ? 'alert' : 'status'} className="mb-5 rounded-xl border border-border bg-card p-4 text-sm">
            {visualSettings.isPending ? '분류 설정을 불러오는 중…' : visualSettings.error ? `분류 설정 조회 실패: ${visualSettings.error.message}` : '분류 설정·자동 배정의 서버 연결이 아직 적용되지 않았습니다. 서버 적용 후 등록할 수 있습니다.'}
            {!visualSettings.isPending ? <Button type="button" size="sm" variant="outline" className="ml-3" onClick={retrySettings}>다시 조회</Button> : null}
          </div>
        ) : null}
        {Object.keys(errors).length > 0 ? (
          <div className="mb-5 flex items-start gap-3 rounded-lg border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
            <AlertCircle className="mt-0.5 size-4 shrink-0" />
            <span>필수 입력 항목을 확인해 주세요.</span>
          </div>
        ) : null}

        {owner === 'design' ? (
          <VisualRequestFields
            categories={[
              ...visualCategories.map(category => {
                const saved = editingRequest?.categoryAssignments?.find(item => item.categoryId === category.id)
                return saved ? { ...category, label: saved.label, fields: saved.formFields ?? category.fields } : category
              }),
              ...(editingRequest?.categoryAssignments ?? []).filter(saved => !visualCategories.some(category => category.id === saved.categoryId)).map(saved => ({ id: saved.categoryId, label: saved.label, enabled: false, assigneeId: saved.assigneeId, fields: saved.formFields ?? [] })),
            ]}
            visualValues={values.visualRequest}
            categoriesRequired={!editingRequest}
            categoryError={errors.categories}
            lockCategories={Boolean(editingRequest && editingRequest.status !== 'requested')}
            onVisualChange={(visual) => {
              updateValue('visualRequest', visual)
              if (errors.categories && visual.categories.some(selected => visualCategories.some(category => category.enabled && category.id === selected.id))) {
                setErrors(({ categories: _categoryError, ...remaining }) => remaining)
              }
            }}
            blocks={values.blocks}
            onChange={(blocks) => updateValue('blocks', blocks)}
            error={errors.blocks}
            requestKey={draftKey ?? 'new'}
            beforeMain={
              <Card>
                <CardContent className="grid gap-5 space-y-0 p-5 md:grid-cols-[minmax(0,1fr)_15rem]">
                  <RequestTitleAndDue
                    title={values.title}
                    dueDate={values.dueDate}
                    titleError={errors.title}
                    dueError={errors.dueDate}
                    titlePlaceholder={config.titlePlaceholder}
                    titleExample={config.titleExample}
                    onTitle={(value) => updateValue('title', value)}
                    onDue={(value) => updateValue('dueDate', value)}
                  />
                </CardContent>
              </Card>
            }
            brandPicker={
              <label className="flex flex-wrap items-center gap-4 text-xs">
                <span className="text-muted-foreground">브랜드</span>
                <Select className="h-8 w-44 text-xs" value={formBrandId} onChange={(event) => setFormBrandId(event.target.value)} disabled={Boolean(editingRequest && (editingRequest.brandId || editingRequest.status !== 'requested'))}>
                  <option value="">브랜드 미정</option>
                  {brands.map((brand) => <option key={brand.id} value={brand.id}>{brand.name}</option>)}
                </Select>
              </label>
            }
          />
        ) : null}

        {owner === 'design' && values.referenceFiles.length > 0 ? (
          <Card className="mt-6"><CardContent className="p-5">
            <ReferenceFilesField
              files={values.referenceFiles}
              contentBlocks={values.blocks}
              onChange={(files) => updateValue('referenceFiles', files)}
              onAddFiles={(incoming) => updateValue('blocks', setVisualSection(values.blocks, 'main', appendFilesToBlocks(splitVisualSections(values.blocks).get('main') ?? [], incoming, 0)))}
            />
          </CardContent></Card>
        ) : null}

        {owner !== 'design' ? (
        <Card>
          <CardContent className="space-y-5 p-5">
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">브랜드 (선택)</span>
              <Select
                value={formBrandId}
                onChange={(e) => setFormBrandId(e.target.value)}
                disabled={Boolean(editingRequest?.brandId)}
              >
                <option value="">브랜드 미정</option>
                {brands.map((brand) => (
                  <option key={brand.id} value={brand.id}>
                    {brand.name}
                  </option>
                ))}
              </Select>
              <span className="block text-xs text-muted-foreground">
                상품·기획안은 브랜드를 확정한 뒤에만 만듭니다. 이미 연결된
                데이터가 있으면 브랜드를 직접 바꾸지 않습니다.
              </span>
            </label>

            <RequestTitleAndDue
              title={values.title}
              dueDate={values.dueDate}
              titleError={errors.title}
              dueError={errors.dueDate}
              titlePlaceholder={config.titlePlaceholder}
              titleExample={config.titleExample}
              onTitle={(value) => updateValue('title', value)}
              onDue={(value) => updateValue('dueDate', value)}
            />

            <RequestBodyEditor
              blocks={values.blocks}
              error={errors.blocks}
              placeholder={config.bodyPlaceholder}
              onChange={(blocks) => updateValue('blocks', blocks)}
              appendFilesRef={appendBodyFilesRef}
            />

            <ReferenceFilesField
              files={values.referenceFiles}
              contentBlocks={values.blocks}
              onChange={(files) => updateValue('referenceFiles', files)}
              onAddFiles={(incoming) => appendBodyFilesRef.current(incoming)}
            />
          </CardContent>
        </Card>
        ) : null}

        <div className="mt-4 flex flex-col-reverse gap-3 border-t border-border py-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-muted-foreground">
            등록한 요청과 첨부는 서버에 저장됩니다.
          </p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={cancelEditing}>
              취소
            </Button>
            <Button type="submit" disabled={storage.saving || (owner === 'design' && (visualSettings.isPending || visualSettings.isError || !visualSettings.data?.available))}>
              {editingRequest ? '수정 내용 저장' : internal
                ? owner === 'design' ? '업무 등록' : '업무 등록 · 바로 시작'
                : '작업 요청 등록'}
            </Button>
          </div>
        </div>
      </form>
    </div>
  )
}

export function WorkRequestPage() {
  const {profile}=useAuth()
  const { owner = '' } = useParams()

  if (!isWorkRequestOwner(owner)) {
    return <Navigate to="/work" replace />
  }

  return <WorkRequestForm key={`${profile?.id??'guest'}:${owner}`} owner={owner} />
}

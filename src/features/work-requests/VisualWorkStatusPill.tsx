import type { CSSProperties } from 'react'
import { StatusPill } from '@/components/ui/status-pill'
import { VISUAL_WORK_STATUS_META, type VisualWorkStatus } from './visual-work-status'

const RED = { accent: '#e22628', foreground: '#c52022', background: '#fef4f5' }
const NEUTRAL = { accent: null, foreground: null, background: '#f2f2f2' }
const COLORS = {
  unconfirmed: RED,
  queued: { accent: '#ec8a00', foreground: '#a96000', background: '#fef9f3' },
  working: { accent: '#0095ff', foreground: '#006fbd', background: '#f2f9ff' },
  feedback: { accent: '#62aa14', foreground: '#447b08', background: '#f8fbf2' },
  revision: { accent: '#b000a8', foreground: '#a00099', background: '#f9f2fa' },
  completionPending: RED,
  paused: NEUTRAL,
  completed: NEUTRAL,
} as const satisfies Record<VisualWorkStatus, { accent: string | null; foreground: string | null; background: string }>

export function VisualWorkStatusPill({ status, description }: { status: VisualWorkStatus; description?: string }) {
  const meta = VISUAL_WORK_STATUS_META[status]
  const { accent, foreground, background } = COLORS[status]
  const darkBackground = accent ? `color-mix(in srgb, var(--color-card, Canvas) 91%, ${accent})` : 'var(--color-muted, Canvas)'
  const style: CSSProperties = {
    backgroundColor: `light-dark(${background}, ${darkBackground})`,
    borderColor: 'transparent',
    color: accent && foreground
      ? `light-dark(${foreground}, color-mix(in srgb, var(--color-foreground, CanvasText) 70%, ${accent}))`
      : undefined,
  }

  return (
    <StatusPill
      tone="muted"
      className="h-7 w-[5.875rem] shrink-0 justify-center px-2 py-0 text-center text-sm text-foreground [&>span]:hidden"
      style={style}
      title={description ?? meta.description}
    >
      {meta.label}
    </StatusPill>
  )
}

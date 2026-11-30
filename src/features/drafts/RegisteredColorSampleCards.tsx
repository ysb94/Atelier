import type { DraftColorSampleRound } from '@/lib/types'
import { colorSampleLabel } from '@/lib/drafts/sample-registration'
import { useRenderWatch } from '@/lib/diagnostics'
import { RegisteredSampleCard } from './RegisteredSampleCard'
import type { SampleWorkOrderFile } from './SampleWorkOrderFileField'

/** Reads the same saved rounds as the planning list and China work orders. */
export function RegisteredColorSampleCards({ draftId, rounds, originCountry, readOnly, saving, onRegister, onCountry, editingSampleId }: {
  draftId: string | null
  rounds: readonly DraftColorSampleRound[]; originCountry: string; readOnly?: boolean; saving?: boolean
  editingSampleId?: string
  onRegister?: (id: string, file: SampleWorkOrderFile) => Promise<void>; onCountry?: (id: string, country: string) => void
}) {
  useRenderWatch('RegisteredColorSampleCards')
  return <>{rounds.map(round => {
    const label = colorSampleLabel(round.round)
    return <RegisteredSampleCard key={round.id} draftId={draftId} id={round.id} label={label} status={round.receivedAt ? '수령' : round.returnedAt ? '발송' : '진행'} initiallyEditing={editingSampleId === round.id}
      country={round.originCountry || originCountry} url={round.url} name={round.name || `${label} 작업지시서`}
      locked={Boolean(round.id !== rounds.at(-1)?.id || round.returnedAt || round.receivedAt || round.passed)} readOnly={readOnly} saving={saving}
      onRegister={onRegister ? file => onRegister(round.id, file) : undefined} onCountry={onCountry ? country => onCountry(round.id, country) : undefined} />
  })}</>
}

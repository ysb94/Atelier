import { isTypedVisualQuestion, readVisualQuestionAnswer, splitVisualQuestionContent } from './visual-question-content'
import { splitVisualSections, visualSectionId, visualSectionTitle } from './visual-request-sections'
import { hasRequestBody, type WorkRequestRecord } from './work-request-types'

export type VisualCategoryLabels = readonly { id: string; label: string }[]

export function orderedVisualCategoryLabels(
  entries: readonly { id: string; savedLabel?: string | null; fallbackLabel?: string | null }[],
  categories: VisualCategoryLabels,
) {
  const configured = new Map(categories.map(category => [category.id, category.label]))
  const byId = new Map(entries.map(entry => [entry.id, entry]))
  const labels = [...byId.values()].map(({ id, savedLabel, fallbackLabel }) => ({
    id, label: savedLabel?.trim() || configured.get(id)?.trim() || fallbackLabel?.trim() || '이전 분류',
  }))
  const counts = new Map<string, number>()
  for (const { label } of labels) counts.set(label, (counts.get(label) ?? 0) + 1)
  const seen = new Map<string, number>()
  return labels.map(({ id, label }) => {
    if (counts.get(label) === 1) return { id, label, displayLabel: label }
    const number = (seen.get(label) ?? 0) + 1
    seen.set(label, number)
    return { id, label, displayLabel: `${label} (${number})` }
  })
}

export function visualWorkDetail(
  request: Pick<WorkRequestRecord, 'values' | 'categoryAssignments' | 'visualCategoryWorkflow'>,
  categories: VisualCategoryLabels,
) {
  const grouped = splitVisualSections(request.values.blocks)
  const saved = request.values.visualRequest?.categories ?? []
  const assignments = request.categoryAssignments ?? []
  const ids = new Set([...grouped.keys(), ...saved.map(item => item.id), ...assignments.map(item => item.categoryId),
    ...Object.keys(request.visualCategoryWorkflow?.categories ?? {}).sort()])
  ids.delete('main')
  const blocksFor = (id: string) => {
    const blocks = grouped.get(id) ?? []
    return hasRequestBody(blocks) ? blocks : []
  }
  const sections = [...ids].filter(id => /^[a-zA-Z0-9_-]{1,64}$/.test(id)).map(id => {
    const assignment = assignments.find(item => item.categoryId === id)
    const metadata = saved.find(item => item.id === id)
    const heading = request.values.blocks.find(block => visualSectionId(block) === id)
    return { id, assignment, metadata, savedLabel: metadata?.label?.trim() || assignment?.label,
      fallbackLabel: heading?.type === 'text' ? heading.text.replace(/ (?:작업 )?요청$/, '') : undefined }
  })
  const sectionsById = new Map(sections.map(section => [section.id, section]))
  return {
    main: blocksFor('main'),
    sections: orderedVisualCategoryLabels(sections, categories).map(({ id, label, displayLabel }) => {
      const { assignment, metadata } = sectionsById.get(id)!
      const definitions = new Map(assignment?.formFields?.map(field => [field.id, field]))
      const fieldLabels = new Map(Array.from(definitions, ([key, field]) => [key, field.label]))
      for (const [key, value] of Object.entries(metadata?.fieldLabels ?? {})) fieldLabels.set(key, value)
      for (const key of Object.keys(metadata?.fields ?? {})) {
        if (!fieldLabels.has(key)) fieldLabels.set(key, key)
      }
      const content = splitVisualQuestionContent(grouped.get(id) ?? [], [...fieldLabels.keys()])
      return {
        id, label, displayLabel, title: visualSectionTitle({ label }), assignment,
        blocks: hasRequestBody(content.body) ? content.body : [],
        fields: Array.from(fieldLabels, ([key, label]) => {
          const value = metadata?.fields?.[key] ?? ''
          const media = content.answers.get(key)
          const typed = media?.[0]?.visualAnswer.typed === true || isTypedVisualQuestion(definitions.get(key)?.type)
          const answerBlocks = media?.length ? readVisualQuestionAnswer(`${id}:${key}`, typed ? '' : value, media) : undefined
          return { id: key, label, value, typed, answerBlocks }
        }),
      }
    }),
  }
}

export type VisualWorkDetail = ReturnType<typeof visualWorkDetail>

const visualDateOnly = /^\d{4}-\d{2}-\d{2}$/
const seoulDateTime = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

function visualWorkTimestamp(value: string) {
  // Older inputs allow a local date and time without an offset.
  const timestamp = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(value)
    ? value.replace(' ', 'T') + '+09:00' : value
  return Date.parse(timestamp)
}

export function visualWorkDate(value: string) {
  if (!value) return null
  if (visualDateOnly.test(value)) {
    const date = new Date(value + 'T00:00:00Z')
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) return null
    const [year, month, day] = value.split('-')
    return { isoDate: value, fullDate: `${year}.${month}.${day}`, shortDate: `${month}/${day}`, time: '' }
  }
  const timestamp = visualWorkTimestamp(value)
  if (!Number.isFinite(timestamp)) return null
  const parts = Object.fromEntries(seoulDateTime.formatToParts(timestamp).map(part => [part.type, part.value]))
  return {
    isoDate: `${parts.year}-${parts.month}-${parts.day}`,
    shortDate: `${parts.month}/${parts.day}`,
    fullDate: `${parts.year}.${parts.month}.${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
  }
}

export function replaceVisualWorkDate(value: string, date: string) {
  const current = visualWorkDate(value)
  const storedDay = value.slice(0, 10)
  if (!current?.time || !visualDateOnly.test(date) || !visualDateOnly.test(storedDay) || !visualWorkDate(date)) return date
  if (current.isoDate === date) return value
  const dayOffset = Date.parse(date) - Date.parse(current.isoDate)
  return new Date(Date.parse(storedDay) + dayOffset).toISOString().slice(0, 10) + value.slice(10)
}

export function downloadVisualWorkFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.appendChild(link)
  try {
    link.click()
  } finally {
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
  }
}

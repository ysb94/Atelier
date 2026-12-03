type BoxContents = { sku?: string; name: string; perBox: number | null }

export type ChinaShipmentOutputItem = {
  sku?: string
  name: string
  packs: readonly { boxes: number | null; perBox: number | null }[]
}

type Segment =
  | { kind: 'range'; id: bigint; contents: BoxContents }
  | { kind: 'merged'; id: bigint; contents: BoxContents[] }
  | { kind: 'unboxed'; contents: BoxContents }

export const SHIPMENT_OUTPUT_PAGE_SIZE = 100n

export function indexOutputItems(items: readonly ChinaShipmentOutputItem[], merges: readonly (readonly bigint[])[]) {
  const edits = merges.flatMap(ids => {
    const contents: BoxContents[] = []
    return ids.map(id => ({ id, first: ids[0], contents }))
  }).sort((left, right) => left.id < right.id ? -1 : 1)

  let originalBoxCount = 0n
  let boxCount = 0n
  let rowCount = 0n
  let editIndex = 0
  const segments: { value: Segment; start: bigint; end: bigint; firstNumber: bigint | null }[] = []

  function append(value: Segment, count: bigint) {
    const firstNumber = value.kind === 'unboxed' ? null : boxCount + 1n
    segments.push({ value, start: rowCount, end: rowCount + count, firstNumber })
    rowCount += count
    if (firstNumber !== null) boxCount += count
  }

  for (const { sku, name, packs } of items) {
    const numbered = packs.filter(pack => pack.boxes !== null)
    if (numbered.length === 0) {
      append({ kind: 'unboxed', contents: { sku, name, perBox: packs.find(pack => pack.perBox !== null)?.perBox ?? null } }, 1n)
      continue
    }

    for (const { boxes, perBox } of numbered) {
      const contents = { sku, name, perBox }
      let next = originalBoxCount + 1n
      originalBoxCount += BigInt(boxes ?? 0)
      while (editIndex < edits.length && edits[editIndex].id <= originalBoxCount) {
        const edit = edits[editIndex++]
        if (next < edit.id) append({ kind: 'range', id: next, contents }, edit.id - next)
        edit.contents.push(contents)
        if (edit.id === edit.first) append({ kind: 'merged', id: edit.id, contents: edit.contents }, 1n)
        next = edit.id + 1n
      }
      if (next <= originalBoxCount) append({ kind: 'range', id: next, contents }, originalBoxCount - next + 1n)
    }
  }
  return { segments, rowCount, boxCount }
}

type OutputSegments = ReturnType<typeof indexOutputItems>['segments']

export function pageForOutputBox(segments: OutputSegments, id: bigint) {
  for (const segment of segments) {
    if (segment.value.kind !== 'range') continue
    const offset = id - segment.value.id
    if (offset >= 0n && offset < segment.end - segment.start) return (segment.start + offset) / SHIPMENT_OUTPUT_PAGE_SIZE
  }
  return 0n
}

export function outputPage(segments: OutputSegments, page: bigint) {
  const start = page * SHIPMENT_OUTPUT_PAGE_SIZE
  const end = start + SHIPMENT_OUTPUT_PAGE_SIZE
  const rows = []
  for (const { value, start: groupStart, end: groupEnd, firstNumber } of segments) {
    if (groupEnd <= start) continue
    if (groupStart >= end) break
    for (let row = groupStart > start ? groupStart : start; row < groupEnd && row < end; row++) {
      const offset = row - groupStart
      const number = firstNumber === null ? null : firstNumber + offset
      const id = value.kind === 'unboxed' ? null : value.id + offset
      const key = id === null ? `unboxed-${row}` : `box-${id}`
      const items = value.kind === 'merged' ? value.contents : [value.contents]
      rows.push({ key, id, number, items, merged: value.kind === 'merged' })
    }
  }
  return rows
}

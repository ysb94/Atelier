export type OrganizationDepartment = {
  name: string
  organizationGroup?: string | null
  organizationPart?: string | null
}

const legacyPart = /^(.+)_\[([^\[\]]+)\]$/
const departmentUuid = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i
const internalDepartment = /^(?:업무\s*파트\s+)?([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i

function organization(department: OrganizationDepartment) {
  if (department.organizationGroup) return { key: department.organizationGroup, part: department.organizationPart ?? null }
  const legacy = legacyPart.exec(department.name.trim())
  if (legacy) return { key: legacy[1].trim(), part: legacy[2].trim() }
  return { key: department.name.trim(), part: null }
}

export function departmentGroups<T extends OrganizationDepartment>(departments: readonly T[]) {
  const groups = new Map<string, { key: string; name: string; root?: T; parts: Array<{ record: T; name: string }> }>()
  for (const department of departments) {
    const { key, part } = organization(department)
    let group = groups.get(key)
    if (!group) {
      group = { key, name: key, parts: [] }
      groups.set(key, group)
    }
    if (part) group.parts.push({ record: department, name: part })
    else {
      group.root = department
      group.name = department.name
    }
  }
  return Array.from(groups.values(), group => ({ ...group, parts: group.parts.sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true })) }))
}

export function departmentOrganizationName(department: OrganizationDepartment) {
  const { key, part } = organization(department)
  return part ? key : department.name
}

export function organizationPartName(department: OrganizationDepartment) {
  return organization(department).part
}

export function departmentLabels<T extends OrganizationDepartment & { id: string }>(departments: readonly T[]) {
  const labels = new Map<string, string>()
  for (const group of departmentGroups(departments)) {
    if (group.root) labels.set(group.root.id, group.name)
    for (const part of group.parts) labels.set(part.record.id, `${group.name} · ${part.name}`)
  }
  return labels
}

export function createDepartmentDisplayNameResolver(
  departments: readonly (OrganizationDepartment & { id: string })[] = [],
) {
  const labels = departmentLabels(departments)
  const byId = new Map<string, string>()
  const byName = new Map<string, string>()
  for (const department of departments) {
    const label = labels.get(department.id)?.trim()
    if (!label || departmentUuid.test(label)) continue
    byId.set(department.id.toLowerCase(), label)
    byName.set(department.name.trim(), label)
  }

  return (department: string | null | undefined): string | null => {
    const name = department?.trim()
    if (!name) return null
    const id = internalDepartment.exec(name)?.[1] ?? name
    const label = byName.get(name) ?? byId.get(id.toLowerCase())
    if (label) return label
    if (departmentUuid.test(name)) return '부서명 확인 필요'
    const { key, part } = organization({ name })
    return part ? `${key} · ${part}` : name
  }
}

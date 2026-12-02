export type OrganizationDepartment = {
  name: string
  organizationGroup?: string | null
  organizationPart?: string | null
}

const legacyPart = /^(.+)_\[([^\[\]]+)\]$/
const departmentUuid = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i
const internalDepartment = /^(?:업무\s*파트\s+)?([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i
export const unresolvedDepartmentName = '부서명 확인 필요'

export function safeDepartmentName(value: string | null | undefined) {
  const name = value?.trim() ?? ''
  return departmentUuid.test(name) ? '' : name
}

function organization(department: OrganizationDepartment) {
  const group = safeDepartmentName(department.organizationGroup)
  if (group) {
    const rawPart = department.organizationPart?.trim()
    return { key: group, part: rawPart ? safeDepartmentName(rawPart) || unresolvedDepartmentName : null }
  }
  const name = safeDepartmentName(department.name)
  const legacy = legacyPart.exec(name)
  if (legacy) return { key: legacy[1].trim(), part: legacy[2].trim() }
  return { key: name, part: null }
}

export function departmentGroups<T extends OrganizationDepartment>(departments: readonly T[]) {
  const groups = new Map<string, { key: string; name: string; root?: T; parts: Array<{ record: T; name: string }> }>()
  for (const department of departments) {
    const { key: groupName, part } = organization(department)
    const key = groupName || department.name.trim()
    let group = groups.get(key)
    if (!group) {
      group = { key, name: groupName || unresolvedDepartmentName, parts: [] }
      groups.set(key, group)
    }
    if (part) group.parts.push({ record: department, name: part })
    else {
      group.root = department
      group.name = safeDepartmentName(department.name) || groupName || unresolvedDepartmentName
    }
  }
  return Array.from(groups.values(), group => ({ ...group, parts: group.parts.sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true })) }))
}

export function departmentOrganizationName(department: OrganizationDepartment) {
  const { key, part } = organization(department)
  return part ? key : safeDepartmentName(department.name) || key
}

export function departmentDisplayName(department: OrganizationDepartment) {
  const { key, part } = organization(department)
  return part ? `${key} · ${part}` : safeDepartmentName(department.name) || key || unresolvedDepartmentName
}

export function organizationPartName(department: OrganizationDepartment) {
  return organization(department).part
}

export function departmentLabels<T extends OrganizationDepartment & { id: string }>(departments: readonly T[]) {
  const labels = new Map(departments.map(department => [department.id, departmentDisplayName(department)]))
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
    const label = safeDepartmentName(labels.get(department.id))
    if (!label) continue
    byId.set(department.id.toLowerCase(), label)
    byName.set(department.name.trim(), label)
  }

  return (department: string | null | undefined): string | null => {
    const name = department?.trim()
    if (!name) return null
    const id = internalDepartment.exec(name)?.[1] ?? name
    const label = byName.get(name) ?? byId.get(id.toLowerCase())
    if (label) return label
    return departmentDisplayName({ name })
  }
}

export function profileDepartmentLabel(profile: {
  departmentId?: string | null
  departmentDisplayName?: string | null
  departmentName?: string | null
} | null | undefined, unassigned: string) {
  const displayName = safeDepartmentName(profile?.departmentDisplayName)
  if (displayName) return displayName
  const rawName = profile?.departmentName
  return rawName ? departmentDisplayName({ name: rawName }) : profile?.departmentId ? unresolvedDepartmentName : unassigned
}

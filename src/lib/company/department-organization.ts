export type OrganizationDepartment = {
  name: string
  organizationGroup?: string | null
  organizationPart?: string | null
}

const legacyPart = /^(.+)_\[([^\[\]]+)\]$/

function organization(department: OrganizationDepartment) {
  if (department.organizationGroup) return { key: department.organizationGroup, part: department.organizationPart ?? null }
  const legacy = legacyPart.exec(department.name.trim())
  if (legacy) return { key: legacy[1].trim(), part: legacy[2].trim() }
  return { key: department.name.trim(), part: null }
}

export function departmentGroups<T extends OrganizationDepartment>(departments: T[]) {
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

export function departmentLabels<T extends OrganizationDepartment & { id: string }>(departments: T[]) {
  const labels = new Map<string, string>()
  for (const group of departmentGroups(departments)) {
    if (group.root) labels.set(group.root.id, group.name)
    for (const part of group.parts) labels.set(part.record.id, `${group.name} · ${part.name}`)
  }
  return labels
}

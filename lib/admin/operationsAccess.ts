type Viewer = { roles: string[]; permissions: string[] }

const permissionsByArea = {
  support: ['support.access','support_tickets.manage'],
  integrations: ['integrations.read','integrations.write','cis.sync.write','cis.signature.write'],
  replay: ['integrations.write'],
  sync: ['cis.sync.write'],
  signature: ['cis.signature.write'],
  access: ['rbac.read','rbac.write'],
  audit: ['audit.read','compliance.read'],
  settlements: [],
} as const

export type OperationsArea = keyof typeof permissionsByArea

// getAdminContext supplies the active roles. Console admission alone does not grant
// a department, and each integration write is checked independently of the page.
export function canOperate({roles,permissions}: Viewer, area: OperationsArea): boolean {
  if (area === 'support' && permissions.includes('support_tickets.manage')) return true
  if (!permissions.includes('admin.access')) return false
  if (roles.includes('admin') || roles.includes('super_admin')) return true
  return permissionsByArea[area].some(permission => permissions.includes(permission))
}

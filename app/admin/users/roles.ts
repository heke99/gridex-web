export const staffRoles = ['admin', 'customer_service_agent'] as const
export type StaffRole = typeof staffRoles[number]

const labels = new Map([
  ['super_admin', 'Superadmin'], ['admin', 'Administratör'],
  ['customer_service_agent', 'Kundservice'], ['support', 'Support (äldre roll)'], ['partner', 'Partner'], ['staff', 'Personal'],
])
export const roleLabel = (role: string) => labels.get(role) ?? role

export function staffRole(value: unknown): StaffRole {
  const role = staffRoles.find(option => value === option)
  if (!role) throw new Error('Invalid role')
  return role
}

export const customerMessagePermissions = [
  'customer_messages.read', 'customer_messages.draft', 'customer_messages.publish_one', 'customer_messages.publish_bulk', 'customer_messages.withdraw',
] as const

export type CustomerMessagePermission = typeof customerMessagePermissions[number]

export const customerMessageAudiences = {
  test: 'Enskild testmottagare',
  single: 'En kund',
  group: 'Valda kunder',
  all_linked: 'Alla verifierade kundkonton',
}
export type CustomerMessageAudience = keyof typeof customerMessageAudiences
export const maximumCustomerMessageGroup = 200

export function isCustomerMessageAudience(value: string): value is CustomerMessageAudience {
  return Object.hasOwn(customerMessageAudiences, value)
}

export function customerMessagePublishPermission(audience: CustomerMessageAudience) {
  return audience === 'group' || audience === 'all_linked' ? 'customer_messages.publish_bulk' : 'customer_messages.publish_one'
}

export function canManageCustomerMessages(context: { roles: string[]; permissions: string[] }, action: CustomerMessagePermission) {
  return context.roles.includes('super_admin') || context.permissions.includes(action)
}

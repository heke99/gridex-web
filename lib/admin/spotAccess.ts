export function canPublishSpotBasis(context: { roles: string[]; permissions: string[] }) {
  return context.roles.includes('super_admin') || context.roles.includes('admin') || context.permissions.includes('spot.publish')
}

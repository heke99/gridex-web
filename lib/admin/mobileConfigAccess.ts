export const mobileConfigPermissions = ['mobile_config.read', 'mobile_config.write', 'mobile_config.publish', 'mobile_config.restore'] as const

export function canManageMobileConfig(context: { roles: string[]; permissions: string[] }, action: typeof mobileConfigPermissions[number]): boolean {
  return context.roles.includes('super_admin') || context.permissions.includes(action)
}

import { redirect } from 'next/navigation'
import { getAdminContext, type AdminContext } from './getAdminContext'

export type AccessRule = {
  anyOf?: string[]
  allOf?: string[]
  allowAdminRole?: boolean
}

type PermissionSource = string[] | AdminContext

function permissionsOf(src: PermissionSource): string[] {
  return Array.isArray(src) ? src : src.permissions
}

export function canAccessByRule(
  src: PermissionSource,
  rule?: AccessRule
): boolean {
  if (!rule) return true

  const userPermissions = permissionsOf(src)

  if (rule.allOf) {
    if (!rule.allOf.every((permission) => userPermissions.includes(permission))) {
      return false
    }
  }

  // Only rules opting in accept an active platform admin in place of
  // a scoped right. The console entry permission alone never qualifies.
  if (rule.allowAdminRole && !Array.isArray(src) && userPermissions.includes('admin.access') &&
      (src.roles.includes('admin') || src.roles.includes('super_admin'))) return true

  if (rule.anyOf) {
    if (!rule.anyOf.some((permission) => userPermissions.includes(permission))) {
      return false
    }
  }

  return true
}

export async function requireAdminAccess(): Promise<AdminContext> {
  const ctx = await getAdminContext()

  if (!ctx.isAdmin && !ctx.permissions.includes('support_tickets.manage')) {
    redirect('/')
  }

  return ctx
}

export async function requireAdminPageAccess(
  rule?: AccessRule
): Promise<AdminContext> {
  const ctx = await requireAdminAccess()

  if (!canAccessByRule(ctx, rule)) {
    redirect('/admin')
  }

  return ctx
}

export async function requireAdminActionAccess(
  rule?: AccessRule
): Promise<AdminContext> {
  const ctx = await requireAdminAccess()

  if (!canAccessByRule(ctx, rule)) {
    throw new Error('Permission denied')
  }

  return ctx
}

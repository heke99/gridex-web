'use server'

import { revalidatePath } from 'next/cache'
import { supabaseService } from '@/lib/supabase/service'
import { logPermissionAudit } from '@/lib/auth/audit'
import { requireAdminActionAccess } from '@/lib/admin/guards'

function str(value: FormDataEntryValue | null): string {
  return typeof value === 'string' ? value.trim() : ''
}

// The database accepts these changes only from the server, so this check is the
// whole access decision. admin.access opens the console and is not enough.
const requireRbacWrite = () => requireAdminActionAccess({ allOf: ['admin.access','rbac.write'] })

/* -------------------------
   Roles
------------------------- */
export async function createRole(formData: FormData) {
  const name = str(formData.get('name'))
  const description = str(formData.get('description')) || null

  if (!name) {
    throw new Error('Ange en rollkod.')
  }

  const ctx = await requireRbacWrite()

  const { error } = await supabaseService
    .from('roles')
    .insert({ name, description })

  if (error) {
    throw new Error(error.message)
  }

  await logPermissionAudit({
    actorId: ctx.userId,
    action: 'rbac.role.create',
    metadata: { name, description },
  }).catch(() => null)

  revalidatePath('/admin/rbac')
  revalidatePath('/admin/rbac/roles')
  revalidatePath('/admin/rbac/assignments')
}

/** Without these two, no super admin could reach this page to undo the change. */
async function validateChange(roleId: string, permissionId: string, enabled: boolean) {
  const [role, permission] = await Promise.all([
    supabaseService.from('roles').select('name').eq('id', roleId).maybeSingle<{ name: string }>(),
    supabaseService.from('permissions').select('name').eq('id', permissionId).maybeSingle<{ name: string }>(),
  ])
  if (role.error || permission.error || !role.data || !permission.data || role.data.name === 'customer') throw new Error('Rollen kunde inte kontrolleras.')
  if (!enabled && role.data?.name === 'super_admin' && ['rbac.write', 'admin.access'].includes(permission.data?.name ?? '')) {
    throw new Error('Behörigheten kan inte tas bort från super_admin.')
  }
}

export async function toggleRolePermission(formData: FormData) {
  const roleId = str(formData.get('role_id'))
  const permissionId = str(formData.get('permission_id'))
  const enabled = str(formData.get('enabled')) === 'true'

  if (!roleId || !permissionId || !['true','false'].includes(str(formData.get('enabled')))) {
    throw new Error('Välj en roll och en behörighet.')
  }

  const ctx = await requireRbacWrite()

  await validateChange(roleId, permissionId, enabled)
  if (enabled) {
    const { error } = await supabaseService
      .from('role_permissions')
      .upsert({
        role_id: roleId,
        permission_id: permissionId,
      })

    if (error) {
      throw new Error(error.message)
    }
  } else {
    const { error } = await supabaseService
      .from('role_permissions')
      .delete()
      .eq('role_id', roleId)
      .eq('permission_id', permissionId)

    if (error) {
      throw new Error(error.message)
    }
  }

  await logPermissionAudit({
    actorId: ctx.userId,
    action: 'rbac.role_permissions.toggle',
    metadata: { roleId, permissionId, enabled },
  }).catch(() => null)

  revalidatePath('/admin/rbac')
  revalidatePath('/admin/rbac/roles')
  revalidatePath('/admin/rbac/assignments')
}

/* -------------------------
   Permissions
------------------------- */
export async function createPermission(formData: FormData) {
  const name = str(formData.get('name'))
  const description = str(formData.get('description')) || null

  if (!name) {
    throw new Error('Ange en behörighetskod.')
  }

  const ctx = await requireRbacWrite()

  const { error } = await supabaseService
    .from('permissions')
    .insert({ name, description })

  if (error) {
    throw new Error(error.message)
  }

  await logPermissionAudit({
    actorId: ctx.userId,
    action: 'rbac.permission.create',
    metadata: { name, description },
  }).catch(() => null)

  revalidatePath('/admin/rbac')
  revalidatePath('/admin/rbac/permissions')
  revalidatePath('/admin/rbac/assignments')
}

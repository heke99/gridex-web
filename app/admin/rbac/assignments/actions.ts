'use server'

import { redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { supabaseService } from '@/lib/supabase/service'
import { setGlobalRole } from '@/lib/admin/globalRole'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { logPermissionAudit } from '@/lib/auth/audit'

type RoleForm = {
  user_id: string
  role: string
  active: string
}

type PermissionForm = {
  user_id: string
  permission_id: string
  enabled: string
}

function str(value: FormDataEntryValue | null): string {
  return typeof value === 'string' ? value.trim() : ''
}

// The database accepts these changes only from the server, so this check is the
// whole access decision. admin.access opens the console and is not enough.
const requireAssignmentsWrite = () => requireAdminActionAccess({ allOf: ['admin.access','rbac.write'] })

// Old bookmarked forms must never create an account without the separate onboarding checks.
export async function createUserWithRole(formData: FormData) {
  await requireAssignmentsWrite()
  redirect(formData.get('role') === 'customer' ? '/admin/customers#skapa-kund' : '/admin/users#skapa-personal')
}

async function requireStaffTarget(actor:string,id:string) {
  if (!id || id===actor) throw new Error('En annan administratör behöver ändra din åtkomst.')
  const [global,legacy]=await Promise.all([
    supabaseService.from('user_roles').select('role').eq('user_id',id).is('company_id',null).neq('role','customer'),
    supabaseService.from('admin_users').select('role').eq('user_id',id).neq('role','customer'),
  ])
  if (global.error || legacy.error || (!global.data.length && !legacy.data.length)) throw new Error('Personalkontot kunde inte verifieras.')
}

function booleanField(value:string) {
  if (value !== 'true' && value !== 'false') throw new Error('Välj en åtgärd.')
  return value === 'true'
}

export async function deactivateUser(formData: FormData) {
  const ctx = await requireAssignmentsWrite()

  const userId = str(formData.get('user_id'))

  await requireStaffTarget(ctx.userId,userId)

  const { error } = await supabaseService
    .from('user_roles')
    .update({ is_active: false, status: 'inactive' })
    .eq('user_id', userId).is('company_id',null).neq('role','customer')

  if (error) {
    throw new Error(error.message)
  }

  await logPermissionAudit({
    actorId: ctx.userId,
    action: 'rbac.user.deactivate',
    targetUserId: userId,
    metadata: {
      reason: 'admin_action',
    },
  }).catch(() => null)

  revalidatePath('/admin/users')
  revalidatePath('/admin/rbac')
  revalidatePath('/admin/rbac/assignments')
}

/* ------------------------------------------
   ROLE UPDATE
------------------------------------------ */

export async function setUserRoleActive(formData: FormData) {
  const ctx = await requireAssignmentsWrite()

  const payload: RoleForm = {
    user_id: str(formData.get('user_id')),
    role: str(formData.get('role')),
    active: str(formData.get('active')),
  }

  await requireStaffTarget(ctx.userId,payload.user_id)
  if (!payload.role || payload.role==='customer') throw new Error('Välj en personalroll.')
  const isActive = booleanField(payload.active)
  const {data:role,error}=await supabaseService.from('roles').select('id').eq('name',payload.role).maybeSingle()
  if (error || !role) throw new Error('Rollen saknas i registret.')
  await setGlobalRole(supabaseService, payload.user_id, payload.role, isActive)

  await logPermissionAudit({
    actorId: ctx.userId,
    action: 'rbac.user_roles.set_active',
    targetUserId: payload.user_id,
    metadata: {
      role: payload.role,
      active: isActive,
    },
  }).catch(() => null)

  revalidatePath('/admin/users')
  revalidatePath('/admin/rbac')
  revalidatePath('/admin/rbac/assignments')
}

/* ------------------------------------------
   PERMISSION OVERRIDE
------------------------------------------ */

export async function setUserPermissionOverride(formData: FormData) {
  const ctx = await requireAssignmentsWrite()

  const payload: PermissionForm = {
    user_id: str(formData.get('user_id')),
    permission_id: str(formData.get('permission_id')),
    enabled: str(formData.get('enabled')),
  }

  await requireStaffTarget(ctx.userId,payload.user_id)
  const isEnabled = booleanField(payload.enabled)
  if (!payload.permission_id) throw new Error('Välj en behörighet.')
  const {data:permission,error}=await supabaseService.from('permissions').select('id').eq('id',payload.permission_id).maybeSingle()
  if(error || !permission) throw new Error('Behörigheten saknas i registret.')

  if (isEnabled) {
    const { error } = await supabaseService
      .from('user_permissions')
      .upsert({
        user_id: payload.user_id,
        permission_id: payload.permission_id,
      })

    if (error) {
      throw new Error(error.message)
    }
  } else {
    const { error } = await supabaseService
      .from('user_permissions')
      .delete()
      .eq('user_id', payload.user_id)
      .eq('permission_id', payload.permission_id)

    if (error) {
      throw new Error(error.message)
    }
  }

  await logPermissionAudit({
    actorId: ctx.userId,
    action: 'rbac.user_permissions.toggle',
    targetUserId: payload.user_id,
    metadata: {
      permissionId: payload.permission_id,
      enabled: isEnabled,
    },
  }).catch(() => null)

  revalidatePath('/admin/users')
  revalidatePath('/admin/rbac')
  revalidatePath('/admin/rbac/assignments')
}

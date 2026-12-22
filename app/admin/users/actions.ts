'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@supabase/supabase-js'
import { logPermissionAudit } from '@/lib/auth/audit'
import { canManageStaff, loadCustomerAccountIds } from '@/lib/admin/accountAccess'
import { setGlobalRole } from '@/lib/admin/globalRole'
import { requireAdminActionAccess } from '@/lib/admin/guards'

export type AdminUserRole = 'admin' | 'support' | 'partner' | 'customer'

function normRole(v: unknown): AdminUserRole {
  const s = String(v ?? '').trim()
  if (s === 'admin' || s === 'support' || s === 'partner' || s === 'customer') return s
  return 'customer'
}

function getServiceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('Missing SUPABASE_SERVICE_ROLE_KEY or NEXT_PUBLIC_SUPABASE_URL')

  return createClient(url, key, { auth: { persistSession: false } })
}

function targetUserId(formData: FormData): string {
  const value = String(formData.get('user_id') ?? '').trim()
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
    throw new Error('Invalid user_id')
  }
  return value
}

function activeFlag(formData: FormData): boolean {
  const value = formData.get('is_active')
  if (value !== 'true' && value !== 'false') throw new Error('Invalid is_active')
  return value === 'true'
}

/** The service role below bypasses the database rules, so this is the whole access decision. */
const requireStaffAccess = () => requireAdminActionAccess({ allOf: ['rbac.write'] })

/** An ordinary customer may be changed with customers.write, every other account only with rbac.write. */
async function requireAccountAccess(userId: string) {
  const actor = await requireAdminActionAccess({ anyOf: ['rbac.write', 'customers.write'] })
  const service = getServiceClient()
  if (!canManageStaff(actor) && !(await loadCustomerAccountIds(service, userId)).has(userId)) {
    throw new Error('Permission denied')
  }
  return { actor, service }
}

/**
 * Create a user that is "approved directly":
 * - Create Supabase Auth user via service role (Admin API)
 * - Upsert user_profiles (full_name, user_status=active)
 * - Insert user_roles (role, is_active=true) if provided
 * - Audit log (permission_audit)
 */
export async function createUser(formData: FormData) {
  const role = normRole(formData.get('role'))
  const actor = await (role === 'customer'
    ? requireAdminActionAccess({ anyOf: ['rbac.write', 'customers.write'] })
    : requireStaffAccess())
  const service = getServiceClient()

  const fullName = String(formData.get('full_name') ?? '').trim()
  const email = String(formData.get('email') ?? '').trim().toLowerCase()
  const tempPassword = String(formData.get('temp_password') ?? '').trim()

  if (!email) throw new Error('Missing email')
  if (!tempPassword || tempPassword.length < 8) throw new Error('Temporary password must be at least 8 characters')

  // 1) Create auth user (email confirmed = true, so they can log in immediately)
  const { data: created, error: cErr } = await service.auth.admin.createUser({
    email,
    password: tempPassword,
    email_confirm: true,
    user_metadata: fullName ? { full_name: fullName } : undefined,
  })

  if (cErr) throw new Error(cErr.message)
  const newUser = created.user
  if (!newUser) throw new Error('Failed to create auth user')

  try {
    const { error: profileError } = await service
    .from('user_profiles')
    .upsert(
      {
        id: newUser.id,
        user_id: newUser.id,
        full_name: fullName || null,
        user_status: 'active',
      },
      { onConflict: 'id' }
    )

    if (profileError) throw new Error(profileError.message)
    await setGlobalRole(service, newUser.id, role, true)
  } catch (error) {
    // This ID comes only from the successful create above; never delete an input/actor ID.
    const { error: rollbackError } = await service.auth.admin.deleteUser(newUser.id)
    if (rollbackError) throw new Error('Account initialization failed and its new Auth account could not be removed.')
    throw error
  }

  await logPermissionAudit({
    actorId: actor.userId,
    action: 'admin.user.create',
    targetUserId: newUser.id,
    metadata: { email, fullName, role },
  })

  revalidatePath('/admin/users')
}

/**
 * Toggle active (profile + user_roles rows remain)
 */
export async function setUserActive(formData: FormData) {
  const userId = targetUserId(formData)
  const is_active = activeFlag(formData)
  const { actor, service } = await requireAccountAccess(userId)
  if (userId === actor.userId && !is_active) throw new Error('You cannot deactivate your own account')
  const { data: previous, error: readError } = await service.auth.admin.getUserById(userId)
  if (readError || !previous.user) throw new Error(readError?.message ?? 'User not found')
  const { error: authError } = await service.auth.admin.updateUserById(userId, {
    ban_duration: is_active ? 'none' : '876000h',
  })
  if (authError) throw new Error(authError.message)
  const { error: profileError } = await service.from('user_profiles').upsert(
    { id: userId, user_id: userId, user_status: is_active ? 'active' : 'inactive' }, { onConflict: 'id' },
  )
  if (profileError) {
    const bannedUntil = (previous.user as { banned_until?: string }).banned_until
    const remaining = bannedUntil ? Date.parse(bannedUntil) - Date.now() : 0
    const { error: rollbackError } = await service.auth.admin.updateUserById(userId, {
      ban_duration: Number.isFinite(remaining) && remaining > 0 ? `${Math.ceil(remaining / 1000)}s` : 'none',
    })
    if (rollbackError) throw new Error('Profile update failed and the previous Auth activation state could not be restored.')
    throw new Error(profileError.message)
  }

  await logPermissionAudit({
    actorId: actor.userId,
    action: 'admin.user.set_active',
    targetUserId: userId,
    metadata: { is_active },
  })

  revalidatePath('/admin/users')
}

/**
 * Set (or add) a role for a user in user_roles.
 * This does NOT delete other roles — enterprise safe.
 */
export async function setUserRole(formData: FormData) {
  const actor = await requireStaffAccess()
  const service = getServiceClient()

  const userId = targetUserId(formData)
  const role = normRole(formData.get('role'))
  const is_active = activeFlag(formData)
  if (userId === actor.userId && role === 'admin' && !is_active) throw new Error('You cannot remove your own administrator role')
  await setGlobalRole(service, userId, role, is_active)

  await logPermissionAudit({
    actorId: actor.userId,
    action: 'admin.user.set_role',
    targetUserId: userId,
    metadata: { role, is_active },
  })

  revalidatePath('/admin/users')
}

/**
 * Reset password (service role Admin API)
 * - User can still use "Forgot password" later
 */
export async function resetUserPassword(formData: FormData) {
  const userId = targetUserId(formData)
  const { actor, service } = await requireAccountAccess(userId)
  const newPassword = String(formData.get('new_password') || '').trim()

  if (!newPassword || newPassword.length < 8) throw new Error('Password must be at least 8 characters')

  const { error } = await service.auth.admin.updateUserById(userId, { password: newPassword })
  if (error) throw new Error(error.message)

  await logPermissionAudit({
    actorId: actor.userId,
    action: 'admin.user.reset_password',
    targetUserId: userId,
    metadata: { via: 'admin' },
  })

  revalidatePath('/admin/users')
}

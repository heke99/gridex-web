'use server'

import { passwordMeetsPolicy } from '@/lib/auth/passwordPolicy'
import { staffRole, type StaffRole } from './roles'
import { revalidatePath } from 'next/cache'
import { createClient } from '@supabase/supabase-js'
import { logPermissionAudit } from '@/lib/auth/audit'
import { canManageStaff, loadCustomerAccountIds } from '@/lib/admin/accountAccess'
import { setGlobalRole } from '@/lib/admin/globalRole'
import { requireAdminActionAccess } from '@/lib/admin/guards'

export type AdminUserRole = StaffRole | 'customer'

function normRole(v: unknown): AdminUserRole {
  return v === 'customer' ? v : staffRole(v)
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
const requireStaffAccess = () => requireAdminActionAccess({ allOf: ['admin.access', 'rbac.write'] })

/** An ordinary customer may be changed with customers.write, every other account only with rbac.write. */
async function requireAccountAccess(userId: string) {
  const actor = await requireAdminActionAccess({ allOf: ['admin.access'], anyOf: ['rbac.write', 'customers.write'] })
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
    ? requireAdminActionAccess({ allOf: ['admin.access'], anyOf: ['rbac.write', 'customers.write'] })
    : requireStaffAccess())
  const service = getServiceClient()

  const fullName = String(formData.get('full_name') ?? '').trim()
  const email = String(formData.get('email') ?? '').trim().toLowerCase()
  const byEmail = formData.get('method') === 'link'
  const tempPassword = String(formData.get('temp_password') ?? '')

  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Invalid email')
  if (fullName.length > 120) throw new Error('Invalid name')
  if (!byEmail && !passwordMeetsPolicy(tempPassword)) throw new Error('Invalid password')

  // 1) Create auth user (email confirmed = true, so they can log in immediately)
  const { data: created, error: cErr } = await service.auth.admin.createUser({
    email,
    ...(byEmail ? {} : {password: tempPassword}),
    email_confirm: true,
    user_metadata: fullName ? { full_name: fullName } : undefined,
  })

  if (cErr) throw new Error(['email_exists','user_already_exists'].includes(cErr.code ?? '') ? 'Duplicate email' : cErr.message)
  const newUser = created.user
  if (!newUser) throw new Error('Failed to create auth user')

  try {
    const { error: profileError } = await service
    .from('user_profiles')
    .upsert(
      {
        id: newUser.id,
        user_id: newUser.id,
        email,
        full_name: fullName || null,
        user_status: 'active',
      },
      { onConflict: 'id' }
    )

    if (profileError) throw new Error(profileError.message)
    if (role !== 'customer') {
      // The profile trigger gives every new Auth user a customer role.
      // Only remove this default for a freshly created staff identity.
      const { error } = await service.from('user_roles').update({ is_active: false, status: 'inactive' })
        .eq('user_id', newUser.id).eq('role', 'customer').is('company_id', null)
      if (error) throw new Error(error.message)
    }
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
    metadata: { email, fullName, role, byEmail },
  })

  revalidatePath('/admin/users')
  if (role === 'customer') revalidatePath('/admin/customers')
  if (!byEmail) return 'created'
  // Only request a password link once the account and assigned role are durable.
  // Never resend an invitation to, modify or delete an existing Auth identity.
  try {
    const origin = new URL(process.env.NEXT_PUBLIC_SITE_URL || 'https://gridex.se').origin
    const destination = role === 'customer' ? '/mina-sidor' : '/admin'
    const next = '/login/reset-password?next=' + encodeURIComponent(destination)
    const { error } = await service.auth.resetPasswordForEmail(email, {
      redirectTo: origin + '/auth/confirm?next=' + encodeURIComponent(next),
    })
    return error ? 'unsent' : 'invited'
  } catch {
    return 'unsent'
  }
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
  const newPassword = String(formData.get('new_password') || '')

  if (!passwordMeetsPolicy(newPassword)) throw new Error('Invalid password')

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

export type Operation = 'create' | 'status' | 'password' | 'role'
export type Feedback = { ok: boolean; message: string } | null

export async function accountAction(
  scope: 'customer' | 'staff', operation: Operation, _previous: Feedback, form: FormData,
): Promise<Feedback> {
  const customer = scope === 'customer'
  try {
    if (!customer && scope !== 'staff') throw new Error('Permission denied')
    if (operation === 'create') {
      form.set('role', customer ? 'customer' : staffRole(form.get('role')))
      const result = await createUser(form)
      if (result === 'unsent') return {
        ok: false, message: 'Kontot skapades men utskicket kunde inte bekräftas. Be mottagaren välja Glömt lösenord vid inloggningen.',
      }
      return { ok: true, message: result === 'invited'
        ? 'Kontot är skapat. En länk för att välja lösenord har begärts till mottagarens e-post.'
        : 'Kontot är skapat. Dela startlösenordet på ett säkert sätt. Inget mejl har skickats.' }
    }
    const id = targetUserId(form)
    if (customer) {
      await requireAdminActionAccess({ allOf: ['admin.access'], anyOf: ['rbac.write', 'customers.write'] })
      if (operation === 'role' || !(await loadCustomerAccountIds(getServiceClient(),id)).has(id)) {
        throw new Error('Permission denied')
      }
    } else {
      await requireStaffAccess()
      const service = getServiceClient()
      const [global, legacy] = await Promise.all([
        service.from('user_roles').select('role').eq('user_id',id).is('company_id',null).neq('role','customer'),
        service.from('admin_users').select('role').eq('user_id',id).neq('role','customer'),
      ])
      if (global.error || legacy.error || (!global.data.length && !legacy.data.length)) {
        throw new Error('Permission denied')
      }
    }
    if (operation === 'status') await setUserActive(form)
    else if (operation === 'password') await resetUserPassword(form)
    else if (operation === 'role') {
      staffRole(form.get('role'))
      await setUserRole(form)
    } else throw new Error('Invalid operation')
    if (customer) {
      revalidatePath('/admin/customers/' + id)
      revalidatePath('/admin/customers')
    }
    return { ok: true, message: operation === 'password' ? 'Lösenordet är ändrat.'
      : operation === 'role' ? 'Rollen är sparad.' : activeFlag(form) ? 'Kontot är aktiverat.' : 'Kontot är inaktiverat.' }
  } catch (error) {
    if (error && typeof error === 'object' && 'digest' in error && String(error.digest).startsWith('NEXT_REDIRECT')) throw error
    const reason = error instanceof Error ? error.message : ''
    const messages = new Map([
      ['Permission denied', 'Du saknar behörighet att göra den här ändringen.'],
      ['Invalid role', 'Välj en personalroll.'],
      ['Invalid password', 'Använd minst åtta tecken med versal, siffra och specialtecken.'],
      ['Invalid email', 'Kontrollera e-postadressen.'],
      ['Duplicate email', 'Adressen är redan registrerad. Sök efter det befintliga kontot.'],
    ])
    return { ok: false, message: messages.get(reason) ?? 'Ändringen kunde inte bekräftas. Kontrollera kontot innan du försöker igen.' }
  }
}

import type { SupabaseClient } from '@supabase/supabase-js'

type Viewer = { permissions: string[] }

export const canManageStaff = (viewer: Viewer) => viewer.permissions.includes('rbac.write')
export const canManageCustomers = (viewer: Viewer) => canManageStaff(viewer) || viewer.permissions.includes('customers.write')

type IdentityRow = { user_id: string; role?: string; is_active?: boolean | null }
// A truncated result could hide a second role or an override. Read to the
// actual end, including when PostgREST is configured with a smaller row cap.
async function accountRows(service: SupabaseClient, table: string, userId?: string) {
  const rows: IdentityRow[] = []
  do {
    const query = service.from(table).select(table === 'user_roles' ? 'user_id,role,is_active' : 'user_id', {count:'exact'})
    if (userId) query.eq('user_id', userId)
    if (table === 'user_profiles') query.eq('user_status','inactive')
    query.order('user_id')
    if (table === 'user_roles') query.order('role')
    const { data, error, count } = await query.range(rows.length, rows.length + 999).returns<IdentityRow[]>()
    if (error) throw new Error(error.message)
    if (!data?.length) return rows
    rows.push(...data)
    if (typeof count === 'number' && rows.length >= count) return rows
  } while (true)
}

/** A past or present staff assignment always takes precedence over a customer role. */
export async function loadCustomerAccountIds(service: SupabaseClient, userId?: string, activeOnly = false): Promise<Set<string>> {
  const [roles, ...others] = await Promise.all([
    'user_roles', 'user_permissions', 'user_permission_overrides', 'company_memberships', 'admin_users',
    ...(activeOnly ? ['user_profiles'] : []),
  ].map(table => accountRows(service, table, userId)))
  const staff = new Set([...others.flat(), ...roles.filter(row => row.role !== 'customer')].map(row => row.user_id))
  return new Set(roles.filter(row => (!activeOnly || row.is_active !== false) && !staff.has(row.user_id)).map(row => row.user_id))
}

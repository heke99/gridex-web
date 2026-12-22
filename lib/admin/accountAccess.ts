import type { SupabaseClient } from '@supabase/supabase-js'

type Viewer = { permissions: string[] }

/** Staff accounts, roles and permissions. admin.access only opens the console. */
export const canManageStaff = (viewer: Viewer) => viewer.permissions.includes('rbac.write')

/** Ordinary customer accounts. */
export const canManageCustomers = (viewer: Viewer) => canManageStaff(viewer) || viewer.permissions.includes('customers.write')

/**
 * Accounts that are, and always were, ordinary customers. Anything that gives or
 * has given an account more than the customer role makes it a staff account, and
 * an account without a known customer role is left out.
 */
export async function loadCustomerAccountIds(service: SupabaseClient, userId?: string): Promise<Set<string>> {
  const read = async (table: string, columns = 'user_id') => {
    const query = service.from(table).select(columns)
    const { data, error } = await (userId ? query.eq('user_id', userId) : query).returns<{ user_id: string; role?: string }[]>()
    if (error) throw new Error(error.message)
    return data ?? []
  }
  const [roles, ...others] = await Promise.all([
    read('user_roles', 'user_id,role'), read('user_permissions'), read('user_permission_overrides'),
    read('company_memberships'), read('admin_users'),
  ])
  const staff = new Set([...others.flat(), ...roles.filter(row => row.role !== 'customer')].map(row => row.user_id))
  return new Set(roles.map(row => row.user_id).filter(id => !staff.has(id)))
}

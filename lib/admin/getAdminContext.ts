import { createSupabaseServerClient } from '@/lib/supabase/server'
import type { SupabaseClient } from '@supabase/supabase-js'

export type AdminContext = {
  userId: string
  email: string | null
  permissions: string[]
  roles: string[]
  isAdmin: boolean
  supabase: SupabaseClient
}

type RoleRow = {
  role: string
  company_id?: string | null
  status?: string | null
  is_active: boolean | null
}

export async function getAdminContext(): Promise<AdminContext> {
  const supabase = await createSupabaseServerClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return {
      userId: '',
      email: null,
      permissions: [],
      roles: [],
      isAdmin: false,
      supabase,
    }
  }

  const [
    { data: permissionData, error: permissionError },
    { data: roleData, error: roleError },
  ] = await Promise.all([
    supabase.rpc('gridex_my_permissions_v1'),
    supabase
      .from('user_roles')
      .select('role,is_active,status,company_id')
      .eq('user_id', user.id)
      .returns<RoleRow[]>(),
  ])

  if (permissionError) {
    throw new Error(permissionError.message)
  }

  if (roleError) {
    throw new Error(roleError.message)
  }

  const permissions = Array.isArray(permissionData)
    ? Array.from(
        new Set(
          permissionData.filter((value): value is string => typeof value === 'string')
        )
      )
    : []

  const roles = Array.isArray(roleData)
    ? Array.from(
        new Set(
          roleData
            .filter(
              (row): row is RoleRow =>
                typeof row.role === 'string' &&
                (row.role === 'super_admin' || row.role === 'admin'
                  ? row.is_active === true && !row.company_id && (!row.status || row.status === 'active')
                  : row.is_active !== false)
            )
            .map((row) => row.role)
        )
      )
    : []

  const isAdmin =
    roles.includes('admin') ||
    permissions.includes('admin.access')

  return {
    userId: user.id,
    email: user.email ?? null,
    permissions,
    roles,
    isAdmin,
    supabase,
  }
}

import type { SupabaseClient } from '@supabase/supabase-js'

type GlobalRole = { id: string; status: string | null; is_active: boolean | null }

export async function setGlobalRole(service: SupabaseClient, userId: string, role: string, active: boolean) {
  const payload = { user_id: userId, role, company_id: null, status: active ? 'active' : 'inactive', is_active: active }
  const existingRole = async () => {
    const { data, error } = await service.from('user_roles').select('id,status,is_active')
      .eq('user_id', userId).eq('role', role).is('company_id', null).returns<GlobalRole[]>()
    if (error) throw new Error(error.message)
    return data?.find(row => row.is_active !== false && (!row.status || row.status === 'active')) ?? data?.[0]
  }
  const updateRole = async (existing: GlobalRole) => {
    const { data, error } = await service.from('user_roles').update(payload).eq('id', existing.id)
      .eq('user_id', userId).is('company_id', null).select('id').single()
    if (error || !data) throw new Error(error?.message ?? 'Role update was not persisted')
  }
  const existing = await existingRole()
  if (existing) return updateRole(existing)
  const { error } = await service.from('user_roles').insert(payload)
  if (!error) return
  // The live schema has company-scoped partial unique indexes, not UNIQUE(user_id,role).
  // A simultaneous global-role insert may win; only that same global role can be retried.
  if (error.code === '23505') {
    const concurrent = await existingRole()
    if (concurrent) return updateRole(concurrent)
  }
  throw new Error(error.message)
}

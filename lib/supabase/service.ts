import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { fetchWithin } from '@/lib/ops/httpSafety'

let cachedClient: SupabaseClient | null = null

function serviceClient(signal?: AbortSignal): SupabaseClient {
  if (!signal && cachedClient) return cachedClient
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()
  const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  if (!supabaseUrl || !supabaseServiceRoleKey) {
    throw new Error('Supabase service client is not configured for this runtime request.')
  }
  const client = createClient(supabaseUrl, supabaseServiceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    ...(signal ? { global: { fetch: fetchWithin(signal) } } : {}),
  })
  if (!signal) cachedClient = client
  return client
}

export const scopedSupabaseService = (signal: AbortSignal) => serviceClient(signal)

/** Lazily resolves secrets on first runtime use, never during module import/build discovery. */
export const supabaseService = new Proxy({} as SupabaseClient, {
  get(_target, property) {
    const client = serviceClient()
    const value = Reflect.get(client, property, client)
    return typeof value === 'function' ? value.bind(client) : value
  },
})

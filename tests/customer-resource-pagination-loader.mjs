import { resolve as resolveAlias } from './typescript-alias-loader.mjs'

const authFixture = 'export const createSupabaseServerClient = () => globalThis.__paginationAuth; export const createSupabaseServerActionClient = createSupabaseServerClient; export const getVerifiedServerUser = client => client.auth.getUser();'

export async function resolve(specifier, context, next) {
  if (specifier === '@/lib/supabase/server') {
    return { url: 'data:text/javascript,' + encodeURIComponent(authFixture), shortCircuit: true }
  }
  if (specifier === 'next/cache') return next('next/cache.js', context)
  return resolveAlias(specifier, context, next)
}

export { load } from './typescript-alias-loader.mjs'

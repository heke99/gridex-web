import { resolve as priorResolve, load } from './typescript-alias-loader.mjs'
export { load }
export async function resolve(specifier, context, nextResolve) {
  if (specifier === '@/lib/supabase/service') {
    return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent('export const supabaseService = { from: (...args) => globalThis.__staffAlertDb.from(...args) }') }
  }
  return priorResolve(specifier, context, nextResolve)
}

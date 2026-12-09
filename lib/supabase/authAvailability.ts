import { isAuthRetryableFetchError, type AuthError } from '@supabase/supabase-js'

export function isAuthServiceUnavailable(error: AuthError | null | undefined): boolean {
  return Boolean(error && (error.status === 429 || (error.status ?? 0) >= 500 || isAuthRetryableFetchError(error)))
}

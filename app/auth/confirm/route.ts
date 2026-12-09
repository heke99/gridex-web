import { NextRequest, NextResponse } from 'next/server'
import type { EmailOtpType } from '@supabase/supabase-js'
import { createSupabaseServerActionClient } from '@/lib/supabase/server'
import { syncConfirmedUserProfileDurably } from '@/lib/customerPortal/authProfileSync'
import { resumePortalOnboardingForConfirmedUserSafely } from '@/lib/customerPortal/onboardingResume'
import { passwordRecoveryPath } from '@/lib/auth/passwordRecoveryPath'
import { safeRedirectPath } from '@/lib/auth/safeRedirectPath'

const ALLOWED_TYPES = new Set<EmailOtpType>([
  'email',
  'recovery',
  'invite',
  'email_change',
])

function fallbackForType(type: EmailOtpType): string {
  switch (type) {
    case 'recovery':
      return '/login/reset-password'
    case 'invite':
      return '/login/reset-password'
    case 'email_change':
      return '/dashboard/profile?status=email-updated'
    case 'email':
    default:
      return '/login?status=verified'
  }
}

export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url)

  const tokenHash = searchParams.get('token_hash')
  const typeParam = searchParams.get('type')

  if (!tokenHash || !typeParam || !ALLOWED_TYPES.has(typeParam as EmailOtpType)) {
    return NextResponse.redirect(
      new URL('/login?error=Ogiltig%20eller%20utg%C3%A5ngen%20l%C3%A4nk', origin)
    )
  }

  const type = typeParam as EmailOtpType
  const next = safeRedirectPath(searchParams.get('next'), fallbackForType(type))
  const nextUrl = new URL(next, origin)
  const recoveryDestination = nextUrl.pathname === '/login/reset-password'
    ? nextUrl.searchParams.get('next')
    : null
  const supabase = await createSupabaseServerActionClient()

  const { data, error } = await supabase.auth.verifyOtp({
    type,
    token_hash: tokenHash,
  })

  if (error || (type === 'recovery' && !data.session?.user?.id)) {
    const target =
      type === 'recovery'
        ? passwordRecoveryPath('/login/forgot-password', recoveryDestination, { error: 'Länken är ogiltig eller har gått ut' })
        : '/login?error=L%C3%A4nken%20%C3%A4r%20ogiltig%20eller%20har%20g%C3%A5tt%20ut'

    return NextResponse.redirect(new URL(target, origin))
  }

  if (type === 'recovery') {
    return NextResponse.redirect(new URL(passwordRecoveryPath('/login/reset-password', recoveryDestination), origin))
  }

  // verifyOtp already returns the Auth-verified identity for this specific link.
  const user = data.user ?? data.session?.user
  const confirmed = Boolean(user?.id && (user.email_confirmed_at || user.confirmed_at))
  let portalLinkPending = !confirmed
  if (user && confirmed) {
    const email = user.email?.trim().toLowerCase() ?? null
    const profileSync = await syncConfirmedUserProfileDurably({
      userId: user.id,
      email,
      type,
    })
    if (!profileSync.completed) {
      portalLinkPending = true
      console.warn('[auth confirm] profile sync pending')
    }

    try {
      const resumed = await resumePortalOnboardingForConfirmedUserSafely({ userId: user.id, email })
      if (resumed.processed > resumed.completed || resumed.blocked > 0) portalLinkPending = true
    } catch (error) {
      portalLinkPending = true
      console.warn('[auth confirm] portal onboarding resume queued', error)
    }
  }

  const target = new URL(next, origin)
  if (portalLinkPending) target.searchParams.set('portal_link', 'pending')
  if (type === 'email_change' && !confirmed && target.searchParams.get('status') === 'email-updated') {
    target.searchParams.set('status', 'email-confirmation-pending')
  }
  return NextResponse.redirect(target)
}

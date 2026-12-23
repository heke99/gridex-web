import { safeRedirectPath } from '@/lib/auth/safeRedirectPath'
import { createSupabaseServerActionClient } from '@/lib/supabase/server'

export async function POST(req: Request) {
  const supabase = await createSupabaseServerActionClient()
  await supabase.auth.signOut()
  const redirectTo = safeRedirectPath(new URL(req.url).searchParams.get('redirectTo'), '/login')

  // Use the browser's origin even when the application is behind a reverse proxy.
  // A 303 navigates to the login page with GET after the sign-out POST.
  return new Response(null, {
    status: 303,
    headers: {
      Location: redirectTo.startsWith('//') ? '/login' : redirectTo,
      'Cache-Control': 'no-store',
    },
  })
}

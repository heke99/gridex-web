'use server'

import { revalidatePath } from 'next/cache'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { logPermissionAudit } from '@/lib/auth/audit'
import { passwordMeetsPolicy, PASSWORD_REQUIREMENT_TEXT } from '@/lib/auth/passwordPolicy'
import { createSupabaseServerActionClient } from '@/lib/supabase/server'

export type Field = 'name' | 'email' | 'password'
type Result = { ok: boolean; message: string }
const failure = (message: string): Result => ({ ok: false, message })

export async function updateOwnAccount(field: Field, _previous: Result | null, form: FormData): Promise<Result> {
  const ctx = await requireAdminActionAccess({ anyOf: ['admin.access'] })
  const raw = form.get(field)
  if (typeof raw !== 'string' || !raw.trim()) return failure('Fyll i fältet innan du sparar.')
  const value = raw.trim()
  const service = await createSupabaseServerActionClient()
  let message: string
  try {
    switch (field) {
      case 'name': {
        if (value.length > 120) return failure('Namnet får innehålla högst 120 tecken.')
        const { error } = await service.from('user_profiles')
          .upsert({ id: ctx.userId, user_id: ctx.userId, full_name: value }, { onConflict: 'id' })
          .select('id').single()
        if (error) return failure('Namnet kunde inte sparas. Försök igen.')
        message = 'Ditt namn är sparat.'
        break
      }
      case 'email': {
        if (value.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return failure('Ange en giltig e-postadress.')
        if (value.toLowerCase() === ctx.email?.toLowerCase()) return failure('Ange en ny e-postadress.')
        const { error } = await service.auth.updateUser({ email: value })
        if (error) return failure('E-postadressen kunde inte ändras. Kontrollera adressen och försök igen.')
        message = 'Ändringen är begärd. Följ anvisningarna i din e-post.'
        break
      }
      case 'password': {
        if (!passwordMeetsPolicy(raw)) return failure(PASSWORD_REQUIREMENT_TEXT)
        if (raw !== form.get('repeat')) return failure('Lösenorden stämmer inte överens.')
        const { error } = await service.auth.updateUser({ password: raw })
        if (error) return failure('Lösenordet kunde inte ändras. Logga in igen och välj ett nytt lösenord.')
        message = 'Ditt lösenord är ändrat.'
        break
      }
      default: return failure('Okänd ändring.')
    }
  } catch {
    return failure('Ändringen kunde inte bekräftas. Läs in sidan igen.')
  }
  await logPermissionAudit({ actorId: ctx.userId, action: 'account.' + field + '.update', targetUserId: ctx.userId, metadata: { changed: true } })
  revalidatePath('/admin/account')
  return { ok: true, message }
}

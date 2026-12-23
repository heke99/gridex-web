import { redirect } from 'next/navigation'
import { requireAdminPageAccess } from '@/lib/admin/guards'

export const dynamic = 'force-dynamic'

export default async function AdminIncidentsPage() {
  const ctx = await requireAdminPageAccess({anyOf:['admin.access']})
  redirect(ctx.roles.includes('super_admin') ? '/admin/billing?mode=live&status=failed' : '/admin/support-tickets')
}

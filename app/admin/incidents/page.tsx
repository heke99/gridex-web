import { redirect } from 'next/navigation'
import { requireOperationsPage } from '@/lib/admin/operationsPage'

export const dynamic = 'force-dynamic'

export default async function AdminIncidentsPage() {
  const ctx = await requireOperationsPage('support')
  redirect(ctx.roles.includes('super_admin') ? '/admin/billing?mode=live&status=failed' : '/admin/support-tickets')
}

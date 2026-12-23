import type { Metadata } from 'next'
import AdminShell from '@/app/admin/ui/AdminShell'
import AuthSessionSync from '@/components/auth/AuthSessionSync'
import { requireAdminAccess } from '@/lib/admin/guards'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: "Gridex Admin",
  robots: { index: false, follow: false },
}

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const ctx = await requireAdminAccess()

  return (
    <>
      <AuthSessionSync userId={ctx.userId} />
      <AdminShell ctx={ctx}>{children}</AdminShell>
    </>
  )
}

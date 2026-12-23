import Link from 'next/link'
import type { AdminContext } from '@/lib/admin/getAdminContext'
import { adminNavigation } from '@/lib/admin/nav.schema'
import GridexLogo from '@/components/brand/GridexLogo'
import AdminNav from './AdminNav'
import LogoutButton from './LogoutButton'

export default function AdminShell({ children, ctx }: { children: React.ReactNode; ctx: AdminContext }) {
  const navigation = adminNavigation(ctx.permissions, ctx.roles)
  const role = ctx.roles.includes('super_admin') ? 'Superadmin' : ctx.isAdmin ? 'Admin' : 'Support'
  return (
    <div data-gridex-admin className="min-h-screen bg-[#08090b] text-white [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-cyan-300 [&_[id]]:scroll-mt-32">
      <header className="sticky top-0 z-40 border-b border-white/10 bg-[#0e1014]">
        <div className="mx-auto max-w-7xl px-3 sm:px-6 lg:px-8">
          <div className="flex min-h-16 items-center justify-between gap-2 border-b border-white/[.07]">
            <Link href="/admin" aria-label="Gridex, till översikten" className="inline-flex items-center gap-2">
              <GridexLogo className="size-8 rounded-lg" />
              <span className="font-semibold tracking-tight">Gridex</span>
              <span className="hidden rounded-md border border-white/10 px-2 py-1 text-xs text-white/70 sm:block">{role}</span>
            </Link>
            <div className="flex min-w-0 items-center gap-2 sm:gap-4">
              {ctx.permissions.includes('admin.access') && (
                <Link href="/admin/account" aria-label="Mitt konto" title={ctx.email ?? 'Mitt konto'}
                  className="flex min-h-11 min-w-0 items-center gap-2 text-sm text-white/75 hover:text-white">
                  <span className="grid size-8 shrink-0 place-items-center rounded-full bg-cyan-200/10 font-semibold uppercase text-cyan-200">
                    {ctx.email?.charAt(0) || role.charAt(0)}
                  </span>
                  <span className="hidden max-w-64 truncate sm:inline">{ctx.email ?? 'Mitt konto'}</span>
                </Link>
              )}
              <LogoutButton />
            </div>
          </div>
          <AdminNav {...navigation} />
        </div>
      </header>
      <div className="mx-auto w-full max-w-7xl px-3 py-6 sm:px-6 sm:py-8 lg:px-8">
        {children}
      </div>
    </div>
  )
}

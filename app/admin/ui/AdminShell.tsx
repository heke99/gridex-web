import Link from 'next/link'
import type { AdminContext } from '@/lib/admin/getAdminContext'
import AdminNav from './AdminNav'
import LogoutButton from './LogoutButton'

function formatRoleLabel(roles: string[]) {
  if (!roles.length) return 'Ingen roll'
  return roles.map(role => role === 'super_admin' ? 'Superadmin' : role).join(', ')
}

export default function AdminShell({
  children,
  ctx,
}: {
  children: React.ReactNode
  ctx: AdminContext
}) {
  const roleLabel = formatRoleLabel(ctx.roles)

  return (
    <div className="min-h-screen bg-black text-white">
      <header className="sticky top-0 z-40 border-b border-white/10 bg-black/80 backdrop-blur">
        <div className="mx-auto flex w-full max-w-7xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <div className="min-w-0">
            <Link
              href="/admin"
              className="inline-flex items-center gap-2 text-sm font-semibold tracking-tight"
            >
              <span className="rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2 py-1 text-[10px] uppercase tracking-[0.18em] text-cyan-200">
                Gridex
              </span>
              <span className="text-white">{ctx.roles.includes('super_admin') ? 'Superadmin' : 'Admin'}</span>
            </Link>

            <div className="mt-1 hidden text-xs text-white/60 md:block">
              <span className="truncate">{ctx.email ?? '—'}</span>
              <span className="mx-2 text-white/30">•</span>
              <span className="text-white/80">{roleLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            <Link
              href="/"
              className="hidden h-10 items-center justify-center rounded-2xl border border-white/10 bg-black/30 px-4 text-xs font-medium text-white/80 transition hover:bg-white/5 md:inline-flex"
            >
              Publik sida
            </Link>
            <LogoutButton />
          </div>
        </div>
      </header>

      <div className="mx-auto w-full max-w-7xl px-4 py-5 sm:px-6">
        <div className="mb-5 space-y-4 md:hidden">
          <details className="rounded-2xl border border-white/10">
            <summary className="cursor-pointer p-4 text-sm font-medium">Adminmeny</summary>
            <div className="flex items-center justify-between gap-3 px-4 pb-4 text-xs text-white/75">
              <span className="truncate">{ctx.email ?? '—'}</span>
              <Link href="/" className="shrink-0 underline">Publik sida</Link>
            </div>
            <AdminNav permissions={ctx.permissions} roles={ctx.roles} />
          </details>
        </div>

        <div className="grid grid-cols-1 gap-6 md:grid-cols-[280px_minmax(0,1fr)]">
          <aside className="hidden md:block">
            <div className="sticky top-[92px] max-h-[calc(100dvh-110px)] space-y-4 overflow-y-auto">
              <AdminNav permissions={ctx.permissions} roles={ctx.roles} />
            </div>
          </aside>

          <div className="min-w-0">{children}</div>
        </div>
      </div>
    </div>
  )
}

import Link from 'next/link'
import { redirect } from 'next/navigation'
import { requireAdminPageAccess } from '@/lib/admin/guards'
import { activeSuperAdmin } from '@/lib/admin/paymentEvents'
import ChargingSimulation from './ChargingSimulation'

export const dynamic = 'force-dynamic'

export default async function OptimizationPage() {
  const ctx = await requireAdminPageAccess({anyOf:['admin.access']})
  if (!await activeSuperAdmin(ctx)) redirect('/admin')
  const linked = process.env.GRIDEX_CHARGING_LINK_ENABLED === 'true'
  const planning = linked && process.env.GRIDEX_PLAN_PILOT === 'true'
  return (
    <div className="space-y-5">
      <header className="rounded-3xl border border-white/10 bg-white/5 p-5 sm:p-7">
        <Link href="/admin" className="text-sm text-cyan-300 underline underline-offset-4">Till översikten</Link>
        <h1 className="mt-4 text-3xl font-semibold tracking-tight">Biloptimering</h1>
        <p className="mt-2 text-sm leading-6 text-white/75">
          {planning ? 'Laddplanering på Mina sidor är aktiverad för behöriga konton.'
            : 'Laddplanering på Mina sidor är avstängd i webbportalen.'}
          {' '}Koppling av laddkonto är {linked ? 'aktiverad' : 'avstängd'}.
        </p>
        <nav aria-label="Relaterade tjänster" className="mt-3 flex flex-wrap gap-x-5 text-sm text-cyan-300">
          <Link href="/admin/billing" prefetch={false} className="inline-flex min-h-11 items-center underline">Laddabonnemang</Link>
          <Link href="/admin/white-label" prefetch={false} className="inline-flex min-h-11 items-center underline">White label</Link>
        </nav>
      </header>
      <ChargingSimulation />
    </div>
  )
}

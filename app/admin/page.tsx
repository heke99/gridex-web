import Link from 'next/link'
import { requireAdminPageAccess } from '@/lib/admin/guards'
import { visibleServiceAreas } from '@/lib/admin/serviceAreas'
import { adminNavigation } from '@/lib/admin/nav.schema'
import { canManageStaff, loadCustomerAccountIds } from '@/lib/admin/accountAccess'
import { supabaseService } from '@/lib/supabase/service'

export const dynamic = 'force-dynamic'

type PriceArea = 'SE1' | 'SE2' | 'SE3' | 'SE4'
const AREAS: PriceArea[] = ['SE1', 'SE2', 'SE3', 'SE4']

type IdRow = { id: string }

type PricingVersionRow = {
  id: string
  valid_from: string
}

type PricingAuditRow = {
  id: string
  action: string
  performed_at: string
}

function fmtInt(v: number | null | undefined) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—'
  return new Intl.NumberFormat('sv-SE').format(v)
}

type CountAwaitable = {
  then: (
    onfulfilled: (value: { count: number | null; error: unknown }) => unknown,
    onrejected?: (reason: unknown) => unknown
  ) => unknown
}

async function safeExactCount(builder: CountAwaitable): Promise<number | null> {
  try {
    const res = await builder
    if (res?.error) return null
    return typeof res.count === 'number' ? res.count : null
  } catch {
    return null
  }
}

function Metric({ href, label, value, note, attention }: {
  href: string; label: string; value: string; note: string; attention?: boolean
}) {
  return (
    <Link href={href} prefetch={false}
      className="group min-w-0 rounded-2xl border border-white/10 bg-white/[.035] p-4 transition hover:border-cyan-300/50 sm:p-5">
      <span className="flex items-center justify-between gap-2 text-sm text-white/80">
        {label}<span aria-hidden className="text-white/50 group-hover:text-cyan-200">→</span>
      </span>
      <span className={'mt-2 block text-3xl font-semibold tabular-nums tracking-tight ' + (attention ? 'text-amber-200' : '')}>
        {value}
      </span>
      <span className="mt-1 block text-xs text-white/60">{value === '—' ? 'Uppgift saknas' : note}</span>
    </Link>
  )
}

export default async function AdminDashboard() {
  const ctx = await requireAdminPageAccess({
    anyOf: ['admin.access', 'support_tickets.manage'],
  })

  const supabase = ctx.supabase
  const permissions = ctx.permissions

  const areas = visibleServiceAreas(permissions,ctx.roles)
  const menu = adminNavigation(permissions, ctx.roles)
  const links = [...menu.tabs, ...menu.groups.flatMap(group => group.items)]
  const show = (href: string) => links.some(link => link.href === href)
  const customers = show('/admin/customers')
  const pricing = show('/admin/pricing')
  const contracts = show('/admin/contracts')
  const spot = show('/admin/spot-settings')
  const portfolio = show('/admin/portfolio-pricing')
  const canManageSupport = show('/admin/support-tickets')
  // Match the customer directory, including accounts created with a default
  // customer role before their staff role was applied.
  const customersCountP = customers
    ? loadCustomerAccountIds(supabaseService, undefined, true).then(ids => ids.size).catch(() => null)
    : Promise.resolve(null)

  const contractsTotalP = contracts
    ? safeExactCount(
        supabase.from('contract_products').select('id', {
          count: 'exact',
          head: true,
        })
      )
    : Promise.resolve<number | null>(null)

  const contractsActiveP = contracts
    ? safeExactCount(
        supabase
          .from('contract_products')
          .select('id', { count: 'exact', head: true })
          .eq('is_active', true)
      )
    : Promise.resolve<number | null>(null)

  const publishedAnyP = pricing
    ? (async (): Promise<PricingVersionRow | null> => {
        const { data, error } = await supabase
          .from('contract_pricing_versions')
          .select('id,valid_from')
          .eq('is_published', true)
          .order('valid_from', { ascending: false })
          .limit(1)
          .maybeSingle<PricingVersionRow>()

        if (error || !data) return null
        return data
      })()
    : Promise.resolve<PricingVersionRow | null>(null)

  const auditLatestP = show('/admin/audit/pricing')
    ? (async (): Promise<PricingAuditRow | null> => {
        const { data, error } = await supabase
          .from('pricing_version_audit')
          .select('id,action,performed_at')
          .order('performed_at', { ascending: false })
          .limit(1)
          .maybeSingle<PricingAuditRow>()

        if (error || !data) return null
        return data
      })()
    : Promise.resolve<PricingAuditRow | null>(null)

  const spotCoverageP = spot
    ? (async () => {
        const { data: activeSpot, error } = await supabase
          .from('contract_products')
          .select('id')
          .eq('contract_type', 'spot_hourly')
          .eq('is_active', true)

        if (error || !activeSpot) return null
        const spotIds = (activeSpot ?? []).map((row: IdRow) => row.id)
        const expected = spotIds.length * AREAS.length

        if (!spotIds.length) return { expected: 0, actual: 0 }

        const { count, error: countError } = await supabase
          .from('gridex_spot_area_settings')
          .select('contract_id', { count: 'exact', head: true })
          .in('contract_id', spotIds)

        return countError || count === null ? null : { expected, actual: count }
      })()
    : Promise.resolve<{ expected: number; actual: number } | null>(null)

  const portfolioCoverageP = portfolio
    ? (async () => {
        const { data: activePortfolio, error } = await supabase
          .from('contract_products')
          .select('id')
          .in('contract_type', ['portfolio_managed', 'fixed'])
          .eq('is_active', true)

        if (error || !activePortfolio) return null
        const ids = (activePortfolio ?? []).map((row: IdRow) => row.id)
        const expected = ids.length * AREAS.length

        if (!ids.length) return { expected: 0, actual: 0 }

        const { count, error: countError } = await supabase
          .from('gridex_portfolio_area_pricing')
          .select('contract_id', { count: 'exact', head: true })
          .in('contract_id', ids)

        return countError || count === null ? null : { expected, actual: count }
      })()
    : Promise.resolve<{ expected: number; actual: number } | null>(null)

  const supportOpenP = canManageSupport
    ? safeExactCount(
        supabase
          .from('customer_support_tickets')
          .select('id', { count: 'exact', head: true })
          .in('status', ['open', 'waiting_on_customer', 'waiting_on_internal'])
      )
    : Promise.resolve<number | null>(null)

  const supportResolvedP = canManageSupport
    ? safeExactCount(
        supabase
          .from('customer_support_tickets')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'resolved')
      )
    : Promise.resolve<number | null>(null)

  const supportUnassignedP = canManageSupport
    ? safeExactCount(
        supabase
          .from('customer_support_tickets')
          .select('id', { count: 'exact', head: true })
          .is('assigned_user_id', null)
          .in('status', ['open', 'waiting_on_customer', 'waiting_on_internal'])
      )
    : Promise.resolve<number | null>(null)

  const [
    customersCount,
    contractsTotal,
    contractsActive,
    publishedAny,
    latestAudit,
    spotCoverage,
    portfolioCoverage,
    supportOpen,
    supportResolved,
    supportUnassigned,
  ] = await Promise.all([
    customersCountP,
    contractsTotalP,
    contractsActiveP,
    publishedAnyP,
    auditLatestP,
    spotCoverageP,
    portfolioCoverageP,
    supportOpenP,
    supportResolvedP,
    supportUnassignedP,
  ])


  const action = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 text-sm font-medium hover:bg-white/10'
  const coverage = (data: typeof spotCoverage) => data ? fmtInt(data.actual) + ' / ' + fmtInt(data.expected) : '—'
  return (
    <div className="space-y-7">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-semibold tracking-tight">Översikt</h1>
        {show('/admin/users') && canManageStaff(ctx) && (
          <Link className={action} href="/admin/users#skapa-personal" prefetch={false}>
            <span aria-hidden className="text-xl text-cyan-200">+</span> Skapa personalkonto
          </Link>
        )}
      </div>
      {customers && (
        <form action="/admin/customers" role="search" aria-label="Sök kund"
          className="flex items-center gap-2 rounded-2xl border border-white/15 bg-[#111419] p-2 pl-4 focus-within:border-cyan-200">
          <svg aria-hidden className="size-5 shrink-0 text-white/60" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="10.5" cy="10.5" r="7" /><path d="m16 16 5 5" />
          </svg>
          <input type="search" aria-label="Namn, e-post eller kundnummer" name="q" maxLength={100}
            placeholder="Namn eller e-post" className="min-h-11 min-w-0 flex-1 bg-transparent px-1 text-base placeholder:text-white/55" />
          <button type="submit" className="min-h-11 rounded-xl bg-cyan-300 px-4 text-sm font-semibold text-black hover:bg-cyan-200 sm:px-6">
            Sök kund
          </button>
        </form>
      )}

      {(customers || canManageSupport) && <section aria-label="Kunder och ärenden" className="grid gap-3 min-[360px]:grid-cols-2 lg:grid-cols-4">
        {customers && <Metric href="/admin/customers" label="Aktiva kundkonton"
          value={fmtInt(customersCount)} note="Visa alla kunder" />}
        {canManageSupport && <>
          <Metric href="/admin/support-tickets" label="Öppna ärenden" value={fmtInt(supportOpen)} note="Inklusive väntande" />
          <Metric href="/admin/support-tickets?scope=unassigned" label="Utan handläggare"
            value={fmtInt(supportUnassigned)} note="Öppna ärenden" attention={!!supportUnassigned} />
          <Metric href="/admin/support-tickets?status=resolved" label="Lösta ärenden" value={fmtInt(supportResolved)} note="Visa avslutade ärenden" />
        </>}
      </section>}

      {!customers && !canManageSupport && !pricing && !areas.length && (
        <p className="text-sm text-white/70">Öppna Mer för att se de verktyg som ingår i din roll.</p>
      )}

      {areas.length > 0 && <section>
        <h2 className="mb-3 text-lg font-semibold">Tjänster</h2>
        <nav aria-label="Tjänster" className="grid gap-3 md:grid-cols-2">
          {areas.map(area => (
            <Link key={area.href} href={area.href} prefetch={false}
              className="group flex min-w-0 items-center gap-4 rounded-2xl border border-white/10 bg-white/[.035] p-4 transition hover:border-cyan-300/50 sm:p-5">
              <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor"
                strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"
                className="size-11 shrink-0 rounded-xl bg-cyan-300/10 p-2.5 text-cyan-200">
                <path d={area.icon} />
              </svg>
              <span className="min-w-0">
                <span className="block font-semibold">{area.label}</span>
                <span className="block text-sm text-white/65">{area.subtitle}</span>
              </span>
              <span aria-hidden className="ml-auto text-white/55 group-hover:text-cyan-300">→</span>
            </Link>
          ))}
        </nav>
      </section>}

      {(contracts || pricing || spot || portfolio) && <details open={!areas.length} className="rounded-2xl border border-white/10 bg-white/[.025]">
        <summary className="cursor-pointer rounded-2xl px-5 py-4 font-medium hover:bg-white/5">
          Elprodukter och priser
          <span className="mt-1 block pl-5 text-sm font-normal text-white/65 sm:ml-4 sm:inline sm:pl-0">
            {!pricing ? '' : publishedAny ? 'Publicerad prisversion från ' + new Date(publishedAny.valid_from).toLocaleDateString('sv-SE', { timeZone:'Europe/Stockholm' })
              : 'Ingen prispublicering bekräftad'}
          </span>
        </summary>
        <div className="space-y-4 p-4 pt-1">
          <div className="grid gap-3 sm:grid-cols-3">
            {contracts && <Metric href="/admin/contracts" label="Elprodukter" value={fmtInt(contractsActive) + ' / ' + fmtInt(contractsTotal)} note="Aktiva av totalt antal" />}
            {spot && <Metric href="/admin/spot-settings" label="Spotpris" value={coverage(spotCoverage)} note="Inställda elområden av förväntat antal" />}
            {portfolio && <Metric href="/admin/portfolio-pricing" label="Portfölj och fastpris" value={coverage(portfolioCoverage)} note="Prissatta elområden av förväntat antal" />}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {pricing && <><Link href="/admin/pricing" className={action}>Prisversioner</Link>
            <Link href="/admin/calculator" className={action}>Kalkylator</Link>
            <Link href="/admin/customer-spec" className={action}>Kundspecifikation</Link></>}
            {latestAudit && <span className="text-sm text-white/65">Senaste prisändring {new Date(latestAudit.performed_at).toLocaleString('sv-SE', { timeZone:'Europe/Stockholm' })}</span>}
          </div>
        </div>
      </details>}
    </div>
  )
}

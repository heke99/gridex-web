import { pricingFilter, pricingHistory, type Search } from './history'
import { pricingRead } from '@/app/admin/pricing/access'
import { canAccessByRule } from '@/lib/admin/guards'
// app/admin/audit/pricing/page.tsx
import Link from 'next/link'
import { requireOperationsPage } from '@/lib/admin/operationsPage'

export const dynamic = 'force-dynamic'

type Contract = {
  id: string
  name: string
  slug: string
}

export default async function PricingAuditPage({
  searchParams,
}: {
  searchParams?: Promise<Search>
}) {
  const ctx = await requireOperationsPage('audit')
  const supabase = ctx.supabase

  const filter = pricingFilter(await searchParams ?? {})
  if (!filter) return <div role="alert">Kontrollera filtret och datumintervallet. <Link className="underline" href="/admin/audit/pricing">Rensa filtret</Link></div>
  const {contract,action,from,to,limit} = filter

  const { data: contractsData, error: contractsError } = await supabase
    .from('contract_products')
    .select('id,name,slug')
    .order('name', { ascending: true })

  const contracts: Contract[] = contractsData ?? []
  const contractNames = new Map(contracts.map(item => [item.id,item.name]))

  const {data, error} = await pricingHistory(supabase,filter)
  const rows = data ?? []

  const exportParams = new URLSearchParams()
  if (contract) exportParams.set('contract', contract)
  if (action) exportParams.set('action', action)
  if (from) exportParams.set('from', from)
  if (to) exportParams.set('to', to)
  exportParams.set('limit', String(limit))

  const exportHref = `/admin/audit/pricing/export?${exportParams.toString()}`

  return (
    <div className="space-y-8">
      <div className="rounded-3xl border border-gray-800 bg-gray-950 p-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold">Prishistorik</h1>
            <p className="text-gray-400 mt-2">
              Publicering och avpublicering per avtal. Datum och tider visas i svensk tid.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {!error && <a
              href={exportHref}
              className="rounded-xl border border-gray-800 bg-black/40 px-4 py-2 text-sm text-white hover:border-cyan-500/40"
            >
              Hämta CSV
            </a>}
            {canAccessByRule(ctx,pricingRead) && <Link
              href="/admin/pricing"
              className="rounded-xl bg-cyan-500 px-4 py-2 text-sm font-bold text-black"
            >
              Till prishantering
            </Link>}
          </div>
        </div>
      </div>

      {/* Filter */}
      <form className="rounded-3xl border border-gray-800 bg-gray-950 p-6">
        {contractsError && <p role="alert" className="mb-3 text-sm text-amber-200">Avtalslistan kunde inte hämtas. Uppdatera sidan för att försöka igen.</p>}
        <div className="grid gap-4 grid-cols-1 lg:grid-cols-3">
          <div className="lg:col-span-2">
            <label className="text-xs text-gray-400">Kontrakt</label>
            <select
              name="contract"
              defaultValue={contract}
              className="mt-2 w-full rounded-xl border border-gray-800 bg-black/40 px-3 py-2 text-sm"
            >
              <option value="">Alla</option>
              {contract && !contractNames.has(contract) && <option value={contract}>Valt avtal</option>}
              {contracts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.slug})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-xs text-gray-400">Åtgärd</label>
            <select
              name="action"
              defaultValue={action}
              className="mt-2 w-full rounded-xl border border-gray-800 bg-black/40 px-3 py-2 text-sm"
            >
              <option value="">Alla</option>
              <option value="publish">Publicering</option>
              <option value="unpublish">Avpublicering</option>
            </select>
          </div>

          <div>
            <label className="text-xs text-gray-400">Från</label>
            <input
              name="from"
              type="date"
              defaultValue={from}
              className="mt-2 w-full rounded-xl border border-gray-800 bg-black/40 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label className="text-xs text-gray-400">Till och med</label>
            <input
              name="to"
              type="date"
              defaultValue={to}
              className="mt-2 w-full rounded-xl border border-gray-800 bg-black/40 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label className="text-xs text-gray-400">Antal händelser</label>
            <input
              name="limit"
              type="number"
              min={10}
              max={500}
              defaultValue={String(limit)}
              className="mt-2 w-full rounded-xl border border-gray-800 bg-black/40 px-3 py-2 text-sm"
            />
          </div>
        </div>

        <div className="mt-5">
          <button
            type="submit"
            className="rounded-xl bg-white px-4 py-2 text-sm font-semibold text-black hover:bg-white/90"
          >
            Filtrera
          </button>
        </div>
      </form>

      {/* Table */}
      <div className="rounded-3xl border border-gray-800 bg-gray-950 p-6">
        {error && (
          <div role="alert" className="mb-4 rounded-2xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-200">
            Prishistoriken kunde inte hämtas. Försök igen.
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-gray-400">
              <tr>
                <th className="py-2 pr-4">Tid</th>
                <th className="py-2 pr-4">Åtgärd</th>
                <th className="py-2 pr-4">Avtal</th>
                <th className="py-2 pr-4">Version</th>
                <th className="py-2 pr-4">Utförd av</th>
              </tr>
            </thead>
            <tbody className="text-gray-200">
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-gray-800">
                  <td className="py-3 pr-4">
                    {new Date(r.performed_at).toLocaleString('sv-SE',{timeZone:'Europe/Stockholm'})}
                  </td>
                  <td className="py-3 pr-4">
                    <span
                      className={
                        r.action === 'publish'
                          ? 'text-emerald-300'
                          : 'text-amber-300'
                      }
                    >
                      {r.action === 'publish' ? 'Publicering' : 'Avpublicering'}
                    </span>
                  </td>
                  <td className="py-3 pr-4 font-mono text-xs text-gray-400">
                    {contractNames.get(r.contract_id) || 'Avtal saknas'}
                  </td>
                  <td className="py-3 pr-4 font-mono text-xs text-gray-400">
                    {String(r.version_id ?? '').slice(0,8) || '—'}
                  </td>
                  <td className="py-3 pr-4 font-mono text-xs text-gray-400">
                    {String(r.performed_by ?? '').slice(0,8) || '—'}
                  </td>
                </tr>
              ))}

              {!error && rows.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-6 text-gray-500">
                    Inga händelser matchar filtret.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="mt-4 text-xs text-gray-500">
          CSV-filen använder samma filter och antal händelser som listan.
        </div>
      </div>
    </div>
  )
}
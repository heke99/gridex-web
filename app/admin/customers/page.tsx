import { customerAccess } from '@/lib/admin/serviceAreas'
import Link from 'next/link'
import { requireAdminPageAccess } from '@/lib/admin/guards'
import { canManageCustomers } from '@/lib/admin/accountAccess'
import { getCustomerAdminOverview, customerPageSize } from '@/lib/admin/customerAdmin'
import CustomerAccountForm from '@/app/admin/users/CustomerAccountForm'
import { customerSearch, customerUrl, type Search } from './navigation'

export const dynamic = 'force-dynamic'
const button = 'inline-flex min-h-11 items-center justify-center rounded-xl border border-white/15 px-4 text-sm font-medium hover:border-cyan-300 focus-visible:outline-cyan-300'
const primary = 'inline-flex min-h-11 items-center justify-center rounded-xl bg-cyan-300 px-4 text-sm font-semibold text-black hover:bg-cyan-200'

export default async function AdminCustomersPage({searchParams}: {searchParams?: Promise<Search>}) {
  const viewer = await requireAdminPageAccess(customerAccess)
  const manage = viewer.permissions.includes('admin.access') && canManageCustomers(viewer)
  const {q,filter,page} = customerSearch(await searchParams)
  const overview = await getCustomerAdminOverview(q,page,filter)
  const filters = [
    ['all','Alla kunder',overview.totalCustomers],
    ['active','Aktivt avtal',overview.activeCustomers],
    ['signed','Signerat avtal',overview.signedCustomers],
    ['documents','Med dokument',overview.customersWithDocuments],
  ] as const
  const start = (overview.page - 1) * customerPageSize
  return <div className="min-w-0 space-y-5 [overflow-wrap:anywhere]">
    <section className="rounded-3xl border border-white/10 bg-white/5 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-semibold tracking-tight">Kunder</h1>
        {manage && <a className={primary} href="#skapa-kund">Skapa kundkonto</a>}
      </div>
      <form key={q} action="/admin/customers" method="get" role="search" className="mt-5">
        <label htmlFor="customer-query" className="text-sm font-medium">Sök kund</label>
        <div className="mt-2 grid grid-cols-2 gap-2 lg:grid-cols-[minmax(0,1fr)_auto_auto]">
          <input id="customer-query" name="q" type="search" maxLength={160} defaultValue={q} autoComplete="off"
            placeholder="Namn, kundnummer eller e-post" aria-describedby="search-help"
            className="col-span-2 min-h-11 w-full min-w-0 rounded-xl border border-white/25 bg-black/50 px-3 text-base outline-cyan-300 placeholder:text-white/55 lg:col-span-1" />
          {filter !== 'all' && <input type="hidden" name="filter" value={filter} />}
          <button type="submit" className={primary}>Sök</button>
          <Link href="/admin/customers" prefetch={false} className={button}>Rensa</Link>
        </div>
        <p id="search-help" className="mt-3 text-sm text-white/70">Du kan också söka på telefon, fullständigt personnummer, konto-id eller avtalsreferens.</p>
      </form>
    </section>
    <nav aria-label="Filtrera sökresultat" className="grid grid-cols-2 gap-2 xl:grid-cols-4">
      {filters.map(([key,label,count]) =>
        <Link key={key} href={customerUrl(q,key,1)} prefetch={false} aria-current={filter === key ? 'page' : undefined}
          className={'rounded-2xl border p-3 hover:border-cyan-300 sm:p-4 ' + (filter === key ? 'border-cyan-300 bg-cyan-300/10 text-cyan-200' : 'border-white/10 bg-white/5')}>
          <span className="block text-sm">{label}</span>
          <span className="mt-1 block text-2xl font-semibold tabular-nums">{count}</span>
        </Link>)}
    </nav>
    <section aria-label="Sökresultat" className="overflow-hidden rounded-3xl border border-white/10">
      <p role="status" className="bg-white/5 px-4 py-3 text-sm text-white/80">
        {overview.matches ? `Visar ${start + 1}–${start + overview.cards.length} av ${overview.matches}` : 'Inga träffar'}
        {q && <> för ”{q}”</>}
      </p>
      {!overview.matches && <div className="space-y-3 p-5 text-sm text-white/80">
        <p>{q || filter !== 'all' ? 'Prova ett annat sökord eller ta bort filtret.' : 'Det finns inga registrerade kundkonton ännu.'}</p>
        {(q || filter !== 'all') && <Link className={button} href="/admin/customers">Visa alla kunder</Link>}
      </div>}
      <ul className="divide-y divide-white/10">
        {overview.cards.map(customer =>
          <li key={customer.userId}>
            <Link href={customerUrl(q,filter,overview.page,customer.userId)} prefetch={false}
              className="grid min-w-0 gap-3 p-4 hover:bg-white/5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cyan-300 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_auto] lg:items-center">
              <div className="min-w-0">
                <h2 className="font-semibold">{customer.fullName}</h2>
                {customer.companyName && customer.companyName !== customer.fullName && <p className="text-sm text-white/80">{customer.companyName}</p>}
                <p className="text-sm text-white/75">{customer.email || 'E-post saknas'}</p>
                {customer.userStatus === 'inactive' && <span className="text-sm text-amber-200">Inaktivt konto</span>}
              </div>
              <div className="text-sm">
                <p>{customer.customerNumber ? 'Kundnummer ' + customer.customerNumber : 'Kundnummer saknas'}</p>
                <p className="text-white/70">{customer.agreementsCount} avtal · {customer.documentsCount} dokument</p>
              </div>
              <span className="text-sm font-semibold text-cyan-200">Öppna kundkort <span aria-hidden>→</span></span>
            </Link>
          </li>)}
      </ul>
      {overview.pages > 1 && <nav aria-label="Sidor" className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 p-4">
        {overview.page > 1 && <Link prefetch={false} className={button} href={customerUrl(q,filter,overview.page - 1)}>Föregående</Link>}
        <span className="text-sm">Sida {overview.page} av {overview.pages}</span>
        {overview.page < overview.pages && <Link prefetch={false} className={button} href={customerUrl(q,filter,overview.page + 1)}>Nästa</Link>}
      </nav>}
    </section>
    {manage && <CustomerAccountForm />}
  </div>
}

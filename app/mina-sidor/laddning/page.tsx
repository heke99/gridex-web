import { formatChargingSession, chargingCancellationLabel, chargingSessionLabels, chargingSubscriptionLabel, isActiveChargingSession } from '@/packages/mobile-foundation/src/chargingOverview'
import {FamilySharing,Plan,Battery,IndependentBattery} from './Plan'
import Link from 'next/link'
import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { CustomerPortalAccessError, getPortalSession } from '@/lib/customerPortal/service'
import { ChargingServiceError, chargingHttpsOrigin, chargingLinkEnabled, chargingOptions, loadChargingOverview } from '@/lib/charging/accountLink'
import { publicChargingPortalHref } from '@/lib/charging/publicPortal.mjs'
import { chargingSessionTime, formatCustomerDateTime } from '@/packages/mobile-foundation/src/customerDate'

const path = '/mina-sidor/laddning'
const date = new Intl.DateTimeFormat('sv-SE',{dateStyle:'medium',timeZone:'Europe/Stockholm'})

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title:'Laddning – Mina sidor',robots:{index:false,follow:false} }

function fleetRegistrationUrl(account: string) {
  try {
    const url = new URL('/bilar', chargingHttpsOrigin(process.env.GRIDEX_CHARGING_PORTAL_ORIGIN))
    url.searchParams.set('account', account)
    return url.href
  } catch {
    return null
  }
}

function RemoveLinkForm() {
  return (
    <form action="/api/charging/link/revoke" method="post">
      <button className="min-h-11 underline" type="submit">Ta bort kopplingen</button>
    </form>
  )
}

function LinkForm({returning}: {returning?:boolean}) {
  return (
    <form action="/api/charging/link/begin" method="post">
      <button className="min-h-11 rounded-lg bg-[var(--gx-accent)] px-4 font-semibold text-[var(--gx-accent-ink)]" type="submit">
        {returning ? 'Koppla laddkontot igen' : 'Koppla ditt laddkonto'}
      </button>
    </form>
  )
}

function ChargingSessionLink({id, createdAt, plate, prefetch}: {
  id: string
  createdAt: string
  plate?: string | null
  prefetch?: false
}) {
  const dateTime = chargingSessionTime(createdAt,id)
  return (
    <Link
      href={`${path}/sessioner/${id}`}
      prefetch={prefetch}
      aria-label={`Visa laddsession ${dateTime}${plate ? ` för ${plate}` : ''}`}
      className="underline"
    >
      <time dateTime={createdAt}>{dateTime}</time>
    </Link>
  )
}

async function ChargingContent({searchParams}: {searchParams: Record<string,string|string[]|undefined>}) {
  const subject = await getPortalSession().then(({user}) => user.email_confirmed_at && !user.is_anonymous ? user.id : null).catch(error => {
    if (error instanceof CustomerPortalAccessError) redirect('/login?' + new URLSearchParams({next:path}))
    return null
  })
  if (!subject) return <p role="status">Inloggningen kan inte verifieras just nu. <Link className="underline" href={path}>Försök igen</Link>.</p>
  if (!chargingLinkEnabled()) {
    return <p>Du kan se din bil, ditt abonnemang och din laddhistorik i <a className="underline" href={publicChargingPortalHref('signIn')}>laddportalen</a>.</p>
  }

  const query = new URLSearchParams()
  for (const [key,value] of Object.entries(searchParams)) {
    if (key === 'feedback' || value === undefined) continue
    for (const entry of Array.isArray(value) ? value : [value]) query.append(key,entry)
  }
  const options = chargingOptions(query)
  if (!options) return <p role="status">Kontot eller sidan kunde inte hämtas. <Link className="underline" href={path}>Visa Laddning</Link>.</p>

  const overview = await loadChargingOverview(subject,options).catch(error =>
    error instanceof ChargingServiceError ? error : null)
  if (overview instanceof ChargingServiceError && overview.status === 409) {
    return <div className="space-y-3"><p>Verifiera ditt befintliga laddkonto för att se din bil, ditt abonnemang och din laddhistorik här.</p><LinkForm /></div>
  }
  if (overview instanceof ChargingServiceError && overview.status === 403) {
    if (searchParams.feedback === 'removed' && !options.account) {
      return <div className="space-y-3"><p role="status">Kopplingen är borttagen. Ditt laddabonnemang påverkas inte.</p><LinkForm returning /></div>
    }
    return <div className="space-y-3"><p role="status">Du har inte åtkomst till det här laddkontot.</p>
      {options.account ? <Link className="underline" href={path}>Visa mitt laddkonto</Link> : <><LinkForm returning /><RemoveLinkForm /></>}
      <p><Link className="underline" href="/kundservice">Kontakta kundservice</Link></p>
    </div>
  }

  if (!overview || overview instanceof ChargingServiceError) {
    return <p role="status">Laddningen kan inte hämtas just nu. <Link className="underline" href={path}>Försök igen</Link>.</p>
  }

  const plate = new Map(overview.vehicles.map(vehicle => [vehicle.id,vehicle.plate]))
  for(const sub of overview.subscriptions)if(sub.plate)plate.set(sub.vehicleId,sub.plate)
  const pageLink=(label:string,cursor?:string)=><Link prefetch={false} className="inline-flex min-h-11 items-center underline"
    href={path+'?'+new URLSearchParams({account:overview.accountId,...(cursor?{cursor}:{})}).toString()}>{label}</Link>
  const activeSessions = overview.activeSessions
  const activeIds = new Set(activeSessions?.items.map(session => session.id))
  const history = activeSessions
    ? overview.sessions.filter(session => !isActiveChargingSession(session.status) && !activeIds.has(session.id))
    : overview.sessions
  const historyEmpty = activeSessions && (options.cursor || overview.page.hasMore) ? 'Inga avslutade laddningar på den här sidan.'
    : activeSessions && (activeSessions.items.length || overview.sessions.length) ? 'Inga avslutade laddningar ännu.' : 'Inga laddningar ännu.'
  const next = new URLSearchParams({account:overview.accountId})
  const accountQuery = next.toString()
  if (overview.page.nextCursor) next.set('cursor',overview.page.nextCursor)
  const selectedAccount = overview.accounts.find(account => account.id === overview.accountId)
  const registrationUrl = selectedAccount?.kind === 'business' && selectedAccount.canManageFleetVehicles
    ? fleetRegistrationUrl(selectedAccount.id)
    : null
  return (
    <div className="space-y-7">
      {overview.accounts.length > 1 && <form method="get" className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1">
          Laddkonto
          <select className="min-h-11 rounded-lg border border-white/20 bg-[var(--gx-surface)] px-3" name="account" defaultValue={overview.accountId}>
            {overview.accounts.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
          </select>
        </label>
        <button type="submit" className="min-h-11 rounded-lg border border-white/20 px-4">Visa konto</button>
      </form>}
      {process.env.GRIDEX_BATTERY_PREVIEW==='true' && (!selectedAccount?.energyAccess||selectedAccount.energyAccess==='plan') && <Battery key={'battery'+overview.accountId} account={overview.accountId}/>}
      {options.cursor && pageLink('Tillbaka till första sidan')}
      {overview.vehicleCursor && pageLink('Visa nästa sida med bilar',overview.vehicleCursor)}
      <section id="laddplan" className="scroll-mt-24">
      {process.env.GRIDEX_PLAN_PILOT==='true' && selectedAccount?.energyAccess!=='none' ? <Plan family={selectedAccount?.kind==='personal'&&process.env.GRIDEX_FAMILY_DEPARTURES==='true'} nextOnly={selectedAccount?.energyAccess==='next'} key={overview.accountId+':'+overview.vehicles[0]?.id} account={overview.accountId} cars={overview.vehicles}/>
        : <p>Laddplanering är inte aktiverad för detta konto. Kontakta support@gridex.se om du behöver hjälp med åtkomsten.</p>}
      </section>
      <div className="grid gap-5 md:grid-cols-2">
        <section className="rounded-2xl border border-white/10 bg-[var(--gx-surface)] p-5">
          <h2 className="mb-3 text-xl font-semibold">Bilar</h2>
          {overview.vehicles.length ? <ul className="space-y-2">{overview.vehicles.map(vehicle => <li key={vehicle.id}>
            {vehicle.plate} <span className="text-sm text-[var(--gx-text-muted)]">· {vehicle.verified ? 'Verifierad' : 'Väntar på verifiering'}</span>
          </li>)}</ul> : <p>Inga bilar på kontot.</p>}
          {(overview.vehiclesHasMore || registrationUrl) && <div className="mt-2 flex flex-wrap gap-x-4">
            {overview.vehiclesHasMore && <Link
              href={`${path}/bilar?${accountQuery}`} prefetch={false}
              className="inline-flex min-h-11 items-center text-[var(--gx-accent)] underline"
            >Visa alla bilar</Link>}
            {registrationUrl && <a
              href={registrationUrl} referrerPolicy="no-referrer"
              className="inline-flex min-h-11 items-center text-[var(--gx-accent)] underline"
            >Registrera företagsfordon</a>}
          </div>}
        </section>
        <section className="rounded-2xl border border-white/10 bg-[var(--gx-surface)] p-5">
          <h2 className="mb-3 text-xl font-semibold">Abonnemang</h2>
          {overview.subscriptions.length>0 && overview.accounts.find(a=>a.id===overview.accountId)?.kind==='personal' &&
            <p className="mb-3">För att säga upp laddabonnemanget, skriv till <a href="mailto:support@gridex.se" className="underline">support@gridex.se</a>. Ange namn och registreringsnummer.</p>}
          {overview.subscriptionCursor && pageLink('Visa fler abonnemang',overview.subscriptionCursor)}
          {overview.subscriptions.length ? <ul className="space-y-2">{overview.subscriptions.map(subscription => {
            const cancellation = subscription.cancellation
            return <li key={subscription.id}>
              {plate.get(subscription.vehicleId) ?? 'Laddabonnemang'} · {chargingSubscriptionLabel(subscription.contract, subscription.billing, subscription.withdrawalState)}
              {!subscription.withdrawalState && !cancellation?.confirmedEndAt && <> · betalperiod till {date.format(new Date(subscription.endsAt))}</>}
              {cancellation && (
                <div className="mt-2 border-l border-white/20 pl-3">
                  <h3 className="text-sm font-semibold">Uppsägning</h3>
                  <dl className="mt-1 grid gap-2 text-sm">
                    <div><dt className="text-[var(--gx-text-muted)]">Status</dt><dd>{chargingCancellationLabel(cancellation.status)}</dd></div>
                    {cancellation.requestedAt && <div>
                      <dt className="text-[var(--gx-text-muted)]">Begäran registrerad</dt>
                      <dd><time dateTime={cancellation.requestedAt}>{formatCustomerDateTime(cancellation.requestedAt)}</time></dd>
                    </div>}
                    {cancellation.requestedEndAt && <div>
                      <dt className="text-[var(--gx-text-muted)]">Begärt slutdatum</dt>
                      <dd><time dateTime={cancellation.requestedEndAt}>{formatCustomerDateTime(cancellation.requestedEndAt)}</time></dd>
                    </div>}
                    {cancellation.confirmedEndAt && <div>
                      <dt className="text-[var(--gx-text-muted)]">Bekräftat slutdatum</dt>
                      <dd><time dateTime={cancellation.confirmedEndAt}>{formatCustomerDateTime(cancellation.confirmedEndAt)}</time></dd>
                    </div>}
                  </dl>
                </div>
              )}
              {subscription.homeSettlementAvailable === true && <div>
                <Link
                  href={`${path}/hemunderlag/${subscription.id}?${accountQuery}`}
                  prefetch={false}
                  aria-label={`Visa beräknat hemunderlag${plate.has(subscription.vehicleId) ? ` för ${plate.get(subscription.vehicleId)}` : ''}`}
                  className="inline-flex min-h-11 items-center text-[var(--gx-accent)] underline"
                >Beräknat hemunderlag</Link>
              </div>}
            </li>
          })}</ul> : <p>Inga abonnemang på kontot.</p>}
        </section>
      </div>
      {activeSessions && activeSessions.items.length > 0 && <section>
        <h2 className="mb-3 text-xl font-semibold">Aktuell laddning</h2>
        <ul className="divide-y divide-white/10">{activeSessions.items.map(session => (
          <li key={session.id} className="flex flex-wrap gap-x-3 py-3">
            <ChargingSessionLink id={session.id} createdAt={session.createdAt} plate={session.plate} prefetch={false} />
            {session.plate && <span>{session.plate}</span>}
            <span>{chargingSessionLabels[session.status] ?? 'Status saknas'}</span>
          </li>
        ))}</ul>
        {overview.activeCursor && pageLink('Visa fler aktuella laddningar',overview.activeCursor)}
        {activeSessions.hasMore && <p>Fler aktuella laddningar finns på kontot.</p>}
        <form action={path} method="get">
          <input type="hidden" name="account" value={overview.accountId} />
          {options.cursor && <input type="hidden" name="cursor" value={options.cursor} />}
          <button type="submit" className="min-h-11 underline">Uppdatera aktuell laddning</button>
        </form>
      </section>}
      <section>
        <h2 className="mb-3 text-xl font-semibold">Laddhistorik</h2>
        {history.length ? <ul className="divide-y divide-white/10">{history.map(session => <li key={session.id} className="flex flex-wrap gap-x-3 py-3">
          <ChargingSessionLink id={session.id} createdAt={session.createdAt} plate={plate.get(session.vehicleId)} />
          {plate.has(session.vehicleId) && <span>{plate.get(session.vehicleId)}</span>}
          <span>{chargingSessionLabels[session.status] ?? 'Status saknas'}</span>
          {session.status === 'completed' && <span>{formatChargingSession(session)}</span>}
        </li>)}</ul> : <p>{historyEmpty}</p>}
        {overview.page.hasMore && <Link className="inline-flex min-h-11 items-center underline" href={path + '?' + next.toString()}>Visa äldre laddningar</Link>}
      </section>
      <div className="flex flex-wrap gap-x-5">
        <Link
          href={`${path}/bestallningar?${accountQuery}`} prefetch={false}
          className="inline-flex min-h-11 items-center text-[var(--gx-accent)] underline"
        >Visa beställningar</Link>
        {selectedAccount?.canReadRoamingCostPeriods && <Link
          href={`${path}/flottkostnader?${accountQuery}`} prefetch={false}
          className="inline-flex min-h-11 items-center text-[var(--gx-accent)] underline"
        >Visa flottkostnader</Link>}
      </div>
      <details>
        <summary className="cursor-pointer">Hantera kontokoppling</summary>
        <p className="my-2">Om du tar bort kopplingen kan du fortfarande logga in via laddportalen.</p>
        <RemoveLinkForm />
      </details>
    </div>
  )
}

export default async function ChargingPage({searchParams}: {searchParams:Promise<Record<string,string|string[]|undefined>>}) {
  const query = await searchParams
  return (
    <div className="mx-auto max-w-6xl px-6 py-10">
      <nav className="mb-6 flex gap-5" aria-label="Mina tjänster">
        <Link className="inline-flex min-h-11 items-center hover:underline" href="/mina-sidor">El</Link>
        <Link className="inline-flex min-h-11 items-center font-semibold text-[var(--gx-accent)]" href={path} aria-current="page">Laddning</Link>
      </nav>
      <h1 className="mb-6 text-4xl font-semibold">Laddning</h1>
      {query.feedback === 'invalid' && <p className="mb-4" role="status">Kopplingen kunde inte verifieras. Starta ett nytt försök.</p>}
      {query.feedback === 'unavailable' && <p className="mb-4" role="status">Kopplingen kan inte hanteras just nu. Försök igen om en stund.</p>}
      {process.env.GRIDEX_FAMILY_DEPARTURES==='true'&&chargingLinkEnabled()&&!query.account&&<FamilySharing/>}
      {process.env.GRIDEX_INDEPENDENT_BATTERY==='true'&&chargingLinkEnabled()&&!query.account&&<IndependentBattery/>}
      <ChargingContent searchParams={query} />
    </div>
  )
}

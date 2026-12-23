import Link from 'next/link'
import { redirect } from 'next/navigation'
import { requireAdminPageAccess } from '@/lib/admin/guards'
import { paymentEvents, states, type Filter } from '@/lib/admin/paymentEvents'

export const dynamic = 'force-dynamic'
const labels = {all:'Alla',failed:'Misslyckade',pending:'Väntande',done:'Behandlade'}
const types: Record<string,string> = {
  'invoice.paid':'Faktura betald', 'invoice.payment_failed':'Fakturabetalning nekad',
  'checkout.session.completed':'Köp slutfört', 'checkout.session.expired':'Köplänk utgången',
  'charge.refunded':'Återbetalning', 'customer.subscription.deleted':'Abonnemang avslutat',
  'customer.subscription.updated':'Abonnemang uppdaterat',
}
const reasons: Record<string,string> = {
  external_test:'Externt test', manual_test_credit:'Manuell testfaktura med saldo',
  external_test_renewal:'Extern testförnyelse', prepaid_test_refunded:'Återbetalat engångstest',
  cancelled_test_subscription:'Avslutat testabonnemang',
  PAYMENT_MAPPING_PENDING:'Orderkoppling saknas', RISK_ORDER_UNRESOLVED:'Order för återbetalning saknas',
  PAYMENT_SERVICE_UNAVAILABLE:'Betaltjänsten svarar inte',
}
const time = (at: string) => new Date(at).toLocaleString('sv-SE',{timeZone:'Europe/Stockholm'})
const tone = {failed:'text-rose-300',pending:'text-amber-200',done:'text-emerald-300'}
const link = (test: boolean,status: Filter) => '/admin/billing?mode='+(test?'test':'live')+'&status='+status
const button = 'inline-flex min-h-11 items-center justify-center rounded-xl border border-white/15 px-3 text-sm hover:border-cyan-300'
const tab = (selected: boolean) => button+(selected?' bg-cyan-300 font-semibold text-black':' text-white/80')

export default async function AdminBillingPage({searchParams}: {
  searchParams: Promise<{mode?:string,status?:string}>
}) {
  const ctx = await requireAdminPageAccess({anyOf:['admin.access']})
  const query = await searchParams
  const test = query.mode === 'test'
  const filter = states.find(s => s===query.status) ?? 'all'
  const result = await paymentEvents(ctx,test,filter)
  if (!result.allowed) redirect('/admin')
  const feed = result.feed
  return <div className="space-y-5">
    <div className="rounded-3xl border border-white/10 bg-white/5 p-5 sm:p-7">
      <div className="text-xs font-medium uppercase tracking-widest text-cyan-300">Superadmin / Laddning</div>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">Betalningar och händelser</h1>
      <nav className="mt-5 flex flex-wrap gap-2" aria-label="Kundhantering">
        <Link className={button} href="/admin/customers">Sök kund</Link>
        <Link className={button} href="/admin/agreements">Kundavtal</Link>
        <Link className={button} href="/admin/support-tickets">Supportärenden</Link>
        <Link className={button} href="/admin/audit/agreements">Avtalshistorik</Link>
      </nav>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <nav className="flex flex-wrap gap-2" aria-label="Betalningsmiljö">
        {[false,true].map(mode => <Link key={String(mode)} prefetch={false} aria-current={mode===test?'page':undefined}
          className={tab(mode===test)} href={link(mode,'all')}>{mode?'Stripe Test':'Produktion'}</Link>)}
      </nav>
      <form method="get" action="/admin/billing">
        <input type="hidden" name="mode" value={test?'test':'live'}/><input type="hidden" name="status" value={filter}/>
        <button className={button}>Uppdatera</button>
      </form>
    </div>
    {test && <p className="rounded-xl border border-amber-300/25 bg-amber-300/10 p-4 text-sm text-amber-200">
      Testläge · Här visas bara testbetalningar. Inga riktiga pengar flyttas.
    </p>}
    {!feed ? <p role="alert" className="rounded-xl border border-amber-400/40 p-5">Händelserna kunde inte hämtas. Uppdatera sidan för att försöka igen.</p> : <>
      <div className={'grid grid-cols-2 gap-3 '+(test?'sm:grid-cols-3':'lg:grid-cols-4')}>
        {(['failed','pending','done'] as const).map(s =>
          <Link prefetch={false} key={s} href={link(test,s)} className="rounded-2xl border border-white/10 bg-white/5 p-4 hover:border-cyan-300">
            <div className="text-sm text-white/75">{labels[s]}</div>
            <div className={'mt-1 text-3xl font-semibold tabular-nums '+(feed[s]?tone[s]:'')}>{feed[s]}</div>
          </Link>)}
        {!test && <div className="rounded-2xl border border-white/10 bg-white/5 p-4"><div className="text-sm text-white/75">Kopplade konton</div><div className="mt-1 text-3xl font-semibold">{feed.linked}</div></div>}
      </div>
      <section className="rounded-3xl border border-white/10 bg-white/[0.03] p-5 sm:p-6">
        <h2 className="text-lg font-semibold">Senaste webhookar</h2>
        <p className="mt-1 text-sm text-white/65">Uppdaterad {time(feed.asOf)} · Svensk tid · Högst 50 händelser per filter</p>
        <p className="mt-1 text-sm text-white/65">Status visar om Gridex har behandlat händelsen. En behandlad händelse kan gälla en nekad betalning.</p>
        <nav className="my-4 flex flex-wrap gap-2" aria-label="Händelsestatus">
          {states.map(s => <Link key={s} aria-current={filter===s?'page':undefined} prefetch={false} href={link(test,s)} className={tab(s===filter)}>{labels[s]}</Link>)}
        </nav>
        {!feed.events.length && <p role="status" className="py-5 text-white/75">Inga händelser för valt filter i {test?'testläget':'produktion'}.</p>}
        <ol className="divide-y divide-white/10">
          {feed.events.map((e,i) => <li key={i} className="flex flex-wrap items-center justify-between gap-2 py-4">
            <div className="min-w-0 break-words">
              <div className="font-medium">{types[e.kind] ?? e.kind}</div>
              <time className="text-sm text-white/65" dateTime={e.at}>{time(e.at)}</time>
              {e.reason && <p className="mt-1 text-sm text-white/80">{reasons[e.reason] ?? e.reason}</p>}
            </div>
            <div className="text-sm sm:text-right">
              <span className={tone[e.state]}>{labels[e.state]}</span>
              {e.attempts>0 && <span className="block text-white/60">{e.attempts} {e.attempts===1 ? 'tidigare misslyckat försök' : 'tidigare misslyckade försök'}</span>}
            </div>
          </li>)}
        </ol>
      </section>
    </>}
  </div>
}

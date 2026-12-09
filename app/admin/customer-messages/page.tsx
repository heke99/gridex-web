import Link from 'next/link'
import { redirect } from 'next/navigation'
import { canManageCustomerMessages, customerMessageAudiences, customerMessagePermissions, customerMessagePublishPermission, maximumCustomerMessageGroup, type CustomerMessageAudience } from '@/lib/admin/customerMessageAccess'
import { requireAdminAccess } from '@/lib/admin/guards'
import { customerMessagesEnabled } from '@/lib/customerPortal/customerMessages'
import { customerPushChannel, customerPushEnabled } from '@/lib/mobile/pushDelivery'
import { formatCustomerDate } from '@/lib/customerPortal/display'
import { supabaseService } from '@/lib/supabase/service'
import { customerAppTargetLabels, notificationAppTarget } from '@/packages/mobile-foundation/src/customerAppLink'
import { pushLockScreenBody, pushLockScreenTitle } from '@/packages/mobile-foundation/src/customerPush'
import { publishCustomerMessage, retryCustomerMessagePush, reviewCustomerNotification, withdrawCustomerMessage } from './actions'
import CustomerMessageDraftForm from './CustomerMessageDraftForm'

export const dynamic = 'force-dynamic'

type Message = {
  id: string; revision: number; title: string; body: string; audience: CustomerMessageAudience; recipient_number: string | null
  target_type: string | null; target_reference: string | null; recipient_count: number; send_at: string; expires_at: string | null
  published_at: string | null; withdrawn_at: string | null; created_at: string
  push_requested?: boolean
}
const path = '/admin/customer-messages'
const columns = 'id,revision,title,body,audience,recipient_number,target_type,target_reference,recipient_count,send_at,expires_at,published_at,withdrawn_at,created_at'
const card = 'space-y-4 rounded-3xl border border-white/10 bg-white/5 p-5'
const input = 'mt-1 block w-full rounded-xl border border-white/20 bg-black/50 px-3 py-2'
const button = 'rounded-xl bg-cyan-300 px-4 py-2 font-semibold text-black disabled:opacity-50'
const errors: Record<string, string> = {
  invalid: 'Kontrollera text, mottagarurval, kundmål och tider.',
  recipient: 'Mottagarurvalet kunde inte identifieras entydigt bland verifierade kundkonton. Kontrollera alla kundnummer.',
  unavailable: 'Publiceringen är för tillfället avstängd.',
  storage: 'Kundmeddelandet kunde inte hämtas eller sparas. Försök igen.',
  conflict: 'Utkastet eller mottagarunderlaget har ändrats. Skapa ett nytt utkast.',
}

function status(message: Message) {
  if (message.withdrawn_at) return 'Återkallat'
  if (message.expires_at && Date.parse(message.expires_at) <= Date.now()) return 'Utgånget'
  if (!message.published_at) return 'Utkast'
  return Date.parse(message.send_at) > Date.now() ? 'Schemalagt' : 'Publicerat för leverans'
}

async function DeliveryStatus({ message }: { message: Message }) {
  const { data, error } = await supabaseService.rpc('gridex_customer_message_delivery_status', { p_id: message.id })
    .single<{ waiting: number; delivered: number; skipped: number; read: number }>()
  if (error || !data) return <p role="status">Leveransstatus kunde inte hämtas.</p>
  return <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
    <div><dt>{message.withdrawn_at ? 'Avbrutna' : 'Väntar'}</dt><dd>{data.waiting}</dd></div>
    <div><dt>Levererade</dt><dd>{data.delivered}</dd></div>
    <div><dt>Överhoppade</dt><dd>{data.skipped}</dd></div>
    <div><dt>Lästa</dt><dd>{data.read}</dd></div>
  </dl>
}

async function PushStatus({ id, canRetry }: { id: string; canRetry: boolean }) {
  const { data, error } = await supabaseService.rpc('gridex_push_message_status', { p_message: id })
    .single<{ waiting: number; ticketed: number; handed_off_ios: number; handed_off_android: number; failed: number; skipped: number; unknown: number;
      oldest_waiting_at: string | null; next_attempt_at: string | null }>()
  if (error || !data) return <p role="status">Aviseringsstatus kunde inte hämtas.</p>
  const channel = customerPushChannel()
  const retry = channel && data.failed > 0 ? await supabaseService.rpc('gridex_push_capacity_retry_status', { p_message: id, p_channel: channel })
    .single<{ ready: number; waiting_until: string | null }>() : null
  const retryCount = Math.min(retry?.data?.ready ?? 0, 20)
  return <section className="space-y-2">
    <h3 className="font-medium">Pushaviseringar</h3>
    <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
      <div><dt>I kö</dt><dd>{data.waiting}</dd></div>
      <div><dt>Leverantörskvitto väntar</dt><dd>{data.ticketed}</dd></div>
      <div><dt>Accepterade av Apple</dt><dd>{data.handed_off_ios}</dd></div>
      <div><dt>Accepterade av Google</dt><dd>{data.handed_off_android}</dd></div>
      <div><dt>Misslyckade</dt><dd>{data.failed}</dd></div>
      <div><dt>Överhoppade</dt><dd>{data.skipped}</dd></div>
      <div><dt>Okänt utfall</dt><dd>{data.unknown}</dd></div>
      {data.oldest_waiting_at && <div><dt>Äldsta väntande från</dt><dd>{formatCustomerDate(data.oldest_waiting_at, true)}</dd></div>}
      {data.next_attempt_at && <div><dt>Nästa försök tidigast</dt><dd>{formatCustomerDate(data.next_attempt_at, true)}</dd></div>}
    </dl>
    {retry?.data?.waiting_until && <p className="text-sm">Nästa manuella omförsök är möjligt {formatCustomerDate(retry.data.waiting_until, true)}.</p>}
    {canRetry && retryCount > 0 && <form action={retryCustomerMessagePush}>
      <input type="hidden" name="id" value={id} />
      <button type="submit" className="rounded-xl border border-white/20 px-4 py-2">
        Köa om {retryCount} {retryCount === 1 ? 'pushavisering' : 'pushaviseringar'}
      </button>
    </form>}
  </section>
}

const reviewResults: Record<string, string> = {
  confirmed: 'Den lokala inkorgsposten har kopplats till det verifierade kundkontot.',
  still_ambiguous: 'Kundkopplingen är fortfarande oklar. Inkorgsposten förblir spärrad.',
  unverified_source: 'Händelsens kundreferens kunde inte verifieras. Inkorgsposten förblir spärrad.',
  stale: 'Posten har ändrats eller referensen stämmer inte. Kontrollera källhändelsen och försök igen.',
  unavailable: 'Omprövningen kunde inte bekräftas. Kontrollera listan före ett nytt försök.',
}

async function NotificationReview({ outcome, reference }: { outcome?: string; reference?: string }) {
  const selected = typeof reference === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(reference) ? reference : null
  let query = supabaseService.from('customer_notifications')
    .select('id,created_at,identity_resolution_attempt_count')
    .is('user_id', null).eq('identity_resolution_status', 'ambiguous')
  if (selected) query = query.eq('id', selected)
  const { data, error } = await query.order('created_at', { ascending: false }).order('id', { ascending: false }).limit(20)
    .returns<{ id: string; created_at: string; identity_resolution_attempt_count: number }[]>()
  return <section id="notification-review" className={card}>
    <h2 className="text-lg font-semibold">Inkorgsposter med oklar kundkoppling</h2>
    {outcome && Object.hasOwn(reviewResults, outcome) && <p role="status">{reviewResults[outcome]}</p>}
    <form action={`${path}#notification-review`} className="flex flex-wrap items-end gap-3">
      <label className="block">Inkorgspostens ID<input className={input} name="notification" maxLength={36} defaultValue={selected ?? ''} required /></label>
      <button type="submit" className={button}>Sök efter post</button>
      {selected && <Link href={`${path}#notification-review`} className="text-cyan-200 underline">Senaste posterna</Link>}
    </form>
    {reference && !selected && <p role="status">Ange ett giltigt ID för inkorgsposten.</p>}
    {error ? <p role="status">Listan kunde inte hämtas.</p> : data?.length ? <>
      <p className="text-sm text-white/75">Kontrollera källhändelsen och rätta kundkopplingen före omprövning. {!selected && 'De senaste 20 posterna visas.'}</p>
      <ul className="space-y-3">{data.map(notice => <li key={notice.id} className="rounded-xl border border-white/10 p-3">
        <p className="break-words text-sm">{notice.id} · {formatCustomerDate(notice.created_at, true)}</p>
        <form action={reviewCustomerNotification} className="mt-2 flex flex-wrap items-end gap-3">
          <input type="hidden" name="notification" value={notice.id} />
          <input type="hidden" name="attempt" value={notice.identity_resolution_attempt_count} />
          <label className="block">Verifierad extern kundreferens<input className={input} name="external_reference" maxLength={240} required /></label>
          <button type="submit" className={button}>Ompröva kundkoppling</button>
        </form>
      </li>)}</ul>
    </> : <p>{selected ? 'Ingen inkorgspost med det ID:t väntar på omprövning.' : 'Inga inkorgsposter väntar på omprövning.'}</p>}
  </section>
}

export default async function CustomerMessagesAdmin({ searchParams }: { searchParams: Promise<{ draft?: string; error?: string; status?: string; review?: string; notification?: string }> }) {
  const actor = await requireAdminAccess()
  if (!customerMessagePermissions.some(permission => canManageCustomerMessages(actor, permission))) redirect('/admin')
  const params = await searchParams
  const id = typeof params.draft === 'string' && /^[a-f0-9-]{36}$/i.test(params.draft) ? params.draft : null
  const pushEnabled = customerPushEnabled()
  const fields = pushEnabled ? `${columns},push_requested` : columns
  const [list, selection] = await Promise.all([
    supabaseService.from('web_customer_messages').select(columns).order('created_at', { ascending: false }).limit(20).returns<Message[]>(),
    id ? supabaseService.from('web_customer_messages').select(fields).eq('id', id).maybeSingle<Message>() : null,
  ])
  const draft = selection?.data ?? null
  const group = draft?.audience === 'group' ? await supabaseService.from('web_customer_message_recipients')
    .select('customer_number').eq('message_id', draft.id).order('customer_number').limit(maximumCustomerMessageGroup)
    .returns<{ customer_number: string }[]>() : null
  const groupSnapshotReady = !group || (!group.error && group.data?.length === draft?.recipient_count)
  const canPublish = draft && canManageCustomerMessages(actor, customerMessagePublishPermission(draft.audience))
  const canWithdraw = canManageCustomerMessages(actor, 'customer_messages.withdraw')
  const enabled = customerMessagesEnabled()
  const target = draft ? notificationAppTarget(draft.target_type, draft.target_reference) : null
  return <div className="space-y-5">
    <div className="space-y-2">
      <Link href="/admin/mobile-config" className="text-cyan-200 underline">App och meddelanden</Link>
      <h1 className="text-2xl font-semibold">Kundutskick</h1>
    </div>
    {!enabled && <p role="status">Publiceringen är avstängd i miljön. Utkast kan förberedas.</p>}
    {typeof params.error === 'string' && Object.hasOwn(errors, params.error) && <p role="alert" className="text-amber-100">{errors[params.error]}</p>}
    {params.status === 'scheduled' && <p role="status">Utskicket ligger i leveranskön.</p>}
    {params.status === 'withdrawn' && <p role="status">Utskicket är återkallat.</p>}
    {params.status === 'push_requeued' && <p role="status">Omförsöken ligger i leveranskön.</p>}
    {params.status === 'push_waiting' && <p role="status">Inga pushaviseringar är redo för manuellt omförsök.</p>}
    {id && !draft && <p role="status">Utskicket kunde inte hämtas.</p>}

    {draft && <section className={card}>
      <h2 className="text-lg font-semibold">{draft.published_at ? 'Utskick' : 'Förhandsgranska utkast'}</h2>
      <div className="whitespace-pre-wrap break-words rounded-xl border border-white/10 p-4">
        <h3 className="font-semibold">{draft.title}</h3><p className="mt-2">{draft.body}</p>
      </div>
      <dl className="grid gap-3 sm:grid-cols-2">
        <div><dt>Status</dt><dd>{status(draft)}</dd></div>
        <div><dt>Mottagare</dt><dd>{customerMessageAudiences[draft.audience]} · {draft.recipient_count}{draft.recipient_number ? ` · ${draft.recipient_number}` : ''}</dd></div>
        <div><dt>Kanaler</dt><dd>Mina sidor och kundappen{draft.push_requested ? ' · Pushavisering' : ''}</dd></div>
        <div><dt>Leverans från</dt><dd>{formatCustomerDate(draft.send_at, true)}</dd></div>
        {draft.expires_at && <div><dt>Gäller till</dt><dd>{formatCustomerDate(draft.expires_at, true)}</dd></div>}
        {target && <div><dt>Kundmål</dt><dd>{customerAppTargetLabels[target.section]} · {draft.target_reference}</dd></div>}
        <div><dt>Meddelandeversion</dt><dd>{draft.revision}</dd></div>
      </dl>
      {group && (groupSnapshotReady ? <details className="rounded-xl border border-white/10 p-4">
        <summary className="cursor-pointer">Valda kundnummer</summary>
        <ul className="mt-2 grid gap-2 text-sm sm:grid-cols-3">
          {group.data?.map(item => <li key={item.customer_number} className="break-all">{item.customer_number}</li>)}
        </ul>
      </details> : <p role="status">Mottagarunderlaget kunde inte visas. Kontrollera urvalet innan du publicerar.</p>)}
      {draft.push_requested && <div className="rounded-xl border border-white/10 p-4">
        <h3 className="font-medium">Låsskärmsavisering</h3>
        <p className="mt-2 text-sm text-white/85">{pushLockScreenTitle} · {pushLockScreenBody}</p>
      </div>}
      {draft.published_at && <DeliveryStatus message={draft} />}
      {draft.published_at && draft.push_requested && <PushStatus id={draft.id} canRetry={Boolean(canPublish && enabled && !draft.withdrawn_at)} />}
      {!draft.withdrawn_at && (canPublish || canWithdraw) && <div className="flex flex-wrap gap-3">
        {canPublish && !draft.published_at && <form action={publishCustomerMessage}>
          <input type="hidden" name="id" value={draft.id} />
          <input type="hidden" name="revision" value={draft.revision} />
          <input type="hidden" name="recipient_count" value={draft.recipient_count} />
          <button type="submit" disabled={!enabled || !groupSnapshotReady} className={button}>Publicera till {draft.recipient_count} mottagare</button>
        </form>}
        {canWithdraw && <form action={withdrawCustomerMessage}>
          <input type="hidden" name="id" value={draft.id} />
          <button type="submit" className="rounded-xl border border-white/20 px-4 py-2">Återkalla {draft.published_at ? 'utskick' : 'utkast'}</button>
        </form>}
      </div>}
    </section>}

    {canManageCustomerMessages(actor, 'customer_messages.draft') && <CustomerMessageDraftForm pushEnabled={pushEnabled} className={card} />}

    <section className={card}>
      <h2 className="text-lg font-semibold">Senaste kundutskicken</h2>
      {list.error ? <p role="status">Historiken kunde inte hämtas.</p> : list.data?.length ? <ul className="space-y-3">
        {list.data.map(message => <li key={message.id} className="rounded-xl border border-white/10 p-3">
          <Link href={`${path}?draft=${message.id}`} className="text-cyan-200 underline">{message.title}</Link>
          <p className="text-sm text-white/65">{status(message)} · {message.recipient_count} mottagare · {formatCustomerDate(message.created_at, true)}</p>
        </li>)}
      </ul> : <p>Inga kundutskick finns ännu.</p>}
    </section>
    {actor.roles.includes('super_admin') && <NotificationReview outcome={params.review} reference={params.notification} />}
  </div>
}

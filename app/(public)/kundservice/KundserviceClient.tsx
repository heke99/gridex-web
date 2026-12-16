'use client'

import Link from 'next/link'
import { useRef, useState, type FormEvent } from 'react'

type SubmitState = 'idle' | 'sending' | 'sent' | 'error'

type FaqItem = {
  id?: string
  question: string
  answer: string
}

export default function KundserviceClient({ faqItems = [], charging = false, enquiry }: {
  faqItems?: FaqItem[]
  charging?: boolean
  enquiry?: { subject: string; category: 'contract' | 'charging'; hint: string }
}) {
  const intent = useRef<{ fingerprint: string; id: string } | null>(null)
  const [state, setState] = useState<SubmitState>('idle')
  const [error, setError] = useState<string | null>(null)

  async function submitSupportTicket(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (state === 'sending') return
    setState('sending')
    setError(null)

    const form = event.currentTarget
    const formData = new FormData(form)

    const payload = {
      name: String(formData.get('name') ?? ''),
      email: String(formData.get('email') ?? ''),
      phone: String(formData.get('phone') ?? ''),
      category: String(formData.get('category') ?? 'general'),
      subject: String(formData.get('subject') ?? ''),
      message: String(formData.get('message') ?? ''),
      website: String(formData.get('website') ?? ''),
    }

    const fingerprint = JSON.stringify(payload)
    try {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(fingerprint))
      const storageKey = `gridex:public-support:${Array.from(new Uint8Array(digest), v => v.toString(16).padStart(2, '0')).join('')}`
      if (intent.current?.fingerprint !== fingerprint) {
        let previous: string | null = null
        try { previous = sessionStorage.getItem(storageKey) } catch {}
        intent.current = { fingerprint, id: previous && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(previous) ? previous : crypto.randomUUID() }
      }
      try { sessionStorage.setItem(storageKey, intent.current.id) } catch {}
      const response = await fetch('/api/support/public', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, client_operation_id: intent.current.id }),
      })

      const data = (await response.json().catch(() => ({}))) as { ok?: boolean; ticketId?: string; confirmation_status?: string; error?: string }

      if (!response.ok) {
        setError(data.error ?? 'Vi kunde inte skicka ärendet just nu. Försök igen om en stund eller mejla kundservice.')
        setState('error')
        return
      }

      if (data.ok !== true || typeof data.ticketId !== 'string' || !data.ticketId || data.confirmation_status !== 'queued') {
        throw new Error('Unconfirmed support receipt')
      }
      try { sessionStorage.removeItem(storageKey) } catch {}
      intent.current = null
      form.reset()
      setState('sent')
    } catch {
      setError('Vi kunde inte skicka ärendet just nu. Försök igen om en stund eller mejla kundservice.')
      setState('error')
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6 sm:py-12 text-white">
      <section id="kontakt" className="scroll-mt-24 rounded-3xl border border-white/10 bg-[#0B0F17] p-5 md:p-10">
        <h1 className="text-3xl [overflow-wrap:anywhere] font-bold md:text-4xl">{charging ? 'Kundservice för laddning' : 'Kontakta Gridex'}</h1>
        {enquiry ? (
          <p className="mt-3 leading-7 text-gray-200">
            <strong className="block text-cyan-200">{enquiry.subject}</strong>
            {enquiry.hint} Vi svarar via e-post.
          </p>
        ) : (
          <>
            <p className="mt-3 max-w-3xl text-gray-400">
              {charging
                ? 'Kontakta Gridex om ditt laddabonnemang, din laddfaktura, en laddinbjudan eller laddning hemma och på vägen.'
                : 'Vi hjälper dig med frågor om elavtal, teckning, startdatum, faktura, flytt, Mina sidor och saknade anläggningsuppgifter. Vanligtvis återkommer vi via e-post så snart vi kan under vardagar.'}
            </p>
            {charging ? (
              <Link href="/laddning#fragor" className="mt-3 inline-flex min-h-11 items-center text-cyan-300 underline underline-offset-4">Vanliga frågor om laddning</Link>
            ) : (
              <Link href="/kundservice/laddning" className="mt-3 inline-flex min-h-11 items-center text-cyan-300 underline underline-offset-4">Hjälp med laddning och laddabonnemang</Link>
            )}
          </>
        )}
      </section>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[1.1fr_0.9fr]">
        <section className="rounded-3xl border border-white/10 bg-gray-950 p-4 sm:p-6 md:p-8">
          {state === 'sent' ? (
            <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-6" aria-live="polite">
              <div className="font-semibold text-emerald-300">
                Tack! Ditt ärende har skickats.
              </div>
              <p className="mt-2 text-sm text-emerald-100/80">
                Vi återkommer via e-post. Om du behöver komplettera ärendet kan du svara på bekräftelsen eller mejla support@gridex.se.
              </p>
            </div>
          ) : (
            <form onSubmit={submitSupportTicket} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <Field label="Namn" name="name" maxLength={120} required autoComplete="name" />
                <Field label="E-post" name="email" type="email" maxLength={320} required autoComplete="email" />
                <Field type="tel" label="Telefon (valfritt)" name="phone" maxLength={60} autoComplete="tel" />
                <div>
                  <label htmlFor="category" className="text-sm font-medium text-white/80">Kategori</label>
                  <select
                    id="category"
                    name="category"
                    defaultValue={enquiry?.category ?? (charging ? 'charging' : 'general')}
                    className="mt-2 h-12 w-full rounded-2xl border border-white/40 bg-black/40 px-4 text-white outline-none transition focus:border-cyan-300 focus:ring-2 focus:ring-cyan-500/30"
                  >
                    <option value="general">Allmän fråga</option>
                    <option value="charging">Laddning och laddabonnemang</option>
                    <option value="contract">Elavtal och teckning</option>
                    <option value="invoice">Faktura</option>
                    <option value="move">Flytt</option>
                    <option value="price">Pris och avgifter</option>
                  </select>
                </div>
              </div>

              <Field label="Ämne" name="subject" defaultValue={enquiry?.subject} maxLength={180} required />

              <div>
                <label htmlFor="message" className="text-sm font-medium text-white/80">
                  Beskriv ditt ärende *
                </label>
                <textarea
                  id="message"
                  name="message"
                  required
                  rows={6}
                  maxLength={4000}
                  className="mt-2 w-full rounded-2xl border border-white/40 bg-black/40 px-4 py-3 text-white outline-none transition placeholder:text-white/60 focus:border-cyan-300 focus:ring-2 focus:ring-cyan-500/30"
                  placeholder={enquiry?.hint ?? (charging
                    ? 'Beskriv vad du behöver hjälp med. Ange gärna ordernummer eller laddfakturanummer om du har det.'
                    : 'Beskriv vad du behöver hjälp med. Ange gärna kundnummer, anläggnings-ID eller fakturanummer om du har det.')}
                />
                <p className="mt-2 text-xs leading-5 text-white/70">
                  Högst 4 000 tecken. Vi använder uppgifterna för att hantera ditt ärende och återkoppla till dig. Skicka inte känsliga uppgifter som inte behövs för ärendet.
                </p>
              </div>

              <input
                name="website"
                tabIndex={-1}
                autoComplete="off"
                className="hidden"
                aria-hidden="true"
              />

              <div aria-live="polite">
                {state === 'error' && error ? (
                  <div className="rounded-2xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-100">
                    {error}
                  </div>
                ) : null}
              </div>

              <button
                type="submit"
                disabled={state === 'sending'}
                className="min-h-12 w-full rounded-xl bg-[var(--gx-accent)] px-4 font-bold text-[var(--gx-accent-ink)] transition hover:bg-[var(--gx-accent-hover)] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {state === 'sending' ? 'Skickar...' : 'Skicka ärende'}
              </button>
            </form>
          )}
        </section>

        <aside className="space-y-4">
          <div className="rounded-3xl border border-white/10 bg-white/5 p-6">
            <div className="text-sm font-semibold text-white">E-post</div>
            <a href="mailto:support@gridex.se" className="mt-2 block text-cyan-300 underline underline-offset-4">
              support@gridex.se
            </a>
          </div>

          <div className="rounded-3xl border border-white/10 bg-white/5 p-6">
            <div className="text-sm font-semibold text-white">Detta händer efter inskickat ärende</div>
            <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm text-gray-400">
              <li>Du får en bekräftelse om ärendet tas emot.</li>
              <li>Gridex går igenom uppgifterna och kontaktar dig via e-post.</li>
              <li>Om något saknas ber vi dig komplettera innan ärendet kan avslutas.</li>
            </ol>
          </div>

          {!enquiry && (
            <div className="rounded-3xl border border-white/10 bg-white/5 p-6">
              <div className="text-sm font-semibold text-white">Bra att ha redo</div>
              <ul className="mt-3 space-y-2 text-sm text-gray-400">
                <li>• Kundnummer om du har det</li>
                {charging ? (
                  <>
                    <li>• Ordernummer eller fakturanummer om frågan gäller ditt abonnemang</li>
                    <li>• Laddboxens modell om frågan gäller hemmaladdning</li>
                  </>
                ) : (
                  <>
                    <li>• Anläggnings-ID om frågan gäller leveransstart eller byte</li>
                    <li>• Fakturanummer om frågan gäller faktura</li>
                    <li>• Flyttdatum om frågan gäller inflytt eller utflytt</li>
                  </>
                )}
              </ul>
            </div>
          )}

          {!charging && (
            <div className="rounded-3xl border border-amber-500/20 bg-amber-500/10 p-6 text-sm text-amber-100">
              Akuta elnätsfel eller strömavbrott ska anmälas till din nätägare. Gridex hanterar elavtal, pris, faktura och kundärenden.
            </div>
          )}
        </aside>
      </div>

      {faqItems.length > 0 && (
        <section className="rounded-3xl border border-white/10 bg-gray-950 p-4 sm:p-6 md:p-8">
          <h2 className="text-2xl font-bold text-white">Vanliga frågor</h2>
          <div className="mt-6 space-y-4">
            {faqItems.map((item) => (
              <details key={item.id ?? item.question} className="rounded-2xl border border-white/10 bg-white/5 p-4">
                <summary className="cursor-pointer text-sm font-semibold text-white focus:outline-none focus:ring-2 focus:ring-cyan-500/40">
                  {item.question}
                </summary>
                <p className="mt-3 text-sm leading-6 text-gray-300">{item.answer}</p>
              </details>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}

function Field({
  label,
  name,
  type = 'text',
  required = false,
  autoComplete,
  maxLength,
  defaultValue,
}: {
  label: string
  name: string
  type?: string
  required?: boolean
  autoComplete?: string
  defaultValue?: string
  maxLength?: number
}) {
  return (
    <div>
      <label htmlFor={name} className="text-sm font-medium text-white/80">
        {label} {required ? <span className="text-cyan-300">*</span> : null}
      </label>
      <input
        id={name}
        name={name}
        type={type}
        defaultValue={defaultValue}
        required={required}
        autoComplete={autoComplete}
        maxLength={maxLength}
        className="mt-2 h-12 w-full rounded-2xl border border-white/40 bg-black/40 px-4 text-white outline-none transition placeholder:text-white/60 focus:border-cyan-300 focus:ring-2 focus:ring-cyan-500/30"
      />
    </div>
  )
}

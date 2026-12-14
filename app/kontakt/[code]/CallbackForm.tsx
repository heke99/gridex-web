'use client'

import Link from 'next/link'
import { useRef, useState, type FormEvent } from 'react'

const field = 'mt-2 block h-12 w-full rounded-xl border border-[var(--gx-border-strong)] bg-[var(--gx-canvas)] px-4 text-base font-normal text-white placeholder:text-[var(--gx-text-subtle)]'
const card = 'min-w-0 rounded-3xl border border-[var(--gx-border-strong)] bg-[var(--gx-surface)] p-5 sm:p-8'

export default function CallbackForm({ code }: { code: string }) {
  const [channel, setChannel] = useState<'phone' | 'email'>('phone')
  const [pending, setPending] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState('')
  const operation = useRef<string | null>(null)
  const phone = channel === 'phone'

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending || sent) return
    const values = new FormData(event.currentTarget)
    setPending(true)
    setError('')
    try {
      operation.current ??= crypto.randomUUID()
      const response = await fetch('/api/support/callback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(15000),
        body: JSON.stringify({
          code, operation: operation.current, channel, requested: true,
          name: values.get('name'), contact: values.get('contact'), website: values.get('website'),
        }),
      })
      const data = await response.json()
      if (response.ok && data?.ok === true) setSent(true)
      else setError(data?.error?.message || 'Vi kunde inte ta emot din förfrågan. Försök igen.')
    } catch {
      setError('Vi kunde inte bekräfta din förfrågan. Försök igen eller kontakta kundservice.')
    } finally {
      setPending(false)
    }
  }

  if (sent) return (
    <div className={card} role="status">
      <svg className="mb-5 text-[var(--gx-accent)]" width="48" height="48" viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <circle cx="24" cy="24" r="22" /><path d="m14 24 7 7 14-15" />
      </svg>
      <h2 className="text-2xl font-semibold">Tack för din förfrågan!</h2>
      <p className="mt-3 text-[var(--gx-text-muted)]">{phone ? 'Vi ringer dig på numret du angav.' : 'Vi hör av oss på den e-postadress du angav.'}</p>
    </div>
  )

  return (
    <form method="post" action="/api/support/callback" onSubmit={submit} className={card}>
      <fieldset disabled={pending} className="min-w-0 space-y-5">
        <legend className="mb-4 text-lg font-semibold">Hur vill du bli kontaktad?</legend>
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-[var(--gx-canvas)] p-1">
          {(['phone', 'email'] as const).map(method => (
            <label key={method} className="relative">
              <input type="radio" name="channel" className="peer sr-only" value={method} checked={channel === method}
                onChange={() => { setChannel(method); setError('') }} />
              <span className="flex h-11 cursor-pointer items-center justify-center gap-2 rounded-lg text-sm font-medium text-[var(--gx-text-muted)] peer-checked:bg-[var(--gx-surface-soft)] peer-checked:text-[var(--gx-accent)] peer-focus-visible:outline-2">
                <svg width="18" height="18" viewBox="0 0 24 24" stroke="currentColor" fill="none" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
                  {method === 'phone' ? <path d="M5 3h4l2 5-3 2c1 3 3 5 6 6l2-3 5 2v4a2 2 0 0 1-2 2C10 20 4 14 3 5a2 2 0 0 1 2-2Z" /> :
                    <><rect x="2" y="5" width="20" height="14" rx="3" /><path d="m3 7 9 6 9-6" /></>}
                </svg>
                {method === 'phone' ? 'Telefon' : 'E-post'}
              </span>
            </label>
          ))}
        </div>
        <label className="block text-sm font-medium">Namn
          <input className={field} name="name" autoComplete="name" placeholder="Ditt namn" maxLength={120} required />
        </label>
        <label className="block text-sm font-medium">{phone ? 'Telefonnummer' : 'E-postadress'}
          <input key={channel} className={field} name="contact" autoComplete={phone ? 'tel' : 'email'}
            type={phone ? 'tel' : 'email'} placeholder={phone ? '070 123 45 67' : 'namn@exempel.se'}
            maxLength={phone ? 40 : 320} required />
        </label>
        <input hidden name="website" tabIndex={-1} autoComplete="off" />
        <p className="text-[13px] leading-5 text-[var(--gx-text-muted)]">
          Gridex sparar dina uppgifter och vilket företag som tipsade dig för att följa upp din förfrågan.{' '}
          <Link className="underline underline-offset-2" href="/integritetspolicy" target="_blank" rel="noreferrer">Integritetspolicy</Link>
        </p>
        {error && <p role="alert" className="text-sm text-red-300">{error} <Link href="/kundservice" className="underline">Kundservice</Link></p>}
        <button type="submit" className="flex min-h-12 w-full cursor-pointer items-center justify-center gap-3 rounded-xl bg-[var(--gx-accent)] px-4 font-semibold text-[var(--gx-accent-ink)] hover:bg-[var(--gx-accent-hover)] disabled:opacity-60">
          {pending ? 'Skickar…' : phone ? 'Ring mig' : 'Mejla mig'}
          {!pending && <span aria-hidden="true">→</span>}
        </button>
      </fieldset>
    </form>
  )
}

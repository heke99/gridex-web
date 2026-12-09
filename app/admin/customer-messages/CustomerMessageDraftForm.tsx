'use client'

import { useState } from 'react'
import { customerMessageAudiences, isCustomerMessageAudience, maximumCustomerMessageGroup, type CustomerMessageAudience } from '@/lib/admin/customerMessageAccess'
import { createCustomerMessageDraft } from './actions'

const input = 'mt-1 block w-full rounded-xl border border-white/20 bg-black/50 px-3 py-2'
const templates = [
  { title: 'Ny faktura', body: 'Du har en ny faktura på Mina sidor.', target: 'invoice' },
  { title: 'Nytt svar från kundservice', body: 'Du har fått ett svar från kundservice. Öppna ditt ärende på Mina sidor.', target: 'support_case' },
  { title: 'Avtalsstatus uppdaterad', body: 'Status för ditt elavtal har uppdaterats. Du kan följa avtalet på Mina sidor.', target: 'contract' },
  { title: 'Driftinformation', body: 'Vi har en driftstörning. Vi uppdaterar informationen när vi vet mer.', target: '' },
] as const

export default function CustomerMessageDraftForm({ pushEnabled, className }: { pushEnabled: boolean; className: string }) {
  const [audience, setAudience] = useState<CustomerMessageAudience>('test')
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [target, setTarget] = useState('')
  const [reference, setReference] = useState('')
  const single = audience === 'test' || audience === 'single'

  return <form action={createCustomerMessageDraft} className={className}>
    <h2 className="text-lg font-semibold">Skapa utkast</h2>
    <label className="block">Mall<select className={input} defaultValue="" onChange={event => {
      const preset = templates.find(template => template.title === event.target.value)
      if (!preset) return
      setTitle(preset.title)
      setBody(preset.body)
      setTarget(preset.target)
      setReference('')
    }}>
      <option value="">Egen text</option>
      {templates.map(template => <option key={template.title} value={template.title}>{template.title}</option>)}
    </select></label>
    <label className="block">Rubrik<input className={input} name="title" value={title} onChange={event => setTitle(event.target.value)} maxLength={120} required /></label>
    <label className="block">Meddelande<textarea className={input} name="body" value={body} onChange={event => setBody(event.target.value)} maxLength={4000} required rows={5} /></label>
    <div className="grid gap-3 sm:grid-cols-2">
      <label>Mottagarurval<select className={input} name="audience" value={audience} onChange={event => {
        const choice = event.target.value
        if (isCustomerMessageAudience(choice)) setAudience(choice)
      }}>
        {Object.entries(customerMessageAudiences).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      {single && <label>Kundnummer<input className={input} name="recipient" maxLength={160} required /></label>}
      {audience === 'group' && <label>Kundnummer för gruppen
        <textarea className={input} name="recipient_numbers" required rows={4} maxLength={maximumCustomerMessageGroup * 162}
          aria-describedby="customer-message-group-help" />
        <span className="mt-1 block text-sm text-white/75" id="customer-message-group-help">Ange 2–{maximumCustomerMessageGroup} kundnummer, ett per rad.</span>
      </label>}
      {single && <>
        <label>Kundmål<select className={input} name="target_type" value={target} onChange={event => { setTarget(event.target.value); setReference('') }}>
          <option value="">Ingen länk</option><option value="invoice">Faktura</option><option value="contract">Avtal</option><option value="support_case">Supportärende</option>
        </select></label>
        {target && <label>Målreferens<input className={input} name="target_reference" value={reference} onChange={event => setReference(event.target.value)} maxLength={240} required /></label>}
      </>}
      <label>Leverans från<input className={input} name="send_at" placeholder="2026-12-10T09:00:00+01:00" /></label>
      <label>Gäller till<input className={input} name="expires_at" placeholder="2026-12-20T09:00:00+01:00" /></label>
    </div>
    <p className="text-sm text-white/65">Ange tider med tidszon. En tom starttid betyder nästa körning efter publicering.</p>
    {pushEnabled && <label className="flex items-center gap-2"><input type="checkbox" name="push" /> Lägg till en pushavisering</label>}
    <button type="submit" className="rounded-xl bg-cyan-300 px-4 py-2 font-semibold text-black">Förhandsgranska mottagare och meddelande</button>
  </form>
}

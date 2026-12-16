'use client'

import { useState } from 'react'

const choices = [
  { label: 'Avtal A', markup: 4, monthly: 50 },
  { label: 'Avtal B', markup: 2, monthly: 150 },
]

const kr = new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 2 })

export default function FeeComparison({ business }: { business: boolean }) {
  const [usage, setUsage] = useState(business ? '100000' : '20000')
  const digits = usage.replace(/[ \u00a0\u202f]/g, '')
  const valid = /^\d{1,9}$/.test(digits)
  const fees = choices.map(({ monthly, markup }) => monthly * 1200 + Number(digits) * markup)
  const difference = fees[0] - fees[1]

  return (
    <section aria-labelledby="fees" className="rounded-3xl border border-cyan-300/30 bg-cyan-400/5 p-5 sm:p-8">
      <h2 id="fees" className="text-2xl font-bold">Jämför påslag och månadsavgift</h2>
      <p className="mt-2 max-w-2xl leading-7 text-gray-300">
        Testa din förbrukning med två fiktiva avtal. Vi räknar bara på avgifterna nedan, {business ? 'exklusive' : 'inklusive'} moms. Energipris, elnät och skatt tillkommer.
      </p>
      <div className="mt-5 grid items-center gap-4 md:grid-cols-3">
        <label className="min-w-0 font-medium">
          Årsförbrukning (kWh)
          <input value={usage} onChange={(event) => setUsage(event.target.value)} inputMode="numeric"
            aria-invalid={!valid} aria-describedby="fee-result"
            className="mt-2 min-h-12 w-full rounded-xl border border-cyan-300/60 bg-gray-950 px-4 text-lg" />
        </label>
        {choices.map(({ label, markup, monthly }, i) => (
          <div className="rounded-2xl bg-gray-950 p-4" key={label}>
            <h3 className="font-semibold">{label}</h3>
            <p className="text-sm text-gray-300">{markup} öre/kWh + {monthly} kr/mån</p>
            <p className="mt-1 text-xl font-bold tabular-nums [overflow-wrap:anywhere] text-cyan-200">{valid ? kr.format(fees[i] / 100) : '–'} kr/år</p>
          </div>
        ))}
      </div>
      <p id="fee-result" role="status" className="mt-4 font-medium">
        {!valid ? 'Ange hela kWh med högst nio siffror.'
          : difference === 0 ? 'Båda avtalen har samma årsavgifter.'
          : `Med avtal ${difference > 0 ? 'B' : 'A'} blir avgifterna ${kr.format(Math.abs(difference) / 100)} kr lägre per år.`}
      </p>
    </section>
  )
}

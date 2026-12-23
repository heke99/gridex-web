'use client'

import { useState } from 'react'
import { initialScenario, simulateCharging, timeLabel, type Scenario } from '@/lib/admin/chargingSimulation'

const input = 'mt-1 min-h-11 w-full min-w-0 rounded-xl border border-white/20 bg-neutral-950 px-3 text-base'
const fmt = new Intl.NumberFormat('sv-SE', {maximumFractionDigits:2})
const sek = new Intl.NumberFormat('sv-SE', {style:'currency',currency:'SEK'})
const textFields = [
  ['capacity','Batteri (kWh)'],['soc','Startnivå (%)'],['target','Målnivå (%)'],['efficiency','Verkningsgrad (%)'],
] as const

export default function ChargingSimulation() {
  const [values,set] = useState(initialScenario)
  const result = simulateCharging(values)
  function change(key: keyof Scenario, value: string) {
    set(previous => ({...previous,[key]:value}))
  }
  return (
    <section className="space-y-5 rounded-3xl border border-white/10 bg-white/5 p-5 sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-semibold">Simulera en laddning</h2>
        <button type="button" className="min-h-11 text-sm text-cyan-300 underline" onClick={() => set(initialScenario)}>
          Återställ exempel
        </button>
      </div>
      <p className="text-sm leading-6 text-white/75">
        En simulerad bil ansluts kl. 19.00. Ändra värdena för att jämföra direktstart med laddning under de billigaste kvartarna.
        Priserna är exempel inklusive moms. Inga kommandon skickas och inga avgifter debiteras.
      </p>
      <div className="grid gap-4 text-sm min-[380px]:grid-cols-2 xl:grid-cols-4">
        {textFields.map(([key,label]) => <label key={key} className="min-w-0">{label}
          <input className={input} inputMode="decimal" value={values[key]} maxLength={7}
            onChange={event => change(key,event.target.value)} />
        </label>)}
        <label className="min-w-0">Laddeffekt (kW)
          <select className={input} value={values.kw} onChange={event => change('kw',event.target.value)}>
            {[3.7,7.4,11,22].map(kw => <option key={kw} value={kw}>{fmt.format(kw)}</option>)}
          </select>
        </label>
        <label className="min-w-0">Avresa
          <select className={input} value={values.hours} onChange={event => change('hours',event.target.value)}>
            {Array.from({length:12},(_,i) => <option key={i} value={i+1}>{timeLabel((20+i)*3_600_000)}</option>)}
          </select>
        </label>
        <label className="min-w-0 min-[380px]:col-span-2">Simulerat elpris
          <select className={input} value={values.profile} onChange={event => change('profile',event.target.value)}>
            <option value="night">Lägre nattpris</option>
            <option value="flat">Fast pris 120 öre/kWh</option>
            <option value="negative">Negativa nattpriser</option>
          </select>
        </label>
      </div>
      {result.error || !result.plan
        ? <p role="status" className="text-amber-200">{result.error}</p>
        : <Results {...result} />}
    </section>
  )
}

type ResultsProps = Extract<ReturnType<typeof simulateCharging>,{kw:number}>

function Results({plan,intervals,directCost,kw}: ResultsProps) {
  const optimized = plan.cost ?? 0
  const saving = Math.round(directCost * 100) - Math.round(optimized * 100)
  return (
    <>
      <div role="status" className="space-y-3">
        <p className={plan.ready ? 'text-emerald-300' : 'text-amber-200'}>
          {plan.ready ? 'Klar kl. '+timeLabel(plan.ready)+'.' : 'Tiden räcker inte. Det saknas '+fmt.format(plan.missing)+' kWh från laddboxen.'}
          {' '}Beräknad nivå vid avresa <span className="whitespace-nowrap">{fmt.format(plan.projected ?? 0)} %.</span>
        </p>
        <dl className="grid gap-3 min-[380px]:grid-cols-2 xl:grid-cols-4">
          {[
            ['Från laddboxen',fmt.format(plan.delivered)+' kWh'],
            ['Direktstart',sek.format(directCost)],
            ['Optimerat',sek.format(optimized)],
            ['Besparing',sek.format(saving / 100)],
          ].map(([label,value]) => <div key={label} className="rounded-2xl border border-white/10 bg-black/40 p-3">
            <dt className="text-sm text-white/65">{label}</dt>
            <dd className="mt-1 text-base font-semibold tabular-nums [overflow-wrap:anywhere] sm:text-lg">{value}</dd>
          </div>)}
        </dl>
      </div>
      <figure>
        <figcaption className="mb-3 text-sm text-white/75">Energi från laddboxen per timme (kWh)</figcaption>
        <div className="flex gap-1" aria-hidden="true">
          {intervals.map(interval => <div key={interval.from} className="min-w-0 flex-1 text-center">
            <div className="flex h-24 items-end rounded-md bg-white/10">
              <div className="w-full rounded-md bg-cyan-300" style={{height:Math.min(100,100*interval.kwh/kw)+'%'}} />
            </div>
            <div className="mt-1 text-[10px] text-white/75 sm:text-sm">{interval.from.slice(0,2)}</div>
          </div>)}
        </div>
      </figure>
      <details>
        <summary className="cursor-pointer py-3 text-sm text-cyan-300">Visa timvärden och kostnad</summary>
        <table className="w-full text-right text-xs tabular-nums sm:text-sm">
          <caption className="sr-only">Laddboxens energi och pris per timme</caption>
          <thead><tr>{['Från','Öre/kWh','kWh','Kr'].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
          <tbody>{intervals.map(interval => <tr key={interval.from} className="border-t border-white/10">
            <th scope="row" className="py-2 font-normal">{interval.from}</th>
            <td>{interval.price}</td>
            <td>{fmt.format(interval.kwh)}</td>
            <td>{fmt.format(interval.cost)}</td>
          </tr>)}</tbody>
        </table>
      </details>
    </>
  )
}

'use client'

import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { initialScenario, timeLabel } from '@/lib/admin/chargingSimulation'
import { monthlyOre, trialPlan, trialReceipt, type TrialCompany } from '@/lib/admin/companyTrial'
import './customer-trial.css'

const numbers = new Intl.NumberFormat('sv-SE', {maximumFractionDigits:2})
const currency = new Intl.NumberFormat('sv-SE', {style:'currency',currency:'SEK'})
const money = (ore:number) => currency.format(ore / 100)
const steps = ['Abonnemang','Bil och laddbox','Laddplan','Laddning','Kvitto']
const titles = ['Redo för nästa resa?', 'Välj laddabonnemang', 'Koppla din bil', 'Planera laddningen', 'Din laddning', 'Ditt testkvitto']
const exitTrial = () => window.location.replace('/admin/white-label#testforetag')

type Props = {company:TrialCompany, logo?:string, exitAction?:()=>void}

export default function CustomerTrial({company,logo,exitAction=exitTrial}:Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const [step, setStep] = useState(0)
  const [target, setTarget] = useState(initialScenario.target)
  const [hours, setHours] = useState(initialScenario.hours)
  const [quarters, setQuarters] = useState(0)
  const [paused, setPaused] = useState(false)
  const [declined, setDeclined] = useState(false)
  const src = logo ?? '/testforetag/'+company.id+'.png'

  useLayoutEffect(() => {
    const modal = dialog.current!
    const title = document.title
    document.title = company.name + ' · Testkund'
    const icon = document.createElement('link')
    icon.rel = 'icon'
    icon.href = src
    document.head.append(icon)
    modal.showModal()
    return () => {
      modal.close()
      icon.remove()
      document.title = title
    }
  }, [company.name, src])

  useLayoutEffect(() => {
    heading.current?.focus({preventScroll:true})
    dialog.current?.scrollTo(0,0)
  }, [step])

  function reset() {
    setStep(0)
    setTarget(initialScenario.target)
    setHours(initialScenario.hours)
    setQuarters(0)
    setPaused(false)
    setDeclined(false)
  }

  const plan = trialPlan(company, target, hours)
  if (!plan) return <dialog ref={dialog} className="wl-trial" onCancel={exitAction} aria-label="Kundprov">
    <div className="wl-body"><p role="alert">Laddplanen kunde inte beräknas.</p>
      <button onClick={reset}>Börja om</button><button onClick={exitAction}>Avsluta test</button>
    </div>
  </dialog>
  const receipt = trialReceipt(plan, quarters)
  const complete = quarters === plan.slots.length
  const cost = plan.optimizedOre
  const receiptLines = [
    [company.name, company.customer],
    ['Bil och laddbox', company.plate+' · '+company.box],
    ['Uppmätt i laddboxen', numbers.format(receipt.kwh)+' kWh'],
    ['Laddning', money(receipt.energyOre)],
    ['Abonnemang, en månad', money(monthlyOre)],
    ['Varav moms (25 %)', money(receipt.vatOre)],
    ['Totalt inkl. moms', money(receipt.totalOre)],
  ]
  const receiptText = ['Testkvitto · Ingen debitering', ...receiptLines.map(line => line.join('  '))].join('\n')
  const advance = (count:number) => {
    setQuarters(count)
    if (count === plan.slots.length) setStep(5)
  }

  return <dialog ref={dialog} className="wl-trial" aria-labelledby="wl-title"
    onCancel={event => {event.preventDefault(); exitAction()}}
    style={{'--wl-accent':company.accent,'--wl-ink':company.ink} as CSSProperties}>
    <header>
      <div className="wl-bar">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img alt="" src={src} width="44" height="44"/>
        <strong>{company.name}</strong>
        <button onClick={exitAction}>Avsluta test</button>
      </div>
      <div className="wl-intro">
        <p>Testläge · {step ? company.customer : 'Laddplanering'}</p>
        <h1 id="wl-title" tabIndex={-1} ref={heading}>{titles[step]}</h1>
        {step > 0 && <div>
          <div className="wl-track" aria-hidden="true">{steps.map((label,i)=>
            <span key={label} data-filled={i<step}/>)}</div>
          Steg {step} av {steps.length} · {steps[step-1]}
        </div>}
      </div>
    </header>
    <div className="wl-body">
      {step===0 && <>
        <h2>Logga in</h2>
        <p>Prova hela resan med ett fiktivt konto hos {company.name}. Du behöver varken lösenord eller kort.</p>
        <div className="wl-person"><span>{company.customer.split(' ').map(part=>part[0]).join('')}</span>
          <div><strong>{company.customer}</strong><p>Testkund · {company.plate}</p></div></div>
        <button className="wl-main" onClick={()=>setStep(1)}>Logga in som testkund</button>
      </>}
      {step===1 && <>
        <h2>Smart hemmaladdning</h2>
        <p>Planera efter elpriset och följ din förbrukning. Du betalar för den el som laddboxen mäter.</p>
        <div className="wl-panel">
          <div><strong>En bil</strong><strong>{money(monthlyOre)}/mån</strong></div>
          <div><span>Energi</span><span>Rörligt pris</span></div>
        </div>
        <p>Exempelpriser inklusive 25 % moms. Ingen betalning genomförs.</p>
        {declined && <p className="wl-warn" role="alert">Testbetalningen nekades. Abonnemanget är inte aktivt. Prova igen för att fortsätta.</p>}
        <button className="wl-main" onClick={()=>{setDeclined(false);setStep(2)}}>
          {declined?'Försök igen':'Aktivera testabonnemang'}
        </button>
        {!declined && <button className="wl-link" onClick={()=>setDeclined(true)}>Simulera nekad betalning</button>}
      </>}
      {step===2 && <>
        <h2>Abonnemanget är aktivt</h2>
        <p>Anslut den simulerade bilen och laddboxen för att planera nästa resa.</p>
        <div className="wl-panel">
          <div><span>Elbil</span><strong>{company.plate}</strong></div>
          <div><span>Batteri</span><strong>{initialScenario.capacity} kWh · {initialScenario.soc} %</strong></div>
          <div><span>Laddbox {company.box}</span><strong>{numbers.format(Number(company.kw))} kW</strong></div>
        </div>
        <button className="wl-main" onClick={()=>setStep(3)}>Anslut bil och laddbox</button>
      </>}
      {step===3 && <>
        <h2>{company.plate} · {initialScenario.soc} % laddad</h2>
        <p>Bilen ansluts kl. 19.00. Vi väljer de billigaste kvartarna före avresan.</p>
        <div className="wl-inputs">
          <label>Laddmål<select value={target} onChange={event=>setTarget(event.target.value)}>
            {[50,60,70,80,90,100].map(level=><option key={level} value={level}>{level} %</option>)}
          </select></label>
          <label>Avresa<select value={hours} onChange={event=>setHours(event.target.value)}>
            {Array.from({length:12},(_,i)=><option key={i} value={i+1}>{timeLabel((20+i)*3600000)}</option>)}
          </select></label>
        </div>
        <div role="status" className="wl-summary">
          {plan.plan.ready ? <strong>Klar kl. {timeLabel(plan.plan.ready)} · Spara {money(plan.directOre-cost)}</strong> :
            <p className="wl-warn">Tiden räcker inte. Bilen når {numbers.format(plan.plan.projected!)} %. Välj en senare avresa eller ett lägre mål.</p>}
          <div className="wl-chart" aria-hidden="true">{plan.intervals.map(slot=>
            <div key={slot.from}><span data-active={slot.kwh>0} style={{height:slot.price / 3+'%'}}/>
              <small>{slot.from.slice(0,2)}</small></div>)}</div>
          <p>Stapelhöjd visar elpris. Färg visar valda laddtimmar.</p>
          <div className="wl-panel">
            <div><span>Direktstart</span><span>{money(plan.directOre)}</span></div>
            <div><strong>Optimerat</strong><strong>{money(cost)}</strong></div>
          </div>
        </div>
        <details><summary>Visa priser och laddmängd</summary>
          <p>Exempelpriser inklusive moms. Mängden mäts i laddboxen med 90 % verkningsgrad till batteriet.</p>
          <table><thead><tr><th>Från</th><th>öre/kWh</th><th>kWh</th></tr></thead>
            <tbody>{plan.intervals.map(slot=><tr key={slot.from}>
              <td>{slot.from}</td><td>{slot.price}</td><td>{numbers.format(slot.kwh)}</td>
            </tr>)}</tbody></table>
        </details>
        <button className="wl-main" disabled={!plan.plan.ready} onClick={()=>setStep(4)}>Starta simulerad laddning</button>
      </>}
      {step===4 && <>
        <h2>{paused?'Laddningen är pausad':quarters?'Laddning pågår':'Laddplanen är aktiv'}</h2>
        <p>Snabbspola genom de valda laddkvartarna eller avsluta för att se ett kvitto på det som har laddats.</p>
        <div className="wl-summary" role="status">
          <progress aria-label="Laddade kilowattimmar" value={receipt.kwh} max={plan.plan.delivered}/>
          <div className="wl-panel">
            <div><span>Mätvärde</span><strong>{numbers.format(receipt.kwh)} kWh</strong></div>
            <div><span>Energikostnad</span><strong>{money(receipt.energyOre)}</strong></div>
            <div><span>Nästa laddkvart</span><strong>{timeLabel(plan.slots[quarters].from)}</strong></div>
          </div>
        </div>
        <button className="wl-main" onClick={()=>paused ? setPaused(false) : advance(quarters+1)}>
          {paused?'Fortsätt laddningen':'Simulera nästa laddkvart'}
        </button>
        {!paused && <>
          <button className="wl-secondary" onClick={()=>advance(plan.slots.length)}>Slutför laddningen</button>
          <button className="wl-link" onClick={()=>setPaused(true)}>Pausa</button>
        </>}
        {quarters>0 && <button className="wl-link" onClick={()=>setStep(5)}>Avsluta i förtid</button>}
        {!quarters && <button className="wl-link" onClick={()=>{setPaused(false);setStep(3)}}>Ändra laddplan</button>}
      </>}
      {step===5 && <>
        <h2>{complete?'Laddmålet är nått':'Laddningen avbröts'}</h2>
        <p>Simulerad fakturering för första månaden. Inga pengar har dragits.</p>
        <div className="wl-panel wl-invoice">{receiptLines.map(([key,value])=>
          <div key={key}><span>{key}</span><strong>{value}</strong></div>)}</div>
        <a className="wl-main" href={'data:text/plain;charset=utf-8,'+encodeURIComponent(receiptText)}
          download={'testkvitto-'+company.id+'.txt'}>Ladda ner testkvitto</a>
        <button className="wl-secondary" onClick={()=>{setQuarters(0);setPaused(false);setStep(3)}}>Prova en ny laddplan</button>
      </>}
      {step>0 && <button className="wl-link" onClick={reset}>Logga ut testkunden</button>}
    </div>
    <p className="wl-note">Endast simulering. Alla uppgifter återställs när du lämnar testet eller laddar om sidan.</p>
  </dialog>
}

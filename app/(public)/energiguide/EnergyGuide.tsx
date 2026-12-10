'use client'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import { assessProfile, assessmentVersion, emptyProfile, fuseOptions, numericLimits, options, validateProfile, type EnergyProfile } from '@/lib/energy-guide/assessment'

const steps = ['Ditt hem', 'Din el', 'Dina resurser', 'Dina mål']
const draftKey = 'gridex.energy-guide.v1'
const draftLifetime = 30 * 60 * 1000
const panel = 'rounded-3xl border border-white/10 bg-[var(--gx-surface)] p-5 sm:p-8'
const inputStyle = 'block min-h-11 w-full min-w-0 rounded-lg border border-white/20 bg-[var(--gx-canvas)] px-3 py-2 text-[var(--gx-text)]'
const primary = 'inline-flex min-h-11 items-center justify-center rounded-lg bg-[var(--gx-accent)] px-4 py-2 font-semibold text-[var(--gx-accent-ink)] hover:bg-[var(--gx-accent-hover)] disabled:opacity-50'
const secondary = 'inline-flex min-h-11 items-center justify-center rounded-lg border border-white/20 px-4 py-2 hover:bg-white/5'
const textLink = 'inline-flex min-h-11 items-center text-[var(--gx-accent)] underline underline-offset-4'
const muted = 'text-[var(--gx-text-muted)]'
const numberFormat = new Intl.NumberFormat('sv-SE')
const format = (number: number | null, unit: string) => number === null ? 'Inte angivet' : `${numberFormat.format(number)} ${unit}`
const campaignOrderUrl = 'https://ladda.flexexa.com/elbilsabonnemang/flexexa/orderoversikt?partner=gridex'

type Result = ReturnType<typeof assessProfile>
type SelectionKey = Exclude<keyof typeof options, 'goals'>
type NumericKey = keyof typeof numericLimits

function saveDraft(profile: EnergyProfile, step: number) {
  try {
    sessionStorage.setItem(draftKey, JSON.stringify({ version: assessmentVersion, time: Date.now(), profile, step }))
  } catch {
    // The form also works when browser storage is unavailable.
  }
}

function clearDraft() {
  try {
    sessionStorage.removeItem(draftKey)
  } catch {
    // The form also works when browser storage is unavailable.
  }
}

function GuideResult({
  result, gridexCampaign, onEdit, onReset, titleRef,
}: {
  result: Result
  gridexCampaign: boolean
  onEdit: () => void
  onReset: () => void
  titleRef: React.Ref<HTMLHeadingElement>
}) {
  const { profile } = result
  const facts = [
    ['Bostad', options.home[profile.home]],
    ['Boendeform', options.tenure[profile.tenure]],
    ['Elområde', options.area[profile.area]],
    ['Årsförbrukning', format(profile.annualKwh, 'kWh/år')],
    ['Elavtal', options.tariff[profile.tariff]],
    ['Huvudsäkring', format(profile.fuseAmps, 'A')],
    ['Uppvärmning', options.heating[profile.heating]],
    ['Elbil', options.ev[profile.ev]],
    ...(profile.ev === 'no' ? [] : [['Laddmöjlighet', options.charger[profile.charger]]]),
    ['Solceller', profile.solar === 'yes' ? format(profile.solarKwp, 'kWp') : options.solar[profile.solar]],
    ['Husbatteri', profile.battery === 'yes' ? format(profile.batteryKwh, 'kWh') : options.battery[profile.battery]],
    ['Home Assistant', options.homeAssistant[profile.homeAssistant]],
    ['Dina mål', profile.goals.map(goal => options.goals[goal]).join(' · ')],
  ]
  const download = 'data:application/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(result, null, 2))

  return (
    <div className="space-y-8">
      <section aria-labelledby="guide-result-title">
        <h2 id="guide-result-title" ref={titleRef} tabIndex={-1} className="scroll-mt-24 text-3xl font-semibold">Ditt energiupplägg</h2>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          {result.recommendations.map(recommendation => {
            const campaignOrder = gridexCampaign && recommendation.id === 'ev'
            return (
              <article key={recommendation.id} className={`${panel} flex flex-col`}>
                <h3 className="text-xl font-semibold">{recommendation.title}</h3>
                <p className={`mt-3 leading-7 ${muted}`}>{recommendation.reason}</p>
                <p className={`my-3 leading-7 ${muted}`}>{recommendation.nextStep}</p>
                <a className={`${textLink} mt-auto self-start`} href={campaignOrder ? campaignOrderUrl : recommendation.href} referrerPolicy={campaignOrder ? 'no-referrer' : undefined}>{recommendation.label}</a>
              </article>
            )
          })}
        </div>
      </section>

      {result.missing.length > 0 && (
        <section className={panel} aria-labelledby="guide-missing-title">
          <h2 id="guide-missing-title" className="text-xl font-semibold">Bra att ta fram innan nästa steg</h2>
          <ul className={`mt-3 list-disc space-y-2 pl-5 ${muted}`}>
            {result.missing.map(item => <li key={item}>{item}</li>)}
          </ul>
        </section>
      )}

      <section className={panel} aria-labelledby="guide-facts-title">
        <h2 id="guide-facts-title" className="text-xl font-semibold">Det här utgick vi från</h2>
        <p className={`mt-2 ${muted}`}>Kartläggningen utgår från de uppgifter du själv har angett.</p>
        <dl className="mt-4 grid gap-4 sm:grid-cols-2">
          {facts.map(([term, value]) => (
            <div className="border-t border-white/10 pt-3" key={term}>
              <dt className={`text-sm ${muted}`}>{term}</dt>
              <dd className="mt-1 font-medium">{value}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className={panel} aria-labelledby="guide-save-title">
        <h2 id="guide-save-title" className="text-xl font-semibold">Spara eller ändra din kartläggning</h2>
        <p className={`mt-3 leading-7 ${muted}`}>{result.availability}</p>
        <div className="mt-5 flex flex-wrap gap-3">
          <a className={primary} href={download} download="gridex-energikartlaggning.json">Spara min sammanfattning</a>
          <button className={secondary} onClick={onEdit} type="button">Ändra mina svar</button>
          <button className={textLink} onClick={onReset} type="button">Rensa och börja om</button>
        </div>
        {gridexCampaign && <a className={`${textLink} mt-3`} href="/partner/gridex">Tillbaka till erbjudandena</a>}
      </section>
    </div>
  )
}

export default function EnergyGuide({ gridexCampaign }: { gridexCampaign: boolean }) {
  const [profile, setProfile] = useState(emptyProfile)
  const [step, setStep] = useState(0)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<Result | null>(null)
  const title = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    let mounted = true
    queueMicrotask(() => {
      if (!mounted) return
      try {
        const saved = JSON.parse(sessionStorage.getItem(draftKey) ?? 'null')
        const age = Date.now() - saved?.time
        if (
          saved?.version === assessmentVersion && Number.isSafeInteger(saved.time)
          && age >= 0 && age < draftLifetime
          && Number.isInteger(saved.step) && saved.step >= 0 && saved.step < steps.length
        ) {
          setProfile(validateProfile(saved.profile, { draft: true }))
          setStep(saved.step)
        } else {
          clearDraft()
        }
      } catch {
        clearDraft()
      }
      setReady(true)
    })
    return () => { mounted = false }
  }, [])

  function focusTitle() {
    requestAnimationFrame(() => title.current?.focus())
  }

  function update<K extends keyof EnergyProfile>(key: K, value: EnergyProfile[K]) {
    const next = {
      ...profile,
      [key]: value,
      ...(key === 'solar' && value !== 'yes' ? { solarKwp: null } : {}),
      ...(key === 'battery' && value !== 'yes' ? { batteryKwh: null } : {}),
    }
    setProfile(next)
    saveDraft(next, step)
    setError('')
  }

  function move(next: number) {
    setStep(next)
    saveDraft(profile, next)
    setError('')
    focusTitle()
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (step < steps.length - 1) {
      move(step + 1)
      return
    }

    try {
      setResult(assessProfile(profile))
      focusTitle()
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'Kontrollera uppgifterna.')
    }
  }

  function reset() {
    clearDraft()
    setResult(null)
    setProfile(emptyProfile)
    setStep(0)
    setError('')
    focusTitle()
  }

  function select<K extends SelectionKey>(key: K, label: string) {
    return (
      <div className="grid gap-2">
        <label className="font-medium" htmlFor={key}>{label}</label>
        <select className={inputStyle} id={key} name={key} value={profile[key]} onChange={event => update(key, event.target.value as EnergyProfile[K])}>
          {Object.entries(options[key]).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
        </select>
      </div>
    )
  }

  function numeric(key: NumericKey, label: string, unit: string) {
    return (
      <div>
        <label className="font-medium" htmlFor={key}>{label} ({unit})</label>
        <input
          className={`${inputStyle} mt-2`}
          aria-describedby={`${key}-hint`}
          id={key}
          inputMode="decimal"
          max={numericLimits[key]}
          min="0"
          name={key}
          onChange={event => update(key, event.target.value === '' ? null : event.target.valueAsNumber)}
          step="any"
          type="number"
          value={profile[key] ?? ''}
        />
        <p className={`mt-2 text-sm ${muted}`} id={`${key}-hint`}>Lämna tomt om du saknar uppgiften.</p>
      </div>
    )
  }

  if (result) {
    return <GuideResult result={result} gridexCampaign={gridexCampaign} titleRef={title} onEdit={() => { setResult(null); move(0) }} onReset={reset} />
  }

  return (
    <div className="grid min-w-0 gap-6 md:grid-cols-[14rem_minmax(0,1fr)] lg:gap-10">
      <aside className="min-w-0 space-y-4 md:pt-3" aria-label="Kartläggningens steg">
        <ol className="grid grid-cols-2 gap-2 text-sm md:grid-cols-1">
          {steps.map((label, index) => (
            <li
              aria-current={index === step ? 'step' : undefined}
              className={`rounded-lg border px-3 py-2 ${index === step ? 'border-[var(--gx-accent)] font-medium text-[var(--gx-accent)]' : `border-white/10 ${muted}`}`}
              key={label}
            >
              {index + 1}. {label}
            </li>
          ))}
        </ol>
        <p className={`text-sm leading-6 ${muted}`}>
          Dina svar stannar i webbläsaren. Du kan återuppta kartläggningen i samma flik i 30 minuter.
        </p>
        <a className={`${textLink} text-sm`} href="/cookies#energiguide-lagring">Så sparas utkastet</a>
      </aside>

      <form className={`${panel} min-w-0`} method="post" onSubmit={submit}>
        <p className={`mb-2 text-sm ${muted}`}>Steg {step + 1} av {steps.length}</p>
        <h2 ref={title} tabIndex={-1} className="scroll-mt-24 text-2xl font-semibold">{steps[step]}</h2>
        <fieldset className="mt-6 grid min-w-0 gap-5" disabled={!ready}>
          <legend className="sr-only">{steps[step]}</legend>
          {step === 0 && <>
            {select('home', 'Hur bor du?')}
            {select('tenure', 'Din relation till bostaden')}
            {select('area', 'Vilket elområde bor du i?')}
            {select('heating', 'Hur värms bostaden?')}
          </>}

          {step === 1 && <>
            {numeric('annualKwh', 'Ungefärlig årsförbrukning', 'kWh/år')}
            {select('tariff', 'Vilken prisform har ditt elavtal?')}
            <div className="grid gap-2">
              <label className="font-medium" htmlFor="fuseAmps">Huvudsäkring</label>
              <select className={inputStyle} id="fuseAmps" name="fuseAmps" value={profile.fuseAmps ?? ''} onChange={event => update('fuseAmps', event.target.value === '' ? null : Number(event.target.value))}>
                <option value="">Vet inte</option>
                {fuseOptions.map(amps => <option key={amps} value={amps}>{amps} A</option>)}
              </select>
            </div>
            <p className={`text-sm leading-6 ${muted}`}>Årsförbrukningen finns normalt på elhandelsfakturan. Huvudsäkring och effekttariff hittar du hos nätägaren.</p>
          </>}

          {step === 2 && <>
            {select('ev', 'Har du elbil eller laddhybrid?')}
            {profile.ev !== 'no' && select('charger', 'Hur ser laddmöjligheten ut hemma?')}
            {select('solar', 'Solceller')}
            {profile.solar === 'yes' && numeric('solarKwp', 'Installerad solcellseffekt', 'kWp')}
            {select('battery', 'Husbatteri')}
            {profile.battery === 'yes' && numeric('batteryKwh', 'Husbatteriets användbara kapacitet', 'kWh')}
            {select('homeAssistant', 'Home Assistant')}
          </>}

          {step === 3 && <>
            <p>Vad vill du främst få hjälp med? Välj minst ett mål.</p>
            <div className="grid gap-2">
              {(Object.entries(options.goals) as [EnergyProfile['goals'][number], string][]).map(([goal, label]) => (
                <label key={goal} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-white/10 px-3 py-2">
                  <input
                    checked={profile.goals.includes(goal)}
                    className="size-5 shrink-0 accent-[var(--gx-accent)]"
                    onChange={event => update(
                      'goals',
                      event.target.checked ? [...profile.goals, goal] : profile.goals.filter(item => item !== goal),
                    )}
                    type="checkbox"
                  />
                  {label}
                </label>
              ))}
            </div>
          </>}
        </fieldset>

        {error && <p className="mt-4 font-medium text-red-300" role="alert">{error}</p>}
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <button className={primary} disabled={!ready} type="submit">{step === steps.length - 1 ? 'Visa mitt energiupplägg' : 'Fortsätt'}</button>
          {step > 0 && <button className={secondary} type="button" onClick={() => move(step - 1)}>Tillbaka</button>}
          <button className={textLink} type="button" onClick={reset}>Rensa mina svar</button>
        </div>
      </form>
    </div>
  )
}

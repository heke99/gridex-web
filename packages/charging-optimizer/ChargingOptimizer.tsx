'use client'
import * as React from 'react'
import type {MobileBrand} from '../mobile-foundation/src/brand'
import type {Car, PlanCall} from '../mobile-foundation/src/energyPlan'
import {VehiclePlan} from './VehiclePlan'

type Props = {
  brand: MobileBrand
  company?: {accountId: string}
  account: string
  cars: Car[]
  access: 'plan' | 'next' | 'none'
  call: PlanCall
}

/** The host supplies the authenticated account and an adapter to its planning service. */
export function ChargingOptimizer({brand, company, account, cars, access, call}: Props) {
  const {theme} = brand
  const [unavailable, setUnavailable] = React.useState<string>()
  const colors = {
    backgroundColor: theme.canvas, color: theme.text, colorScheme: 'dark', '--color-teal-300': theme.accent,
    '--color-neutral-900': theme.surface,
  } as React.CSSProperties
  return <section aria-label="Smartladdning" className="grid min-w-0 gap-4 rounded-2xl p-4 [&_table]:text-inherit" style={colors}>
    {brand.logoUrl && brand.logoUrl !== unavailable && (
      // The portable component must also work outside Next.js. Its host supplies a public logo.
      // eslint-disable-next-line @next/next/no-img-element
      <img key={brand.logoUrl} src={brand.logoUrl} alt="" width={176} height={56}
        referrerPolicy="no-referrer" className="h-14 max-w-full object-contain object-left" onError={() => setUnavailable(brand.logoUrl)} />
    )}
    <h2 className="text-xl font-semibold" style={{color:theme.accent}}>{brand.displayName}</h2>
    {account && (!company || company.accountId === account) && (access === 'plan' || access === 'next')
      ? <VehiclePlan key={JSON.stringify([brand.id,account,access])} account={account} cars={cars}
          nextOnly={access === 'next'} call={call} />
      : <p role="status">Laddplanering är inte aktiverad för det här kontot.</p>}
    <a className="underline" href={brand.supportUrl}>Kundservice</a>
    {brand.privacyUrl && <a className="underline" href={brand.privacyUrl}>Integritetspolicy</a>}
  </section>
}

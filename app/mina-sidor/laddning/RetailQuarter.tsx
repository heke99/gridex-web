import * as React from 'react'
import {retailQuarterView,type RetailSelection} from '../../../packages/mobile-foundation/src/retailPrices'

export function RetailQuarter(selection:RetailSelection){
 const view=retailQuarterView(selection)
 return <section className="grid gap-2">
   {view&&<h3>{view.title}</h3>}
   <p aria-live="polite">{view?.price??'Avtalspris saknas'}</p>
   {view?.caption&&<p>{view.caption}</p>}
 </section>
}

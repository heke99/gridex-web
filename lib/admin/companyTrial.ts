import { initialScenario, simulateCharging } from './chargingSimulation'

// These are display fixtures only. There are deliberately no account IDs,
// login credentials, contact addresses or endpoints in a customer trial.
export const trialCompanies = [
  {id:'stjarna', name:'Stjärna El', accent:'#fbcc14', ink:'#112434',
    customer:'Maja Lind', plate:'ABC123', box:'SE-01', kw:'11'},
  {id:'skogen', name:'Skogen Kraft', accent:'#314c99', ink:'#ffffff',
    customer:'Alex Berg', plate:'SKO234', box:'SK-02', kw:'7.4'},
] as const
export type TrialCompany = typeof trialCompanies[number]

export function trialCompany(id: unknown) {
  return trialCompanies.find(company => company.id === id)
}

export function trialPlan(company: TrialCompany, target: string, hours: string) {
  const result = simulateCharging({...initialScenario, kw:company.kw, target, hours})
  if (!result.plan || !result.plan.complete || result.plan.cost === null) return null
  const slots = result.plan.slots.filter(slot => slot.kwh > 0)
  return {...result, slots, directOre: Math.round(result.directCost * 100), optimizedOre:Math.round(result.plan.cost * 100)}
}

export const monthlyOre = 4900

// The trial clock advances over *active* quarters, skipping scheduled pauses.
// Round the metered amount once, at the end of the session.
export function trialReceipt(plan: NonNullable<ReturnType<typeof trialPlan>>, quarters: number) {
  const used = plan.slots.slice(0, quarters)
  const kwh = used.reduce((sum,slot) => sum + slot.kwh, 0)
  const energyOre = Math.round(used.reduce((sum,slot) => sum + (slot.cost ?? 0), 0) * 100)
  const totalOre = monthlyOre + energyOre
  return {kwh, energyOre, totalOre, vatOre: Math.round(totalOre / 5)}
}

// charge-windows.mjs is pinned byte-for-byte to the charging service. The test
// compares the source in both repositories when CHARGING_FIXTURE_CHECKOUT is set.
import { allocateWindows } from './charge-windows.mjs'

const hour = 3_600_000
const start = 19 * hour

// Synthetic hourly prices in öre/kWh incl. VAT, expanded to quarter-hour slots.
const prices = {
  night: [215, 191, 170, 123, 92, 81, 69, 37, 45, 54, 91, 135],
  flat: Array<number>(12).fill(120),
  negative: [190, 160, 142, 117, 81, 28, -5, -12, -9, 33, 75, 120],
}

export const initialScenario = {
  capacity:'60', soc:'25', target:'80', efficiency:'90', kw:'7.4', hours:'12', profile:'night',
}
export type Scenario = typeof initialScenario

export function timeLabel(milliseconds: number) {
  const minutes = Math.ceil(milliseconds / 60_000)
  return [Math.floor(minutes / 60) % 24,minutes % 60].map(n => String(n).padStart(2,'0')).join(':')
}

function value(input: string) {
  const text = input.trim().replace(',','.')
  return /^\d{1,4}(?:\.\d{1,2})?$/.test(text) ? Number(text) : NaN
}

export function simulateCharging(scenario: Scenario) {
  const capacity = value(scenario.capacity)
  const soc = value(scenario.soc)
  const target = value(scenario.target)
  const efficiency = value(scenario.efficiency) / 100
  const kw = value(scenario.kw)
  const hours = value(scenario.hours)
  if (!(capacity >= 1 && capacity <= 2_000)) return {error:'Ange batteristorleken i kWh, mellan 1 och 2 000.'}
  if (!(soc >= 0 && soc <= 100 && target > 0 && target <= 100)) return {error:'Kontrollera batterinivåerna. Målet måste vara över 0 och högst 100 %.'}
  if (target <= soc) return {error:'Bilen har redan nått målet. Välj ett högre mål för att simulera laddning.'}
  if (!(efficiency >= 0.5 && efficiency <= 1)) return {error:'Verkningsgraden måste vara mellan 50 och 100 %.'}
  if (![3.7,7.4,11,22].includes(kw) || !Number.isInteger(hours) || hours < 1 || hours > 12 ||
      !Object.hasOwn(prices,scenario.profile)) return {error:'Kontrollera tiden, laddboxens effekt och prisvalet.'}

  const hourly = prices[scenario.profile as keyof typeof prices].slice(0,hours)
  const rates = new Map<number,number>()
  hourly.forEach((price,index) => {
    for (let quarter = 0; quarter < 4; quarter++) rates.set(start + (index + quarter / 4) * hour,price)
  })
  const goal = {unit:'%',amount:target,capacity,efficiency}
  const input = {
    now:start,deadline:start + hours * hour,kw,rates,goal,soc,
    required:(target - soc) * capacity / (100 * efficiency),
  }
  const plan = allocateWindows({...input,tariff:{kind:'spot'}})
  // Use chronological allocation as the comparison, then price the very same
  // amount of metered energy with the varying prices from the scenario.
  const direct = allocateWindows({...input,tariff:{kind:'fixed',ore:0}})
  const directCost = direct.slots.reduce((sum,slot,i) => sum + slot.kwh * hourly[Math.floor(i/4)] / 100,0)
  const intervals = hourly.map((price,index) => {
    const slots = plan.slots.slice(index * 4,index * 4 + 4)
    const kwh = slots.reduce((sum,slot) => sum + slot.kwh,0)
    return {from:timeLabel(start + index * hour),price,kwh,cost:kwh * price / 100}
  })
  return {plan,intervals,directCost,kw}
}

import type { ChargingAppTarget } from './customerAppLink'

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
export const isChargingOverviewId = (value: unknown): value is string => typeof value === 'string' && uuid.test(value)
export const isChargingCursor = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,512}$/.test(value)

const activeChargingStatuses = ['pending','uncertain','charging','stopping'] as const
const chargingSessionStatuses = [...activeChargingStatuses,'completed','failed']
type ActiveChargingStatus = typeof activeChargingStatuses[number]

export function isActiveChargingSession(status: unknown): status is ActiveChargingStatus {
  return activeChargingStatuses.some(active => active === status)
}

type ActiveChargingSession = {
  id: string
  vehicleId: string
  plate: string | null
  status: ActiveChargingStatus
  createdAt: string
}

export type ChargingOverview = {
  accounts: {id:string; kind:string; name:string}[]
  accountId: string
  vehicles: {id:string; plate:string; verified:boolean}[]
  subscriptions: {id:string; vehicleId:string; contract:string; billing:string; endsAt:string}[]
  sessions: {id:string; vehicleId:string; status:string; createdAt:string; energyWh:number|null}[]
  activeSessions?: {items:ActiveChargingSession[]; hasMore:boolean}
  page: { hasMore:boolean; nextCursor:string|null }
}

function record(value: unknown): Record<string,unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid charging record')
  return value as Record<string,unknown>
}
function rows<T>(value: unknown, map: (row:Record<string,unknown>)=>T): T[] {
  if (!Array.isArray(value)) throw new Error('Invalid charging rows')
  return value.map(value => map(record(value)))
}
function string(value: unknown): string {
  if (typeof value !== 'string' || value.length < 1 || value.length > 200) throw new Error('Invalid charging field')
  return value
}
function member(value: unknown, allowed: readonly string[]): string {
  if (typeof value !== 'string' || !allowed.includes(value)) throw new Error('Invalid charging status')
  return value
}
function boolean(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new Error('Invalid charging verification state')
  return value
}
function id(value: unknown): string {
  if (!isChargingOverviewId(value)) throw new Error('Invalid charging identifier')
  return value
}
function date(value: unknown) {
  const text = string(value)
  if (!Number.isFinite(Date.parse(text))) throw new Error('Invalid charging date')
  return text
}

function parsePage(value: unknown): ChargingOverview['page'] {
  const page = record(value)
  if (page.hasMore === true && isChargingCursor(page.nextCursor)) return {hasMore:true,nextCursor:page.nextCursor}
  if (page.hasMore === false && page.nextCursor === null) return {hasMore:false,nextCursor:null}
  throw new Error('Invalid charging pagination')
}

function parseActiveSessions(value: unknown): NonNullable<ChargingOverview['activeSessions']> {
  const active = record(value)
  const hasMore = boolean(active.hasMore)
  if (!Array.isArray(active.items) || active.items.length > 25 || (hasMore && active.items.length !== 25)) {
    throw new Error('Invalid active charging collection')
  }
  const items = rows(active.items, row => {
    if (!isActiveChargingSession(row.status)) throw new Error('Invalid active charging status')
    return {
      id:id(row.id), vehicleId:id(row.vehicleId), plate:row.plate === null ? null : string(row.plate),
      status:row.status, createdAt:date(row.createdAt),
    }
  })
  if (new Set(items.map(item => item.id)).size !== items.length) throw new Error('Duplicate active charging session')
  return {items,hasMore}
}

export function parseChargingOverview(payload: unknown, requestedAccount?: string | null): ChargingOverview {
  const result = record(payload)
  const accounts = rows(result.accounts,row => ({id:id(row.id),kind:member(row.kind,['personal','business']),name:string(row.name)}))
  const accountId = id(result.accountId)
  if (!accounts.some(account => account.id === accountId) || (requestedAccount && requestedAccount !== accountId)) {
    throw new Error('Invalid charging account')
  }
  return {
    accounts,accountId,
    vehicles: rows(result.vehicles,row => ({id:id(row.id),plate:string(row.plate),verified:boolean(row.verified)})),
    subscriptions: rows(result.subscriptions,row => ({
      id:id(row.id),vehicleId:id(row.vehicleId),contract:member(row.contract,['pending','active','ended']),billing:member(row.billing,['pending','paid','past_due','blocked']),endsAt:date(row.endsAt),
    })),
    sessions: rows(result.sessions,row => ({
      id:id(row.id),vehicleId:id(row.vehicleId),status:member(row.status,chargingSessionStatuses),createdAt:date(row.createdAt),
      energyWh:typeof row.energyWh === 'number' && Number.isSafeInteger(row.energyWh) && row.energyWh >= 0 ? row.energyWh : null,
    })),
    ...(result.activeSessions === undefined ? {} : {activeSessions:parseActiveSessions(result.activeSessions)}),
    page:parsePage(result.page),
  }
}

export type ChargingDetail = {
  accountId: string
  id: string
  vehicleId: string | null
  plate: string | null
  status: string
  createdAt: string
  energyWh: number | null
}

export type ChargingOrder = Omit<ChargingDetail, 'energyWh'>

export type ChargingOrders = {
  accountId: string
  orders: ChargingOrder[]
  page: ChargingOverview['page']
}

export function parseChargingOrders(payload: unknown, requestedAccount: string): ChargingOrders {
  const result = record(payload)
  const accountId = id(result.accountId)
  if (accountId !== requestedAccount) throw new Error('Invalid charging order account')
  if (!Array.isArray(result.orders) || result.orders.length > 25) throw new Error('Invalid charging order page')
  const orders = rows(result.orders, row => {
    if (row.accountId !== accountId) throw new Error('Invalid charging order account')
    return {
      accountId, id:id(row.id),
      vehicleId:row.vehicleId === null ? null : id(row.vehicleId),
      plate:row.plate === null ? null : string(row.plate),
      status:member(row.status,chargingOrderStatuses), createdAt:date(row.createdAt),
    }
  })
  if (new Set(orders.map(order => order.id)).size !== orders.length) {
    throw new Error('Invalid charging order page')
  }
  return {accountId,orders,page:parsePage(result.page)}
}

export function parseChargingDetail(payload: unknown, target: ChargingAppTarget): ChargingDetail {
  const row = record(payload)
  if (row.id !== target.reference) throw new Error('Invalid charging detail reference')
  const session = target.section === 'laddsession'
  const energyWh = session ? row.energyWh : null
  if (energyWh !== null && (typeof energyWh !== 'number' || !Number.isSafeInteger(energyWh) || energyWh < 0)) {
    throw new Error('Invalid charging energy')
  }
  return {
    id: target.reference,
    accountId: id(row.accountId),
    vehicleId: row.vehicleId === null && !session ? null : id(row.vehicleId),
    plate: row.plate === null ? null : string(row.plate),
    status: member(row.status, session ? chargingSessionStatuses : chargingOrderStatuses),
    createdAt: date(row.createdAt),
    energyWh,
  }
}

const chargingOrderLabels = {pending:'Betalning behandlas',paid:'Betald',blocked:'Beställningen är spärrad',refunded:'Återbetald'}
const chargingOrderStatuses = Object.keys(chargingOrderLabels)

export function chargingOrderLabel(status: string) {
  return Object.hasOwn(chargingOrderLabels, status) ? chargingOrderLabels[status as keyof typeof chargingOrderLabels] : 'Status saknas'
}

export function chargingDetailLabel(target: ChargingAppTarget, detail: ChargingDetail) {
  return target.section === 'laddsession' ? chargingSessionLabels[detail.status] ?? 'Status saknas' : chargingOrderLabel(detail.status)
}

export function chargingDetailResource(target: ChargingAppTarget) {
  return `charging/${target.section === 'laddsession' ? 'sessions' : 'orders'}/${target.reference}`
}

const subscriptionLabels: Record<string,string> = {pending:'Väntar',active:'Aktivt',ended:'Avslutat'}
const billingLabels: Record<string,string> = {pending:'Betalning behandlas',past_due:'Förfallen betalning',blocked:'Betalning spärrad'}
export const chargingSessionLabels: Record<string,string> = {
  pending:'Start begärd',uncertain:'Status kontrolleras',charging:'Pågår',stopping:'Stopp begärt',completed:'Slutförd',failed:'Avbruten',
}

export function chargingSubscriptionLabel(contract: string, billing: string) {
  return contract === 'active' && billing !== 'paid' ? billingLabels[billing] ?? 'Status saknas' : subscriptionLabels[contract] ?? 'Status saknas'
}

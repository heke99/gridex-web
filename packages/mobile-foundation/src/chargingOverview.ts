import type { ChargingAppTarget } from './customerAppLink'

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
export const isChargingOverviewId = (value: unknown): value is string => typeof value === 'string' && uuid.test(value)
export const isChargingCursor = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,512}$/.test(value)
export const isChargingMonth = (value: unknown): value is string => typeof value === 'string' && /^20[0-9]{2}-(0[1-9]|1[0-2])$/.test(value)
export const isChargingFleetMonth = isChargingMonth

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

const cancellationLabels = {
  pending:'Uppsägningen är mottagen',
  confirmed:'Uppsägningen är bekräftad',
  review_required:'Uppsägningen stäms av',
}
const withdrawalLabels = {
  received:'Mottaget, inväntar handläggning',
  approved:'Godkänt, handläggning pågår',
  rejected:'Avslaget',
  refund_pending:'Återbetalning behandlas',
  closed:'Avslutat',
  reconciliation_required:'Ärendet stäms av',
}

type ChargingCancellation = {
  status: keyof typeof cancellationLabels
  requestedAt?: string
  requestedEndAt?: string
  confirmedEndAt?: string
}

type ChargingWithdrawal = {
  status: keyof typeof withdrawalLabels
  receivedAt: string
  decidedAt?: string
  closedAt?: string
  cancellationConfirmedAt?: string
  noRefund?: true
  refundedAmountMinor?: string
}

export function chargingCancellationLabel(status: ChargingCancellation['status']) {
  return cancellationLabels[status]
}

export function chargingWithdrawalLabel(status: ChargingWithdrawal['status']) {
  return withdrawalLabels[status]
}

export type ChargingOverview = {
  accounts: {id:string; kind:string; name:string; canReadRoamingCostPeriods?:boolean; canManageFleetVehicles?:boolean; energyAccess?:'plan'|'next'|'none'}[]
  accountId: string
  vehicles: ChargingVehicle[]
  vehicleCursor?:string; subscriptionCursor?:string; activeCursor?:string
  vehiclesHasMore?: boolean
  subscriptions: {
    id:string; vehicleId:string; contract:string; billing:string; endsAt:string
    plate?:string; withdrawalState?:'paused'|'ended'; cancellation?:ChargingCancellation; homeSettlementAvailable?:boolean
  }[]
  sessions: {id:string; vehicleId:string; status:string; createdAt:string; energyWh:number|null; costIncludingVatMinor?:number|null}[]
  activeSessions?: {items:ActiveChargingSession[]; hasMore:boolean}
  page: { hasMore:boolean; nextCursor:string|null }
}

type ChargingVehicle = {id:string; plate:string; verified:boolean}

export type ChargingVehicles = {
  accountId: string
  items: ChargingVehicle[]
  nextCursor: string | null
}

type ChargingFleetCostPeriod = {
  month: string
  closedAt: string
  documentCount: string
  publicEnergyWh: string
  publicCostExcludingVatMinor: string
  currency: 'SEK'
  vehicleTotalsAvailable?: boolean
}

export type ChargingFleetCosts = {
  accountId: string
  items: ChargingFleetCostPeriod[]
  nextCursor: string | null
}

type ChargingFleetVehicleCost = {
  documentCount: string
  publicEnergyWh: string
  publicCostExcludingVatMinor: string
  weightedPublicCostExcludingVatMinorPerKwh: string | null
}

export type ChargingFleetVehicleCosts = {
  accountId: string
  month: string
  items: ({vehicleId: string; plate: string | null} & ChargingFleetVehicleCost)[]
  unassigned: ChargingFleetVehicleCost
  nextCursor: string | null
  portalExportAvailable?: boolean
  unassignedItemsAvailable?: boolean
}

export type ChargingFleetUnassignedCosts = {
  accountId: string
  month: string
  items: {
    evidenceId: string
    revision: number
    startsAt: string
    endsAt: string
    energyWh: string
    publicCostExcludingVatMinor: string
  }[]
  nextCursor: string | null
}

type ChargingHomeSettlementPeriod = {
  month: string
  currency: 'SEK'
  reimbursement: {status:'calculated'; amountIncludingVatMinor:string; energyWh?:string}
  surcharge: {status:'calculated'; amountExcludingVatMinor:string; amountIncludingVatMinor:string; area?:string; referenceMicroSekPerKwh?:string}
    | {status:'pending'|'not_applicable'}
}

export function homeSurchargeBasis(item:ChargingHomeSettlementPeriod['surcharge']){
  if(item.status!=='calculated'||!item.area||!item.referenceMicroSekPerKwh)return null
  const price=(Number(item.referenceMicroSekPerKwh)/1_000_000).toLocaleString('sv-SE',{maximumFractionDigits:6})
  return item.area+' · Tidsvägt månadspris cirka '+price+' kr/kWh exkl. moms. Endast delen över 1,35 kr/kWh multipliceras med verifierad hemmaladdning. Moms tillkommer med 25 %. Elhandelspåslag ingår i ersättningen, inte i spotreferensen.'
}

export type ChargingHomeSettlements = {
  accountId: string
  subscriptionId: string
  items: ChargingHomeSettlementPeriod[]
  nextCursor: string | null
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

function parseChargingCancellation(value: unknown): ChargingCancellation {
  const row = record(value)
  const status = member(row.status,Object.keys(cancellationLabels)) as ChargingCancellation['status']
  const requestedAt = row.requestedAt === undefined ? undefined : date(row.requestedAt)
  const requestedEndAt = row.requestedEndAt === undefined ? undefined : date(row.requestedEndAt)
  const confirmedEndAt = row.confirmedEndAt === undefined ? undefined : date(row.confirmedEndAt)
  if ((status === 'confirmed' && !confirmedEndAt) || (status !== 'confirmed' && !requestedAt) || (requestedEndAt && !requestedAt)) {
    throw new Error('Invalid charging cancellation evidence')
  }
  return {
    status,
    ...(requestedAt ? {requestedAt} : {}),
    ...(requestedEndAt ? {requestedEndAt} : {}),
    ...(confirmedEndAt ? {confirmedEndAt} : {}),
  }
}

function parseChargingWithdrawal(value: unknown): ChargingWithdrawal {
  const row = record(value)
  const status = member(row.status,Object.keys(withdrawalLabels)) as ChargingWithdrawal['status']
  const closedAt = row.closedAt === undefined ? undefined : date(row.closedAt)
  const refundedAmountMinor = row.refundedAmountMinor === undefined ? undefined : decimalInteger(row.refundedAmountMinor)
  if (refundedAmountMinor && (refundedAmountMinor === '0' || status !== 'closed' || !closedAt)) {
    throw new Error('Invalid charging refund evidence')
  }
  return {
    status,receivedAt:date(row.receivedAt),
    ...(row.noRefund===true&&status==='closed'&&closedAt&&row.decidedAt&&!refundedAmountMinor ? {noRefund:true} : {}),
    ...(row.decidedAt === undefined ? {} : {decidedAt:date(row.decidedAt)}),
    ...(closedAt ? {closedAt} : {}),
    ...(row.cancellationConfirmedAt === undefined ? {} : {cancellationConfirmedAt:date(row.cancellationConfirmedAt)}),
    ...(refundedAmountMinor ? {refundedAmountMinor} : {}),
  }
}

function parseVehicle(row: Record<string,unknown>): ChargingVehicle {
  return {id:id(row.id),plate:string(row.plate),verified:boolean(row.verified)}
}

function decimalInteger(value: unknown, signed = false): string {
  const pattern = signed ? /^(?:0|-?[1-9][0-9]*)$/ : /^(?:0|[1-9][0-9]*)$/
  if (typeof value !== 'string' || !pattern.test(value)) throw new Error('Invalid charging aggregate')
  return value
}

function formatFleetQuantity(value: string, scale: number, retainZeros: boolean) {
  const negative = value.startsWith('-')
  const digits = (negative ? value.slice(1) : value).padStart(scale + 1, '0')
  const wholeDigits = digits.slice(0, -scale)
  const firstGroupLength = wholeDigits.length % 3 || 3
  const remainingGroups = wholeDigits.slice(firstGroupLength).match(/[0-9]{3}/g) ?? []
  const whole = [wholeDigits.slice(0, firstGroupLength), ...remainingGroups].join('\u00a0')
  const fractionalDigits = digits.slice(-scale)
  const fraction = retainZeros ? fractionalDigits : fractionalDigits.replace(/0+$/, '')
  return `${negative ? '−' : ''}${whole}${fraction ? ',' + fraction : ''}`
}

export function formatChargingFleetAmount(minor: string) {
  return `${formatFleetQuantity(minor, 2, true)}\u00a0kr`
}

// Use the same half-away-from-zero öre/kWh rounding as vehicle totals.
// Period totals include energy without an assigned vehicle.
export function formatChargingFleetRate(period: Pick<ChargingFleetCostPeriod, 'publicEnergyWh' | 'publicCostExcludingVatMinor'>) {
  const wh = BigInt(period.publicEnergyWh)
  if (wh === BigInt(0)) return 'Vägt snittpris saknas'
  const cost = BigInt(period.publicCostExcludingVatMinor)
  const amount = cost < BigInt(0) ? -cost : cost
  const rounded = (BigInt(2000) * amount + wh) / (BigInt(2) * wh)
  return `${formatChargingFleetAmount(String(cost < BigInt(0) ? -rounded : rounded))}/kWh`
}

export function formatChargingFleetEnergy(wh: string) {
  return `${formatFleetQuantity(wh, 3, false)}\u00a0kWh`
}

function sessionCost(row: Record<string,unknown>) {
  const cost = row.costIncludingVatMinor
  if (row.status !== 'completed' || cost === undefined || row.energyWh == null) return {}
  return {costIncludingVatMinor: typeof cost === 'number' && Number.isSafeInteger(cost) ? cost : null}
}

export function formatChargingSession(session: {status:string; energyWh?:number|null; costIncludingVatMinor?:number|null}) {
  if (session.status !== 'completed') return ''
  const {energyWh, costIncludingVatMinor:cost} = session
  if (energyWh == null || !Number.isSafeInteger(energyWh) || energyWh < 0) return 'Mätvärde saknas'
  const energy = formatChargingFleetEnergy(String(energyWh))
  if (cost === undefined) return energy
  if (cost === null || !Number.isSafeInteger(cost)) return energy + ' · Kostnad saknas'
  return energy + ' · ' + formatChargingFleetAmount(String(cost)) + ' inkl. moms'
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
  const accounts = rows(result.accounts,row => ({
    id:id(row.id),kind:member(row.kind,['personal','business']),name:string(row.name),
    ...(row.canReadRoamingCostPeriods === undefined ? {} : {canReadRoamingCostPeriods:boolean(row.canReadRoamingCostPeriods)}),
    ...(row.energyAccess === undefined ? {} : {energyAccess:member(row.energyAccess,['plan','next','none']) as 'plan'|'next'|'none'}),
    ...(row.canManageFleetVehicles === undefined ? {} : {canManageFleetVehicles:boolean(row.canManageFleetVehicles)}),
  }))
  const accountId = id(result.accountId)
  if (!accounts.some(account => account.id === accountId) || (requestedAccount && requestedAccount !== accountId)) {
    throw new Error('Invalid charging account')
  }
  return {
    accounts,accountId,
    ...(isChargingCursor(result.vehicleCursor)?{vehicleCursor:result.vehicleCursor}:{}),
    ...(isChargingCursor(result.subscriptionCursor)?{subscriptionCursor:result.subscriptionCursor}:{}),
    ...(isChargingCursor(result.activeCursor)?{activeCursor:result.activeCursor}:{}),
    vehicles: rows(result.vehicles,parseVehicle),
    ...(result.vehiclesHasMore === undefined ? {} : {vehiclesHasMore:boolean(result.vehiclesHasMore)}),
    subscriptions: rows(result.subscriptions,row => ({
      ...(row.plate===undefined?{}:{plate:string(row.plate)}),
      id:id(row.id),vehicleId:id(row.vehicleId),contract:member(row.contract,['pending','active','ended']),billing:member(row.billing,['pending','paid','past_due','blocked']),endsAt:date(row.endsAt),
      ...(row.withdrawalState === undefined ? {} : {withdrawalState:member(row.withdrawalState,['paused','ended']) as 'paused'|'ended'}),
      ...(row.cancellation === undefined ? {} : {cancellation:parseChargingCancellation(row.cancellation)}),
      ...(row.homeSettlementAvailable === undefined ? {} : {homeSettlementAvailable:boolean(row.homeSettlementAvailable)}),
    })),
    sessions: rows(result.sessions,row => ({
      id:id(row.id),vehicleId:id(row.vehicleId),status:member(row.status,chargingSessionStatuses),createdAt:date(row.createdAt),
      ...sessionCost(row),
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
  costIncludingVatMinor?: number | null
  withdrawalDeadline?: string
  paymentHeldForElectricity?: true
  checkoutFailure?: ChargingCheckoutFailure
  initialInvoiceAvailable?: true
  agreement?: ChargingOrderAgreement
  withdrawal?: ChargingWithdrawal
}

type ChargingCheckoutFailure = 'expired' | 'async_payment_failed'

type ChargingOrderAgreement = {
  name: string
  amountMinor: string
  currency: 'SEK'
  termsVersion: string
  acceptedAt: string
  confirmedAt?: string
  termsDocument?: ChargingTermsDocumentEvidence
}

type ChargingTermsDocumentEvidence = {
  path: string
  sha256: string
  issuerName: string
  issuerOrganizationNumber: string
}

const refundLabels={partial:'Delvis återbetald',pending:'Återbetalning behandlas',review:'Ärendet stäms av'}
export type ChargingOrder = Omit<ChargingDetail, 'energyWh' | 'costIncludingVatMinor' | 'agreement' | 'initialInvoiceAvailable' | 'withdrawal' | 'withdrawalDeadline'> & {refundStatus?:keyof typeof refundLabels}

export type ChargingOrders = {
  accountId: string
  orders: ChargingOrder[]
  page: ChargingOverview['page']
}

export function parseChargingVehicles(payload: unknown, requestedAccount: string): ChargingVehicles {
  const result = record(payload)
  const accountId = id(result.accountId)
  if (accountId !== requestedAccount) throw new Error('Invalid charging vehicle account')
  if (!Array.isArray(result.items) || result.items.length > 25) throw new Error('Invalid charging vehicle page')
  const items = rows(result.items,parseVehicle)
  const nextCursor = result.nextCursor
  if (new Set(items.map(item => item.id)).size !== items.length ||
    (nextCursor !== null && (!isChargingCursor(nextCursor) || items.length !== 25))) throw new Error('Invalid charging vehicle page')
  return {accountId,items,nextCursor}
}

export function parseChargingFleetCosts(payload: unknown, requestedAccount: string): ChargingFleetCosts {
  const result = record(payload)
  const accountId = id(result.accountId)
  if (accountId !== requestedAccount) throw new Error('Invalid charging fleet cost account')
  if (!Array.isArray(result.items) || result.items.length > 25) throw new Error('Invalid charging fleet cost page')
  const items = rows<ChargingFleetCostPeriod>(result.items,row => {
    if (!isChargingFleetMonth(row.month) || row.currency !== 'SEK') throw new Error('Invalid charging fleet cost period')
    return {
      month:row.month,closedAt:date(row.closedAt),currency:row.currency,
      documentCount:decimalInteger(row.documentCount),publicEnergyWh:decimalInteger(row.publicEnergyWh),
      publicCostExcludingVatMinor:decimalInteger(row.publicCostExcludingVatMinor,true),
      ...(row.vehicleTotalsAvailable === undefined ? {} : {vehicleTotalsAvailable:boolean(row.vehicleTotalsAvailable)}),
    }
  })
  const nextCursor = result.nextCursor
  if (items.some((item,index) => index > 0 && items[index - 1].month <= item.month) ||
    (nextCursor !== null && (!isChargingFleetMonth(nextCursor) || items.length !== 25 || nextCursor !== items.at(-1)?.month))) {
    throw new Error('Invalid charging fleet cost page')
  }
  return {accountId,items,nextCursor}
}

function parseHomeSettlementPeriod(row: Record<string,unknown>): ChargingHomeSettlementPeriod {
  const reimbursement = record(row.reimbursement)
  const surcharge = record(row.surcharge)
  const credit = decimalInteger(reimbursement.amountIncludingVatMinor,true)
  if (!isChargingMonth(row.month) || row.currency !== 'SEK' ||
    reimbursement.status !== 'calculated' || (credit !== '0' && !credit.startsWith('-'))) {
    throw new Error('Invalid calculated home settlement')
  }
  const surchargeStatus = member(surcharge.status,['calculated','pending','not_applicable'])
  let basis={}
  if(surcharge.area!==undefined||surcharge.referenceMicroSekPerKwh!==undefined){
    const area=member(surcharge.area,['SE1','SE2','SE3','SE4'])
    const referenceMicroSekPerKwh=decimalInteger(surcharge.referenceMicroSekPerKwh,true)
    if(surchargeStatus!=='calculated'||!Number.isSafeInteger(Number(referenceMicroSekPerKwh)))throw Error('Invalid price evidence')
    basis={area,referenceMicroSekPerKwh}
  }
  return {
    month:row.month,currency:row.currency,
    reimbursement:{
      status:'calculated',amountIncludingVatMinor:credit,
      ...(reimbursement.energyWh === undefined ? {} : {energyWh:decimalInteger(reimbursement.energyWh)}),
    },
    surcharge:surchargeStatus === 'calculated' ? {
      status:'calculated',
      ...basis,amountExcludingVatMinor:decimalInteger(surcharge.amountExcludingVatMinor),
      amountIncludingVatMinor:decimalInteger(surcharge.amountIncludingVatMinor),
    } : {status:surchargeStatus as 'pending'|'not_applicable'},
  }
}

export function parseChargingHomeSettlements(payload: unknown, requestedAccount: string, requestedSubscription: string): ChargingHomeSettlements {
  const result = record(payload)
  const accountId = id(result.accountId)
  const subscriptionId = id(result.subscriptionId)
  if (accountId !== requestedAccount || subscriptionId !== requestedSubscription ||
    !Array.isArray(result.items) || result.items.length > 25) throw new Error('Invalid home settlement scope')
  const items = rows(result.items,parseHomeSettlementPeriod)
  const nextCursor = result.nextCursor
  if (items.some((item,index) => index > 0 && items[index - 1].month <= item.month) ||
    (nextCursor !== null && (!isChargingMonth(nextCursor) || items.length !== 25 || nextCursor !== items.at(-1)?.month))) {
    throw new Error('Invalid home settlement page')
  }
  return {accountId,subscriptionId,items,nextCursor}
}

function parseFleetVehicleCost(row: Record<string,unknown>): ChargingFleetVehicleCost {
  const publicEnergyWh = decimalInteger(row.publicEnergyWh)
  const weighted = row.weightedPublicCostExcludingVatMinorPerKwh
  if ((publicEnergyWh === '0') !== (weighted === null)) throw new Error('Invalid average charging cost')
  return {
    documentCount:decimalInteger(row.documentCount),publicEnergyWh,
    publicCostExcludingVatMinor:decimalInteger(row.publicCostExcludingVatMinor,true),
    weightedPublicCostExcludingVatMinorPerKwh:weighted === null ? null : decimalInteger(weighted,true),
  }
}

export function parseChargingFleetVehicleCosts(payload: unknown, requestedAccount: string, requestedMonth: string): ChargingFleetVehicleCosts {
  const result = record(payload)
  const accountId = id(result.accountId)
  const month = result.month
  if (accountId !== requestedAccount || !isChargingFleetMonth(month) || month !== requestedMonth) {
    throw new Error('Invalid charging fleet cost scope')
  }
  if (!Array.isArray(result.items) || result.items.length > 25) throw new Error('Invalid charging fleet vehicle page')
  const items = rows(result.items,row => ({
    vehicleId:id(row.vehicleId),plate:row.plate === null ? null : string(row.plate),...parseFleetVehicleCost(row),
  }))
  const nextCursor = result.nextCursor
  const unassigned = parseFleetVehicleCost(record(result.unassigned))
  if (items.some((item,index) => index > 0 && items[index - 1].vehicleId >= item.vehicleId) ||
    (nextCursor !== null && (!isChargingCursor(nextCursor) || items.length !== 25)) ||
    (result.unassignedItemsAvailable === true && unassigned.documentCount === '0')) {
    throw new Error('Invalid charging fleet vehicle page')
  }
  return {
    accountId,month,items,unassigned,nextCursor,
    ...(result.portalExportAvailable === undefined ? {} : {portalExportAvailable:boolean(result.portalExportAvailable)}),
    ...(result.unassignedItemsAvailable === undefined ? {} : {unassignedItemsAvailable:boolean(result.unassignedItemsAvailable)}),
  }
}

function roamingEvidenceTimestamp(value: unknown) {
  const timestamp = decimalInteger(value)
  const time = Number(timestamp)
  if (!Number.isSafeInteger(time) || !Number.isFinite(new Date(time).getTime())) throw new Error('Invalid roaming evidence timestamp')
  return timestamp
}

export function parseChargingFleetUnassignedCosts(payload: unknown, requestedAccount: string, requestedMonth: string): ChargingFleetUnassignedCosts {
  const result = record(payload)
  const accountId = id(result.accountId)
  const {month,nextCursor} = result
  if (accountId !== requestedAccount || !isChargingFleetMonth(month) || month !== requestedMonth ||
    !Array.isArray(result.items) || result.items.length > 25) throw new Error('Invalid unassigned cost scope')
  const items = rows(result.items,row => {
    const startsAt = roamingEvidenceTimestamp(row.startsAt)
    const endsAt = roamingEvidenceTimestamp(row.endsAt)
    const {revision} = row
    if (Number(endsAt) <= Number(startsAt) ||
      typeof revision !== 'number' || !Number.isInteger(revision) || revision < 1 || revision > 2147483647) {
      throw new Error('Invalid roaming evidence')
    }
    return {evidenceId:id(row.evidenceId),revision,startsAt,endsAt,energyWh:decimalInteger(row.energyWh),
      publicCostExcludingVatMinor:decimalInteger(row.publicCostExcludingVatMinor,true)}
  })
  if (items.some((item,index) => index > 0 && items[index-1].evidenceId.toLowerCase() >= item.evidenceId.toLowerCase()) ||
    (nextCursor !== null && (!isChargingCursor(nextCursor) || items.length !== 25))) {
    throw new Error('Invalid unassigned cost page')
  }
  return {accountId,month,items,nextCursor}
}

function parseChargingCheckoutFailure(row: Record<string,unknown>): Pick<ChargingOrder,'checkoutFailure'|'paymentHeldForElectricity'> {
  if (row.status==='pending' && row.paymentHeldForElectricity===true) return {paymentHeldForElectricity:true}
  const {status,checkoutFailure} = row
  return status === 'pending' && (checkoutFailure === 'expired' || checkoutFailure === 'async_payment_failed')
    ? {checkoutFailure} : {}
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
      ...parseChargingCheckoutFailure(row),
      ...(row.status==='paid'&&row.refundStatus!==undefined?{refundStatus:member(row.refundStatus,Object.keys(refundLabels)) as keyof typeof refundLabels}:{}),
    }
  })
  if (new Set(orders.map(order => order.id)).size !== orders.length) {
    throw new Error('Invalid charging order page')
  }
  return {accountId,orders,page:parsePage(result.page)}
}

const productionV6Terms = 'privat-2026-12-11-v6'
const productionV5Terms = 'privat-2026-11-13-v5'
const sandboxV5Terms = 'sandbox-private-2026-11-13-v5'
const chargingTermsIssuer = 'Trafexa Nordic AB'
const chargingTermsOrganizationNumber = '556855-4884'
const sealedChargingTermsDigests = new Map([
  [productionV6Terms, '36081b67a859e95a848806ec276a6d15111da32e103278b8b46ca0c02981106d'],
  [productionV5Terms, '1e0bc599341136f264ce5accd590253e48309e6f1365807f4111f5f0b4fa8f39'],
  [sandboxV5Terms, '53b07e7a2a4c0e62455149bebd3b6755210da62f59faf5fc8d46810aa087e6df'],
])

function parseChargingTermsDocument(value: unknown, termsVersion: string): ChargingTermsDocumentEvidence | undefined {
  const sha256 = sealedChargingTermsDigests.get(termsVersion)
  if (!sha256 || !value || typeof value !== 'object' || Array.isArray(value)) return
  const document = record(value)
  const path = `/terms/${termsVersion}.pdf`
  if (document.path !== path || document.sha256 !== sha256 ||
    document.issuerName !== chargingTermsIssuer || document.issuerOrganizationNumber !== chargingTermsOrganizationNumber) return
  return {path,sha256,issuerName:chargingTermsIssuer,issuerOrganizationNumber:chargingTermsOrganizationNumber}
}

function parseChargingOrderAgreement(value: unknown): ChargingOrderAgreement {
  const agreement = record(value)
  const amountMinor = decimalInteger(agreement.amountMinor)
  if (amountMinor === '0' || agreement.currency !== 'SEK' ||
    typeof agreement.name !== 'string' || !agreement.name.trim() ||
    typeof agreement.termsVersion !== 'string' || !agreement.termsVersion.trim()) {
    throw new Error('Invalid accepted charging agreement')
  }
  const termsDocument = parseChargingTermsDocument(agreement.termsDocument,agreement.termsVersion)
  return {
    name:agreement.name,amountMinor,currency:agreement.currency,
    termsVersion:agreement.termsVersion,acceptedAt:date(agreement.acceptedAt),
    ...(agreement.confirmedAt === undefined ? {} : {confirmedAt:date(agreement.confirmedAt)}),
    ...(termsDocument ? {termsDocument} : {}),
  }
}

export function parseChargingDetail(payload: unknown, target: ChargingAppTarget): ChargingDetail {
  const row = record(payload)
  if (row.id !== target.reference) throw new Error('Invalid charging detail reference')
  const session = target.section === 'laddsession'
  const acceptedOrder = !session && (row.status === 'paid' || row.status === 'refunded')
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
    ...(session ? sessionCost(row) : {}),
    ...(!session ? parseChargingCheckoutFailure(row) : {}),
    ...(acceptedOrder && row.agreement !== undefined ? {agreement:parseChargingOrderAgreement(row.agreement)} : {}),
    ...(acceptedOrder && typeof row.withdrawalDeadline==='string' && /^\d{4}-\d{2}-\d{2}$/.test(row.withdrawalDeadline) &&
      Number.isFinite(Date.parse(row.withdrawalDeadline)) && new Date(row.withdrawalDeadline).toISOString().slice(0,10)===row.withdrawalDeadline
      ? {withdrawalDeadline:row.withdrawalDeadline} : {}),
    ...(acceptedOrder && row.initialInvoiceAvailable === true ? {initialInvoiceAvailable:true} : {}),
    ...(!session && row.withdrawal !== undefined ? {withdrawal:parseChargingWithdrawal(row.withdrawal)} : {}),
  }
}

const publishedPrivateChargingTerms = new Set([
  'privat-2026-11-11-v3',
  'privat-2026-11-12-v4',
  productionV5Terms,
])

export function chargingOrderTermsDocument(termsVersion: string, evidence?: ChargingTermsDocumentEvidence) {
  const hasPublicPdf = publishedPrivateChargingTerms.has(termsVersion)
  const verified = parseChargingTermsDocument(evidence,termsVersion)
  if (termsVersion===productionV6Terms && verified) return {url:`https://ladda.gridex.se${verified.path}`,issuerName:verified.issuerName,registrationNumber:verified.issuerOrganizationNumber,sha256:verified.sha256}
  if (!hasPublicPdf && !verified) return null
  return {
    ...(hasPublicPdf ? {url:`https://ladda.flexexa.com/terms/${termsVersion}.pdf`} : {}),
    issuerName:verified?.issuerName ?? chargingTermsIssuer,
    registrationNumber:verified?.issuerOrganizationNumber ?? chargingTermsOrganizationNumber,
    ...(verified ? {sha256:verified.sha256} : {}),
  }
}

const chargingOrderLabels = {pending:'Betalning behandlas',paid:'Betald',blocked:'Beställningen är spärrad',refunded:'Återbetald'}
const chargingOrderStatuses = Object.keys(chargingOrderLabels)

export function chargingOrderLabel(status: string, checkoutFailure?: ChargingCheckoutFailure, paymentHeldForElectricity?:boolean, refundStatus?:ChargingOrder['refundStatus']) {
  if(status==='paid'&&refundStatus) return 'Betald · '+refundLabels[refundStatus]
  if (status === 'pending') {
    if (paymentHeldForElectricity) return 'Betalningen är pausad i väntan på bekräftad elleverans'
    if (checkoutFailure === 'expired') return 'Betalningslänken har gått ut'
    if (checkoutFailure === 'async_payment_failed') return 'Betalningen misslyckades'
  }
  return Object.hasOwn(chargingOrderLabels, status) ? chargingOrderLabels[status as keyof typeof chargingOrderLabels] : 'Status saknas'
}

export function chargingDetailLabel(target: ChargingAppTarget, detail: ChargingDetail) {
  return target.section === 'laddsession' ? chargingSessionLabels[detail.status] ?? 'Status saknas' : chargingOrderLabel(detail.status,detail.checkoutFailure,detail.paymentHeldForElectricity)
}

export function chargingDetailResource(target: ChargingAppTarget) {
  return `charging/${target.section === 'laddsession' ? 'sessions' : 'orders'}/${target.reference}`
}

const subscriptionLabels: Record<string,string> = {pending:'Väntar',active:'Aktivt',ended:'Avslutat'}
const billingLabels: Record<string,string> = {pending:'Betalning behandlas',past_due:'Förfallen betalning',blocked:'Betalning spärrad'}
export const chargingSessionLabels: Record<string,string> = {
  pending:'Start begärd',uncertain:'Status kontrolleras',charging:'Pågår',stopping:'Stopp begärt',completed:'Slutförd',failed:'Avbruten',
}

export function chargingSubscriptionLabel(contract: string, billing: string, withdrawalState?:'paused'|'ended') {
  if (withdrawalState==='ended') return 'Avslutat efter ånger'
  if (withdrawalState==='paused') return 'Nya laddningar pausade under ångerärendet'
  return contract === 'active' && billing !== 'paid' ? billingLabels[billing] ?? 'Status saknas' : subscriptionLabels[contract] ?? 'Status saknas'
}

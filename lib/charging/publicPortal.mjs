export const gridexPublicChargingPortalOrigin = 'https://ladda.gridex.se'
export const publicChargingPortalOrigins = Object.freeze(['https://ladda.flexexa.com', gridexPublicChargingPortalOrigin])
export const chargingPartnerOfferPaths = Object.freeze({
  standalone: '/elbilsabonnemang/laddabonnemang/orderoversikt',
  combined: '/elbilsabonnemang/el-och-laddning',
})

const portalPaths = {
  signIn: '/',
  orders: '/bestallningar',
  products: '/produkter',
  partnerOrders: '/bestallningar?partner=gridex',
  partnerChargingOffer: '/elbilsabonnemang/flexexa/orderoversikt?partner=gridex',
  subscriptionInvitation: '/ta-emot-abonnemang',
  driverInvitation: '/forarinbjudan',
}

export function configuredPublicChargingPortalOrigin() {
  const configured = process.env.GRIDEX_PUBLIC_CHARGING_PORTAL_ORIGIN
  return publicChargingPortalOrigins.find(origin => configured === origin || configured === `${origin}/`)
}

/** @param {keyof typeof portalPaths} route */
export function publicChargingPortalHref(route) {
  const origin = configuredPublicChargingPortalOrigin() ?? publicChargingPortalOrigins[0]
  const path = route === 'partnerChargingOffer' && origin === gridexPublicChargingPortalOrigin
    ? `${chargingPartnerOfferPaths.standalone}?partner=gridex`
    : portalPaths[route]
  return origin + path
}

/** @param {keyof typeof portalPaths} route */
export function qualifiedPublicChargingPortalHref(route) {
  return configuredPublicChargingPortalOrigin() === gridexPublicChargingPortalOrigin
    ? publicChargingPortalHref(route) : undefined
}

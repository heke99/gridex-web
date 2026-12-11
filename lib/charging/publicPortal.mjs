export const publicChargingPortalOrigins = Object.freeze(['https://ladda.flexexa.com', 'https://ladda.gridex.se'])

const portalPaths = {
  signIn: '/',
  orders: '/bestallningar',
  partnerOrders: '/bestallningar?partner=gridex',
  partnerChargingOffer: '/elbilsabonnemang/flexexa/orderoversikt?partner=gridex',
}

export function configuredPublicChargingPortalOrigin() {
  const configured = process.env.GRIDEX_PUBLIC_CHARGING_PORTAL_ORIGIN
  return publicChargingPortalOrigins.find(origin => configured === origin || configured === `${origin}/`)
}

/** @param {keyof typeof portalPaths} route */
export function publicChargingPortalHref(route) {
  return (configuredPublicChargingPortalOrigin() ?? publicChargingPortalOrigins[0]) + portalPaths[route]
}
